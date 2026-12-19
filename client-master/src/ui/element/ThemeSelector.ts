import {getDefaultMapIds, loadMapPreviewData} from "../../map/MapRegistry";
import type {RawMapData} from "../../map/codec/MapCodec";
import {getRegisteredThemes, isDarkMode, toDarkPastelColor, type GameTheme} from "../../renderer/GameTheme";
import {renderMapPreview} from "../../renderer/MapPreview";
import {HSLColor} from "../../util/HSLColor";
import {getSetting, getSettingObject, registerSettingListener} from "../../util/settings/UserSettingManager";
import {blockInteraction} from "../UIEventResolver";
import {hideUIElement, registerUIElement, showUIElement} from "../UIManager";
import {ContentField} from "../type/ContentField";
import {displayAlert} from "../type/TextNode";
import {fadeOutLoadingScreen, hideLoadingScreen, isLoadingScreenActive, showLoadingScreen, whenMinimumTimePassed} from "./LoadingScreen";

//@module ui

/**
 * Theme selector: a showcase for the game's themes, opened from the home menu.
 *
 * Every theme is shown on a real map with sample territories, drawn the same way the game draws it, so the preview is
 * what a match will look like. Browsing does not change anything; "Select" applies the theme. The whole screen takes on
 * the previewed theme's background colour and the preview is revealed with a wipe when the theme changes.
 */

const OPEN_MIN_DISPLAY_MS = 1600;
const LEAVE_MS = 400;
const WIPE_MS = 750;

const THEME_INFO: Record<string, { name: string, tagline: string }> = {
	pastel: {name: "Pastel", tagline: "Soft colours and calm seas. Easy on the eyes, with a night mode."},
	classic: {name: "Classic", tagline: "Deep navy seas and a muted, old-school war map."},
	cartoon: {name: "Cartoon", tagline: "Bright, bold colours with glowing coastlines."}
};
const THEME_ORDER = ["pastel", "classic", "cartoon"];

interface ThemeEntry {
	theme: GameTheme;
	name: string;
	tagline: string;
	tile: HTMLButtonElement;
	thumbnail: HTMLCanvasElement;
	check: HTMLSpanElement;
}

let entries: ThemeEntry[] = [];
let index = 0;
let mapData: RawMapData | null = null;
let aspect = 1;
const previews = new Map<string, HTMLCanvasElement>();
let opening = false;
let leaving = false;
let openToken = 0;
let showToken = 0;
/** Tracked from the setting listener, because the "menu-theme-change" event can arrive before the setting reads back the new value. */
let darkModeOn = getSetting("dark-mode");


/* ------------------------------------------------------------------ previews */

function previewKey(theme: GameTheme): string {
	return `${theme.id}|${isDarkMode(theme) ? "dark" : "light"}`;
}

function nextFrame(): Promise<void> {
	return new Promise(resolve => window.setTimeout(resolve, 0));
}

function orderedThemes(): GameTheme[] {
	const rank = (theme: GameTheme) => {
		const position = THEME_ORDER.indexOf(theme.id);
		return position === -1 ? THEME_ORDER.length : position;
	};
	return getRegisteredThemes().sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
}

function titleCase(id: string): string {
	return id.charAt(0).toUpperCase() + id.slice(1).replace(/[-_]/g, " ");
}

async function previewFor(theme: GameTheme): Promise<HTMLCanvasElement> {
	const key = previewKey(theme);
	let canvas = previews.get(key);
	if (!canvas) {
		if (!mapData) throw new Error("Map data is not loaded");
		await nextFrame();
		canvas = renderMapPreview(mapData, theme, {territories: true});
		previews.set(key, canvas);
	}
	return canvas;
}

async function prepare(token: number): Promise<void> {
	if (!mapData) {
		const maps = getDefaultMapIds().map(([id, info]) => ({id, name: info.name}));
		if (maps.length === 0) throw new Error("No maps available");
		const map = maps.find(candidate => /europe/i.test(candidate.name)) ?? maps[0];
		mapData = await loadMapPreviewData(map.id);
		aspect = mapData.width / mapData.height;
	}
	for (const theme of orderedThemes()) {
		if (token !== openToken) return;
		await previewFor(theme);
	}
}

/** Draws a centred square of the preview into a small canvas for the theme dock. */
function drawThumbnail(thumbnail: HTMLCanvasElement, source: HTMLCanvasElement): void {
	const side = Math.min(source.width, source.height) * 0.62;
	const context = thumbnail.getContext("2d");
	if (!context) return;
	context.imageSmoothingQuality = "high";
	context.clearRect(0, 0, thumbnail.width, thumbnail.height);
	context.drawImage(source, (source.width - side) / 2, (source.height - side) * 0.55, side, side, 0, 0, thumbnail.width, thumbnail.height);
}

function cssColor(color: { r: number, g: number, b: number }): string {
	return `rgb(${color.r}, ${color.g}, ${color.b})`;
}

function stageColor(theme: GameTheme): string {
	const background = theme.getBackgroundColor();
	return cssColor((isDarkMode(theme) ? toDarkPastelColor(background, "background") : background).toRGB());
}

/** Colours that describe the theme at a glance: water, land, mountains, a territory and its border. */
function swatchColors(theme: GameTheme): { label: string, color: string }[] {
	const dark = isDarkMode(theme);
	const result: { label: string, color: string }[] = [];
	for (const [label, base] of [["Water", "water"], ["Land", "grass"], ["Mountains", "mountain"]] as const) {
		const type = mapData?.types.find(candidate => candidate.colorBase === base);
		if (!type) continue;
		const color = theme.getTileColor(type);
		result.push({label, color: cssColor((dark ? toDarkPastelColor(color, "map", base) : color).toRGB())});
	}
	const sample = new HSLColor(210, 1, 0.5);
	const territory = theme.getTerritoryColor(sample);
	const border = theme.getBorderColor(sample);
	result.push({label: "Territory", color: cssColor((dark ? toDarkPastelColor(territory, "territory") : territory).toRGB())});
	result.push({label: "Border", color: cssColor((dark ? toDarkPastelColor(border, "border") : border).toRGB())});
	return result;
}

/* ------------------------------------------------------------------ DOM */

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

const root = element("div", "ts-root");
root.id = "ThemeSelector";
root.setAttribute("role", "dialog");
root.setAttribute("aria-label", "Choose Your Theme");
root.style.display = "none";

const backdrop = element("div", "ts-backdrop");
const vignette = element("div", "ts-vignette");
const title = element("h1", "ts-title", "Choose Your Theme");

const dock = element("div", "ts-dock");
dock.setAttribute("role", "listbox");
dock.setAttribute("aria-label", "Themes");

const frame = element("div", "ts-frame");
const hero = element("div", "ts-hero");
hero.appendChild(frame);

const infoName = element("h2", "ts-info-name");
const infoTagline = element("p", "ts-info-tagline");
const swatches = element("div", "ts-swatches");
const info = element("div", "ts-info");
info.append(infoName, infoTagline, swatches);

const showcase = element("div", "ts-showcase");
showcase.append(hero, info);

const main = element("div", "ts-main");
main.append(dock, showcase, element("div", "ts-main-balance"));

const backButton = element("button", "ts-button ts-back", "Back");
backButton.type = "button";
const selectButton = element("button", "ts-button ts-select", "SELECT");
selectButton.type = "button";
const darkToggle = element("button", "ts-button ts-toggle");
darkToggle.type = "button";
darkToggle.setAttribute("aria-live", "polite");

const footer = element("div", "ts-footer");
footer.append(backButton, selectButton, darkToggle);

registerSettingListener("dark-mode", value => {
	darkModeOn = value;
	darkToggle.textContent = `Dark Mode: ${value ? "On" : "Off"}`;
});

root.append(backdrop, vignette, title, main, footer);
document.body.appendChild(root);
blockInteraction(root);
const selectorElement = new ContentField(root, root);
registerUIElement("ThemeSelector", selectorElement);
selectorElement.hideListeners.register(() => resetState());

/* ------------------------------------------------------------------ showing a theme */

function buildEntries(): void {
	dock.replaceChildren();
	entries = orderedThemes().map((theme, position) => {
		const info = THEME_INFO[theme.id] ?? {name: titleCase(theme.id), tagline: ""};
		const tile = element("button", "ts-tile");
		tile.type = "button";
		tile.setAttribute("role", "option");
		const thumbnail = element("canvas", "ts-tile-thumb");
		thumbnail.width = 176;
		thumbnail.height = 176;
		const check = element("span", "ts-tile-check");
		check.setAttribute("aria-label", "In use");
		check.hidden = true;
		tile.append(thumbnail, check, element("span", "ts-tile-name", info.name));
		tile.addEventListener("click", () => show(position));
		dock.appendChild(tile);
		return {theme, name: info.name, tagline: info.tagline, tile, thumbnail, check};
	});
	index = Math.max(0, entries.findIndex(entry => entry.theme.id === getSetting("theme").id));
	frame.style.setProperty("--ar", String(aspect));
}

function refreshThumbnails(): void {
	for (const entry of entries) {
		const canvas = previews.get(previewKey(entry.theme));
		if (canvas) drawThumbnail(entry.thumbnail, canvas);
	}
}

function refreshState(): void {
	const current = entries[index];
	if (!current) return;
	const inUse = getSetting("theme").id === current.theme.id;
	entries.forEach((entry, position) => {
		const selected = position === index;
		entry.tile.classList.toggle("ts-tile-current", selected);
		entry.tile.setAttribute("aria-selected", String(selected));
		entry.check.hidden = getSetting("theme").id !== entry.theme.id;
	});
	selectButton.textContent = inUse ? "SELECTED" : "SELECT";
	selectButton.disabled = inUse;
	const pastel = current.theme.id === "pastel";
	darkToggle.style.visibility = pastel ? "visible" : "hidden";
	darkToggle.tabIndex = pastel ? 0 : -1;
	darkToggle.textContent = `Dark Mode: ${darkModeOn ? "On" : "Off"}`;
}

function refreshInfo(animate: boolean): void {
	const current = entries[index];
	if (!current) return;
	infoName.textContent = current.name;
	infoTagline.textContent = current.tagline;
	swatches.replaceChildren(...swatchColors(current.theme).map(({label, color}) => {
		const chip = element("span", "ts-swatch");
		chip.style.backgroundColor = color;
		chip.title = label;
		chip.setAttribute("role", "img");
		chip.setAttribute("aria-label", `${label} colour`);
		return chip;
	}));
	backdrop.style.backgroundColor = stageColor(current.theme);
	if (animate && !reducedMotion()) {
		info.animate([{opacity: 0, transform: "translateY(10px)"}, {opacity: 1, transform: "none"}], {duration: 380, easing: "ease-out"});
	}
}

function reducedMotion(): boolean {
	return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function copyLayer(source: HTMLCanvasElement): HTMLCanvasElement {
	const layer = element("canvas", "ts-layer");
	layer.width = source.width;
	layer.height = source.height;
	layer.getContext("2d")?.drawImage(source, 0, 0);
	return layer;
}

/** Puts a new preview on top of the frame, revealed by a wipe (or a fade when the theme itself did not change). */
function setPreview(source: HTMLCanvasElement, direction: number): void {
	const layer = copyLayer(source);
	const previous = Array.from(frame.querySelectorAll<HTMLElement>(".ts-layer"));
	frame.querySelectorAll(".ts-wipe-edge").forEach(edge => edge.remove());
	// a wipe still running is finished at once, the newest picture becomes the base of the next one
	previous.slice(0, -1).forEach(old => old.remove());
	frame.appendChild(layer);

	if (previous.length === 0 || reducedMotion()) {
		previous.forEach(old => old.remove());
		return;
	}
	const done = () => {
		previous.forEach(old => old.remove());
		frame.querySelectorAll(".ts-wipe-edge").forEach(edge => edge.remove());
	};

	if (direction === 0) {
		layer.animate([{opacity: 0}, {opacity: 1}], {duration: 450, easing: "ease-out"}).onfinish = done;
		return;
	}

	const forward = direction > 0;
	const easing = "cubic-bezier(0.65, 0, 0.35, 1)";
	const edge = element("div", "ts-wipe-edge");
	frame.appendChild(edge);
	layer.animate(
		[{clipPath: forward ? "inset(0 100% 0 0)" : "inset(0 0 0 100%)"}, {clipPath: "inset(0 0 0 0)"}],
		{duration: WIPE_MS, easing, fill: "both"}
	).onfinish = done;
	edge.animate(
		[{left: forward ? "0%" : "100%", opacity: 1}, {left: forward ? "100%" : "0%", opacity: 1, offset: 0.92}, {left: forward ? "100%" : "0%", opacity: 0}],
		{duration: WIPE_MS, easing, fill: "both"}
	);
}

async function show(position: number, initial = false): Promise<void> {
	if (entries.length === 0) return;
	const next = ((position % entries.length) + entries.length) % entries.length;
	if (!initial && next === index && frame.querySelector(".ts-layer")) return;
	const direction = initial ? 0 : Math.sign(next - index);
	index = next;
	const token = ++showToken;
	refreshState();
	refreshInfo(!initial);
	const canvas = await previewFor(entries[index].theme);
	if (token !== showToken) return; // another theme was picked while this one was being drawn
	refreshThumbnails();
	setPreview(canvas, direction);
}

function applyTheme(): void {
	const current = entries[index];
	if (!current || getSetting("theme").id === current.theme.id) return;
	getSettingObject("theme").select(current.theme.id).save();
	refreshState();
	if (!reducedMotion()) {
		frame.animate(
			[{boxShadow: "0 0 0 0 rgba(255, 240, 163, 0.9)"}, {boxShadow: "0 0 0 28px rgba(255, 240, 163, 0)"}],
			{duration: 650, easing: "ease-out"}
		);
	}
}

function toggleDarkMode(): void {
	// The home menu listens to the setting and updates its own look; the preview of the Pastel theme follows
	getSettingObject("dark-mode").set(!darkModeOn).save();
}

window.addEventListener("menu-theme-change", () => {
	if (root.style.display === "none") return;
	const token = ++showToken;
	refreshState();
	refreshInfo(false);
	const current = entries[index];
	previewFor(current.theme).then(canvas => {
		if (token !== showToken) return;
		refreshThumbnails();
		setPreview(canvas, 0);
	}).catch((error: unknown) => console.error("Failed to redraw the theme preview.", error));
});

selectButton.addEventListener("click", applyTheme);
darkToggle.addEventListener("click", toggleDarkMode);
backButton.addEventListener("click", () => closeThemeSelector());

let wheelLockedUntil = 0;
showcase.addEventListener("wheel", event => {
	const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
	if (Math.abs(delta) < 4 || performance.now() < wheelLockedUntil) return;
	wheelLockedUntil = performance.now() + 500;
	void show(index + (delta > 0 ? 1 : -1));
}, {passive: true});

document.addEventListener("keydown", event => {
	if (root.style.display === "none" || leaving || isLoadingScreenActive()) return;
	switch (event.key) {
		case "ArrowLeft":
		case "ArrowUp":
			void show(index - 1);
			break;
		case "ArrowRight":
		case "ArrowDown":
			void show(index + 1);
			break;
		case "Escape":
			closeThemeSelector();
			break;
		case "Enter":
			if (!(event.target instanceof HTMLButtonElement)) applyTheme();
			break;
		default:
			return;
	}
	event.preventDefault();
});

/* ------------------------------------------------------------------ opening and closing */

function resetState(): void {
	root.classList.remove("ts-in", "ts-leaving");
	leaving = false;
	frame.replaceChildren();
}

/**
 * Opens the theme selector. Like the map selector, the loading screen covers the menu while the previews are drawn in
 * the background, then it fades out to reveal the selector.
 */
export function openThemeSelector(): void {
	if (opening || leaving || root.style.display !== "none") return;
	opening = true;
	const token = ++openToken;

	showLoadingScreen("Theme Selector", () => {
		openToken++;
		opening = false;
		fadeOutLoadingScreen();
	}, {minDisplayMs: OPEN_MIN_DISPLAY_MS});

	Promise.all([prepare(token), whenMinimumTimePassed()]).then(async () => {
		if (token !== openToken) return;
		opening = false;
		resetState();
		buildEntries();
		showUIElement("ThemeSelector");
		await show(index, true);
		refreshThumbnails();
		void root.offsetWidth; // commit the hidden pose so the entrance transitions run
		root.classList.add("ts-in");
		fadeOutLoadingScreen();
	}).catch((error: unknown) => {
		if (token !== openToken) return;
		console.error("Failed to open the theme selector.", error);
		opening = false;
		hideLoadingScreen();
		displayAlert("danger", "Could not open the theme selector.", "slow");
	});
}

/** Leaves the theme selector and fades back to the home menu. */
export function closeThemeSelector(): void {
	if (leaving || root.style.display === "none") return;
	leaving = true;
	root.classList.remove("ts-in");
	root.classList.add("ts-leaving");
	window.setTimeout(() => hideUIElement("ThemeSelector"), reducedMotion() ? 0 : LEAVE_MS);
}
