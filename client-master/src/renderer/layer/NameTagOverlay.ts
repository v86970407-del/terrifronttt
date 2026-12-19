import {getUsableFlagURL, markFlagFailed} from "../../util/flags/CountryFlags";

/**
 * Name tags of human players and the crown of the leader, drawn over the map as page elements (like {@link FlagOverlay}).
 *
 * A name tag is a small dark badge with the player's flag on the left and their name on the right. Bots keep the plain
 * map text, so players stand out from them. The crown is a pixel art crown that sits above the name of whoever is first
 * on the leaderboard.
 *
 * Everything in a tag is sized in `em`, so a tag is scaled by setting one font size. Styling lives in base.css
 * (.name-tag-layer, .name-tag, .name-crown).
 */

/** Height of a tag in em. */
export const NAME_TAG_HEIGHT_EM = 2.5;
/** Tags and crowns below this font size (px) are not drawn, they would only be a smudge. */
export const NAME_TAG_MIN_FONT_SIZE = 5.5;

/** Horizontal sizes of a tag in em, keep in sync with .name-tag in base.css. */
const PAD_LEFT_WITH_FLAG_EM = 0.7;
const FLAG_WIDTH_EM = 2.7;
const FLAG_GAP_EM = 0.65;
const PAD_EDGE_EM = 0.9;
const PAD_RIGHT_EM = 1.0;

/** Position and size changes below this many pixels are ignored, so a still map costs no style updates. */
const EPSILON = 0.1;

/** Crown pixel art, one character per pixel: # gold, h highlight, d shade, r red gem, b blue gem. */
const CROWN_ROWS = [
	"......h......",
	"h.....h.....h",
	"##...###...##",
	"###.#####.###",
	"##r###b###r##",
	"#############",
	"ddddddddddddd"
];
const CROWN_COLORS: Record<string, string> = {"#": "#ffd23f", "h": "#fff3a6", "d": "#d9961a", "r": "#e8473f", "b": "#3f8fe8"};
const CROWN_OUTLINE = "#5c3606";
/** Width of the crown in em. */
const CROWN_WIDTH_EM = 3.4;

export interface NameTagPlacement {
	/** Player id, one tag per player */
	id: number;
	name: string;
	/** Flag to show in the tag, if any */
	flagSlug?: string | undefined;
	/** Center of the tag in screen pixels */
	x: number;
	y: number;
	/** Font size of the tag in px, the tag is {@link NAME_TAG_HEIGHT_EM} times as high */
	fontSize: number;
}

export interface CrownPlacement {
	/** Middle of the lower edge of the crown in screen pixels */
	x: number;
	y: number;
	fontSize: number;
}

interface TagEntry {
	element: HTMLDivElement;
	text: HTMLSpanElement;
	flag: HTMLImageElement | undefined;
	name: string;
	slug: string | undefined;
	x: number;
	y: number;
	fontSize: number;
	shown: boolean;
}

/* ------------------------------------------------------------------ text measuring */

const measureContext = document.createElement("canvas").getContext("2d");
const widthCache = new Map<string, number>();

// the tag font is loaded when it is first used, measure again once it is there
void document.fonts?.load('16px "Minecraftia 2.0"').then(() => widthCache.clear()).catch(() => {});
document.fonts?.addEventListener("loadingdone", () => widthCache.clear());

function textWidthEm(text: string): number {
	let width = widthCache.get(text);
	if (width === undefined) {
		if (measureContext) {
			measureContext.font = '100px "Minecraftia 2.0", monospace';
			width = measureContext.measureText(text).width / 100;
		} else {
			width = text.length * 0.6;
		}
		widthCache.set(text, width);
	}
	return width;
}

/**
 * @param name the player name
 * @param hasFlag whether the tag shows a flag
 * @returns the width of the tag for this name in em
 */
export function nameTagWidthEm(name: string, hasFlag: boolean): number {
	const left = hasFlag ? PAD_LEFT_WITH_FLAG_EM + FLAG_WIDTH_EM + FLAG_GAP_EM : PAD_EDGE_EM;
	return left + textWidthEm(name) + (hasFlag ? PAD_RIGHT_EM : PAD_EDGE_EM);
}

/* ------------------------------------------------------------------ overlay */

export class NameTagOverlay {
	private layer: HTMLDivElement | undefined;
	private readonly tags = new Map<number, TagEntry>();
	private crown: { element: HTMLDivElement, x: number, y: number, fontSize: number, shown: boolean } | undefined;

	/**
	 * Show the given tags and crown, and hide all others. Call once per frame.
	 * @param placements the tags to show
	 * @param crown where to show the crown, or null for no crown
	 */
	update(placements: readonly NameTagPlacement[], crown: CrownPlacement | null): void {
		const visible = new Set<number>();
		for (const placement of placements) {
			if (placement.fontSize < NAME_TAG_MIN_FONT_SIZE) continue;
			const entry = this.entryFor(placement);
			if (!entry) continue;
			this.place(entry, placement);
			visible.add(placement.id);
		}
		for (const [id, entry] of this.tags) {
			if (!visible.has(id)) this.setTagShown(entry, false);
		}
		this.updateCrown(crown);
	}

	/**
	 * Remove everything, e.g. when the game ends.
	 */
	clear(): void {
		this.layer?.remove();
		this.layer = undefined;
		this.tags.clear();
		this.crown = undefined;
	}

	private place(entry: TagEntry, placement: NameTagPlacement): void {
		const {x, y, fontSize} = placement;
		if (x > window.innerWidth + 400 || y > window.innerHeight + 100 || x < -400 || y < -100) {
			this.setTagShown(entry, false);
			return;
		}
		const style = entry.element.style;
		if (Math.abs(fontSize - entry.fontSize) > EPSILON) {
			entry.fontSize = fontSize;
			style.fontSize = `${fontSize}px`;
		}
		if (Math.abs(x - entry.x) > EPSILON || Math.abs(y - entry.y) > EPSILON) {
			entry.x = x;
			entry.y = y;
			style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
		}
		this.setTagShown(entry, true);
	}

	private setTagShown(entry: TagEntry, shown: boolean): void {
		if (entry.shown === shown) return;
		entry.shown = shown;
		entry.element.classList.toggle("is-visible", shown);
	}

	private entryFor(placement: NameTagPlacement): TagEntry | undefined {
		let entry = this.tags.get(placement.id);
		if (entry && (entry.name !== placement.name || entry.slug !== placement.flagSlug)) {
			entry.element.remove();
			this.tags.delete(placement.id);
			entry = undefined;
		}
		entry ??= this.createEntry(placement);
		return entry;
	}

	private createEntry(placement: NameTagPlacement): TagEntry {
		const element = document.createElement("div");
		element.className = "name-tag";

		let flag: HTMLImageElement | undefined;
		const url = placement.flagSlug ? getUsableFlagURL(placement.flagSlug) : undefined;
		if (url && placement.flagSlug) {
			const slug = placement.flagSlug;
			flag = document.createElement("img");
			flag.className = "name-tag-flag";
			flag.alt = "";
			flag.draggable = false;
			flag.decoding = "async";
			flag.addEventListener("error", () => {
				// no flag for this player for a while, the tag is rebuilt without it
				markFlagFailed(slug);
				flag?.remove();
			});
			flag.src = url;
			element.appendChild(flag);
		}

		const text = document.createElement("span");
		text.className = "name-tag-text";
		text.textContent = placement.name;
		element.appendChild(text);

		const entry: TagEntry = {element, text, flag, name: placement.name, slug: placement.flagSlug, x: Infinity, y: Infinity, fontSize: 0, shown: false};
		this.tags.set(placement.id, entry);
		this.getLayer().appendChild(element);
		return entry;
	}

	private updateCrown(placement: CrownPlacement | null): void {
		if (!placement || placement.fontSize < NAME_TAG_MIN_FONT_SIZE) {
			if (this.crown?.shown) {
				this.crown.shown = false;
				this.crown.element.classList.remove("is-visible");
			}
			return;
		}
		if (!this.crown) {
			const element = document.createElement("div");
			element.className = "name-crown";
			element.appendChild(buildCrownSvg());
			this.getLayer().appendChild(element);
			this.crown = {element, x: Infinity, y: Infinity, fontSize: 0, shown: false};
		}
		const crown = this.crown;
		const style = crown.element.style;
		if (Math.abs(placement.fontSize - crown.fontSize) > EPSILON) {
			crown.fontSize = placement.fontSize;
			style.fontSize = `${placement.fontSize}px`;
		}
		if (Math.abs(placement.x - crown.x) > EPSILON || Math.abs(placement.y - crown.y) > EPSILON) {
			crown.x = placement.x;
			crown.y = placement.y;
			style.transform = `translate3d(${placement.x}px, ${placement.y}px, 0) translate(-50%, -100%)`;
		}
		if (!crown.shown) {
			crown.shown = true;
			crown.element.classList.add("is-visible");
		}
	}

	private getLayer(): HTMLDivElement {
		if (!this.layer) {
			this.layer = document.createElement("div");
			this.layer.className = "name-tag-layer";
			this.layer.setAttribute("aria-hidden", "true");
			document.body.appendChild(this.layer);
		}
		return this.layer;
	}
}

/** Builds the pixel crown as an SVG, with a dark outline around the gold. */
function buildCrownSvg(): SVGSVGElement {
	const ns = "http://www.w3.org/2000/svg";
	const columns = CROWN_ROWS[0].length;
	const rows = CROWN_ROWS.length;
	const svg = document.createElementNS(ns, "svg");
	svg.setAttribute("viewBox", `-1 -1 ${columns + 2} ${rows + 2}`);
	svg.setAttribute("shape-rendering", "crispEdges");
	svg.classList.add("name-crown-image");

	const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < columns && y < rows && CROWN_ROWS[y][x] !== ".";
	const addPixel = (x: number, y: number, color: string) => {
		const rect = document.createElementNS(ns, "rect");
		rect.setAttribute("x", String(x));
		rect.setAttribute("y", String(y));
		rect.setAttribute("width", "1");
		rect.setAttribute("height", "1");
		rect.setAttribute("fill", color);
		svg.appendChild(rect);
	};

	// outline: every empty pixel next to a crown pixel (sides and corners)
	for (let y = -1; y <= rows; y++) {
		for (let x = -1; x <= columns; x++) {
			if (filled(x, y)) continue;
			let next = false;
			for (let dy = -1; dy <= 1 && !next; dy++) {
				for (let dx = -1; dx <= 1; dx++) {
					if (filled(x + dx, y + dy)) {
						next = true;
						break;
					}
				}
			}
			if (next) addPixel(x, y, CROWN_OUTLINE);
		}
	}
	for (let y = 0; y < rows; y++) {
		for (let x = 0; x < columns; x++) {
			const color = CROWN_COLORS[CROWN_ROWS[y][x]];
			if (color) addPixel(x, y, color);
		}
	}
	return svg;
}

/** The crown is {@link CROWN_WIDTH_EM} wide, exported for the CSS to stay in sync. */
export const NAME_CROWN_WIDTH_EM = CROWN_WIDTH_EM;
