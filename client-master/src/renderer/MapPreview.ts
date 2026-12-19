import type {RawMapData} from "../map/codec/MapCodec";
import {HSLColor} from "../util/HSLColor";
import {isDarkMode, toDarkPastelColor, type GameTheme} from "./GameTheme";

//@module ui

/**
 * Draws a still picture of a map the way the game renders it with a given theme (tile colours, the theme's coast
 * outlines and glows, territories and their borders) on a 2D canvas. Nothing here touches WebGL or the game state,
 * so it can be used in menus, before any game exists.
 */

export interface MapPreviewOptions {
	/** Draw a few sample territories with the theme's territory and border colours. */
	territories?: boolean;
	/** Seed of the sample territories; the same seed always gives the same picture. */
	seed?: number;
	/** How many sample territories to place at most. */
	territoryCount?: number;
}

/** Small deterministic random number generator, so the sample territories do not change between renders. */
function mulberry32(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6D2B79F5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const FAR = 30000;

/** Manhattan distance to the nearest tile where `source` is 0, computed with two sweeps. */
function sweepDistance(source: Uint8Array, width: number, height: number): Int16Array {
	const result = new Int16Array(width * height);
	for (let i = 0; i < result.length; i++) result[i] = source[i] === 0 ? 0 : FAR;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = y * width + x;
			let best = result[i];
			if (x > 0 && result[i - 1] + 1 < best) best = result[i - 1] + 1;
			if (y > 0 && result[i - width] + 1 < best) best = result[i - width] + 1;
			result[i] = best;
		}
	}
	for (let y = height - 1; y >= 0; y--) {
		for (let x = width - 1; x >= 0; x--) {
			const i = y * width + x;
			let best = result[i];
			if (x < width - 1 && result[i + 1] + 1 < best) best = result[i + 1] + 1;
			if (y < height - 1 && result[i + width] + 1 < best) best = result[i + width] + 1;
			result[i] = best;
		}
	}
	return result;
}

/**
 * Same convention as the game's distance map: land tiles hold their distance to the water (0 = touching the water),
 * water tiles hold the negative distance to the land (-1 = touching the land).
 */
function buildDistanceMap(isLand: Uint8Array, width: number, height: number): Int16Array {
	const isWater = new Uint8Array(isLand.length);
	for (let i = 0; i < isLand.length; i++) isWater[i] = isLand[i] ? 0 : 1;
	// sweepDistance measures the distance to the nearest tile whose flag is 0
	const toWater = sweepDistance(isLand, width, height); // 0 on water
	const toLand = sweepDistance(isWater, width, height); // 0 on land
	const result = new Int16Array(isLand.length);
	for (let i = 0; i < result.length; i++) result[i] = isLand[i] ? Math.min(toWater[i], FAR) - 1 : -Math.min(toLand[i], FAR);
	return result;
}

/** The same (min, max, gradient) triples the game's detail shaders are built from. */
function detailRange(name: string, args: { [key: string]: unknown }): [number, number, number] | null {
	const thickness = Number(args["thickness"]);
	switch (name) {
		case "territory-outline":
			return [-thickness, 0, 0];
		case "territory-inline":
			return [0, thickness, 0];
		case "territory-outline-smooth":
			return [-thickness, 0, 1 / thickness];
		case "territory-inline-smooth":
			return [0, thickness, -1 / thickness];
		case "fixed-distance":
			return [Number(args["min"]), Number(args["max"]), 0];
		case "dynamic-distance":
			return [Number(args["min"]), Number(args["max"]), Number(args["gradient"])];
		default:
			return null;
	}
}

function blend(pixels: Uint8ClampedArray, index: number, r: number, g: number, b: number, alpha: number): void {
	const o = index * 4;
	pixels[o] += (r - pixels[o]) * alpha;
	pixels[o + 1] += (g - pixels[o + 1]) * alpha;
	pixels[o + 2] += (b - pixels[o + 2]) * alpha;
}

/** Picks spread-out spots deep inside the land and grows an irregular blob around each. */
function placeTerritories(isLand: Uint8Array, dist: Int16Array, width: number, height: number, seed: number, count: number): Uint8Array {
	const random = mulberry32(seed);
	const size = Math.min(width, height);
	const minSeparation = size * 0.13;
	const seeds: { x: number, y: number, radius: number, phaseA: number, phaseB: number }[] = [];

	for (let attempt = 0; attempt < 30000 && seeds.length < count; attempt++) {
		const x = Math.floor(random() * width);
		const y = Math.floor(random() * height);
		const i = y * width + x;
		if (!isLand[i] || dist[i] < 6) continue;
		if (seeds.some(s => Math.hypot(s.x - x, s.y - y) < minSeparation)) continue;
		seeds.push({x, y, radius: size * (0.09 + random() * 0.07), phaseA: random() * 6.28, phaseB: random() * 6.28});
	}

	const owner = new Uint8Array(width * height);
	const best = new Float32Array(width * height).fill(Infinity);
	seeds.forEach((s, index) => {
		const reach = Math.ceil(s.radius * 1.5);
		for (let y = Math.max(0, s.y - reach); y < Math.min(height, s.y + reach); y++) {
			for (let x = Math.max(0, s.x - reach); x < Math.min(width, s.x + reach); x++) {
				const i = y * width + x;
				if (!isLand[i]) continue;
				const dx = x - s.x;
				const dy = y - s.y;
				const angle = Math.atan2(dy, dx);
				const radius = s.radius * (1 + 0.22 * Math.sin(3 * angle + s.phaseA) + 0.12 * Math.sin(5 * angle + s.phaseB));
				const f = Math.hypot(dx, dy) / radius;
				if (f < 1 && f < best[i]) {
					best[i] = f;
					owner[i] = index + 1;
				}
			}
		}
	});
	return owner;
}

/**
 * Renders the map at its native resolution.
 * @param data decoded map
 * @param theme the theme to draw it with; dark mode is applied the same way the game does it
 */
export function renderMapPreview(data: RawMapData, theme: GameTheme, options: MapPreviewOptions = {}): HTMLCanvasElement {
	const {width, height, tiles, types} = data;
	const dark = isDarkMode(theme);

	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("2D canvas is not available");
	const image = context.createImageData(width, height);
	const pixels = image.data;

	// 1. Tiles
	const palette = types.map(type => {
		const color = theme.getTileColor(type);
		return (dark ? toDarkPastelColor(color, "map", type.colorBase) : color).toRGB();
	});
	const landType = types.map(type => !type.navigable);
	const isLand = new Uint8Array(width * height);
	for (let i = 0; i < isLand.length; i++) {
		const type = tiles[i];
		const color = palette[type];
		pixels[i * 4] = color?.r ?? 0;
		pixels[i * 4 + 1] = color?.g ?? 0;
		pixels[i * 4 + 2] = color?.b ?? 0;
		pixels[i * 4 + 3] = 255;
		isLand[i] = landType[type] ? 1 : 0;
	}

	// 2. The theme's details (coast outlines, glows ...), in the order the theme lists them
	const details = theme.getShaderArgs();
	let dist: Int16Array | null = null;
	for (const detail of details) {
		const range = detailRange(detail.name, detail.args);
		const baseColor = detail.args["color"];
		if (!range || !(baseColor instanceof HSLColor)) continue;
		dist ??= buildDistanceMap(isLand, width, height);
		const [min, max, gradient] = range;
		const {r, g, b, a} = (dark ? toDarkPastelColor(baseColor, "detail") : baseColor).toRGB();
		for (let i = 0; i < dist.length; i++) {
			const d = dist[i];
			if (d < min || d >= max) continue;
			const alpha = a * gradient * (d - min) + (gradient > 0 ? 0 : 1);
			if (alpha > 0) blend(pixels, i, r, g, b, Math.min(alpha, 1));
		}
	}

	// 3. Sample territories
	if (options.territories) {
		dist ??= buildDistanceMap(isLand, width, height);
		const owner = placeTerritories(isLand, dist, width, height, options.seed ?? 7, options.territoryCount ?? 12);
		const count = owner.reduce((highest, value) => Math.max(highest, value), 0);
		const territory: { r: number, g: number, b: number, a: number }[] = [];
		const border: { r: number, g: number, b: number, a: number }[] = [];
		for (let s = 0; s < count; s++) {
			const base = new HSLColor((s * 137.508) % 360, 1, 0.5);
			const fill = theme.getTerritoryColor(base);
			const edge = theme.getBorderColor(base);
			territory.push((dark ? toDarkPastelColor(fill, "territory") : fill).toRGB());
			border.push((dark ? toDarkPastelColor(edge, "border") : edge).toRGB());
		}

		for (let i = 0; i < owner.length; i++) {
			const id = owner[i];
			if (id === 0) continue;
			const c = territory[id - 1];
			blend(pixels, i, c.r, c.g, c.b, c.a);
		}

		const thickness = Math.max(2, Math.round(Math.min(width, height) / 450));
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const i = y * width + x;
				const id = owner[i];
				if (id === 0) continue;
				const edge = (x >= thickness && owner[i - thickness] !== id)
					|| (x < width - thickness && owner[i + thickness] !== id)
					|| (y >= thickness && owner[i - thickness * width] !== id)
					|| (y < height - thickness && owner[i + thickness * width] !== id);
				if (!edge) continue;
				const c = border[id - 1];
				blend(pixels, i, c.r, c.g, c.b, c.a);
			}
		}
	}

	context.putImageData(image, 0, 0);
	return canvas;
}
