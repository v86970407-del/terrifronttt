import {getDefaultMapIds, loadMapPreviewData} from "../../map/MapRegistry";
import type {RawMapData} from "../../map/codec/MapCodec";
import {isDarkMode, toDarkPastelColor, type GameTheme} from "../../renderer/GameTheme";
import {getSetting} from "../../util/settings/UserSettingManager";
import {GameModeIds} from "../../network/protocol/util/GameTypeIds";
import {cancelGameLoad, tryStartGame} from "../../game/GameLoader";
import {blockInteraction} from "../UIEventResolver";
import {hideUIElement, registerUIElement, showUIElement} from "../UIManager";
import {ContentField} from "../type/ContentField";
import {displayAlert} from "../type/TextNode";
import {fadeOutLoadingScreen, hideLoadingScreen, isLoadingScreenActive, showLoadingScreen, whenMinimumTimePassed} from "./LoadingScreen";

//@module ui

/**
 * Map selector: the screen between "Singleplayer" and the game.
 *
 * Opening it behaves like loading a game: the loading screen covers the home menu while the previews are drawn in the
 * background, then it fades out and the selector arrives. Every map is drawn from its real tile data with the colours of
 * the current theme, so a preview looks like the map does in the game (without players, HUD or anything else).
 *
 * The map in the middle is the selected one. Its neighbours peek in from the sides. Arrows, the keyboard, a swipe, the
 * mouse wheel, a click on a peeking map or the map list in the bottom right corner all change the selection.
 */

/** The loading screen is shown at least this long while the selector opens, so it does not just flash by. */
const OPEN_MIN_DISPLAY_MS = 1600;
/** Duration of the leaving animation, keep in sync with #MapSelector.ms-leaving in base.css. */
const LEAVE_MS = 400;
/** Size of the peeking maps compared to the selected one. */
const SIDE_SCALE = 0.78;
/** How far a swipe has to travel (in px) to change the map. */
const SWIPE_DISTANCE = 60;

interface MapEntry {
	id: string;
	name: string;
	/** Aspect ratio (width / height) of the map */
	aspect: number;
	/** Drawn preview, null if the map could not be decoded */
	canvas: HTMLCanvasElement | null;
	slide: HTMLDivElement;
	option: HTMLButtonElement;
}

type PreviewCache = { themeKey: string, canvas: HTMLCanvasElement | null, aspect: number };

const previewCache = new Map<string, PreviewCache>();
let entries: MapEntry[] = [];
let index = 0;
let listOpen = false;
let opening = false;
let leaving = false;
let openToken = 0;

/* ------------------------------------------------------------------ preview drawing */

function themeKey(theme: GameTheme): string {
	return `${theme.id}|${isDarkMode(theme) ? "dark" : "light"}`;
}

/** Draws every tile with the colour the game would use for it. */
function drawPreview(data: RawMapData, theme: GameTheme): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.width = data.width;
	canvas.height = data.height;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("2D canvas is not available");

	const dark = isDarkMode(theme);
	const palette = new Uint32Array(Math.max(data.types.length, 1));
	data.types.forEach((type, id) => {
		const tileColor = theme.getTileColor(type);
		const {r, g, b} = (dark ? toDarkPastelColor(tileColor, "map", type.colorBase) : tileColor).toRGB();
		palette[id] = (255 << 24) | (b << 16) | (g << 8) | r; // ABGR, little endian RGBA
	});

	const image = context.createImageData(data.width, data.height);
	const pixels = new Uint32Array(image.data.buffer);
	for (let i = 0; i < pixels.length; i++) pixels[i] = palette[data.tiles[i]] ?? 0;
	context.putImageData(image, 0, 0);
	return canvas;
}

/** Lets the browser paint (and the loading screen's hourglass turn) between two maps. */
function nextFrame(): Promise<void> {
	return new Promise(resolve => window.setTimeout(resolve, 0));
}

/** The stage uses the same background colour as the game does behind the map. */
function applyStageBackground(): void {
	const theme = getSetting("theme");
	const background = theme.getBackgroundColor();
	const {r, g, b} = (isDarkMode(theme) ? toDarkPastelColor(background, "background") : background).toRGB();
	root.style.setProperty("--ms-bg", `rgb(${r}, ${g}, ${b})`);
}

function sortedMaps(): { id: string, name: string }[] {
	return getDefaultMapIds()
		.map(([id, info]) => ({id, name: info.name}))
		.sort((a, b) => a.name.localeCompare(b.name));
}

async function preparePreviews(token: number): Promise<void> {
	const theme = getSetting("theme");
	const key = themeKey(theme);
	for (const map of sortedMaps()) {
		if (token !== openToken) return;
		if (previewCache.get(map.id)?.themeKey === key) continue;
		await nextFrame();
		try {
			const data = await loadMapPreviewData(map.id);
			previewCache.set(map.id, {themeKey: key, canvas: drawPreview(data, theme), aspect: data.width / data.height});
		} catch (error) {
			console.error(`Failed to draw the preview of map ${map.name}.`, error);
			previewCache.set(map.id, {themeKey: key, canvas: null, aspect: 1});
		}
	}
}

/* ------------------------------------------------------------------ DOM */

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

const root = element("div", "ms-root");
root.id = "MapSelector";
root.setAttribute("role", "dialog");
root.setAttribute("aria-label", "Select Your Map");
root.style.display = "none";

const title = element("h1", "ms-title", "Select Your Map");

const stage = element("div", "ms-stage");
stage.tabIndex = -1;
const track = element("div", "ms-track");
stage.appendChild(track);

const arrowPrevious = element("button", "ms-arrow ms-arrow-previous");
arrowPrevious.type = "button";
arrowPrevious.setAttribute("aria-label", "Previous map");
arrowPrevious.appendChild(element("span", "ms-arrow-icon"));
const arrowNext = element("button", "ms-arrow ms-arrow-next");
arrowNext.type = "button";
arrowNext.setAttribute("aria-label", "Next map");
arrowNext.appendChild(element("span", "ms-arrow-icon"));
stage.append(arrowPrevious, arrowNext);

const backButton = element("button", "ms-button ms-back", "Back");
backButton.type = "button";

const playButton = element("button", "ms-button ms-play", "PLAY!");
playButton.type = "button";

const picker = element("div", "ms-picker");
const pickerButton = element("button", "ms-picker-button");
pickerButton.type = "button";
pickerButton.setAttribute("aria-haspopup", "listbox");
pickerButton.setAttribute("aria-expanded", "false");
const pickerName = element("span", "ms-picker-name");
const pickerCaret = element("span", "ms-picker-caret");
pickerCaret.setAttribute("aria-hidden", "true");
pickerButton.append(pickerName, pickerCaret);
const pickerList = element("div", "ms-picker-list");
pickerList.setAttribute("role", "listbox");
pickerList.setAttribute("aria-label", "Maps");
pickerList.hidden = true;
picker.append(pickerList, pickerButton);

const footer = element("div", "ms-footer");
footer.append(backButton, playButton, picker);

root.append(title, stage, footer);
document.body.appendChild(root);
blockInteraction(root);
const selectorElement = new ContentField(root, root);
registerUIElement("MapSelector", selectorElement);
// Whenever the selector is hidden (Back, the game starting, a failed load), the next opening starts from a clean state
selectorElement.hideListeners.register(() => resetState());

/* ------------------------------------------------------------------ carousel */

function buildEntries(): void {
	track.replaceChildren();
	pickerList.replaceChildren();
	entries = sortedMaps().map((map, position) => {
		const preview = previewCache.get(map.id);
		const slide = element("div", "ms-slide");
		slide.setAttribute("role", "group");
		slide.setAttribute("aria-label", map.name);
		if (preview?.canvas) {
			preview.canvas.classList.add("ms-map");
			preview.canvas.setAttribute("aria-hidden", "true");
			slide.appendChild(preview.canvas);
		} else {
			slide.appendChild(element("span", "ms-map-missing", "Preview unavailable"));
		}
		slide.addEventListener("click", () => {
			if (position !== index) select(position);
		});
		track.appendChild(slide);

		const option = element("button", "ms-picker-option", map.name);
		option.type = "button";
		option.setAttribute("role", "option");
		option.addEventListener("click", () => {
			select(position);
			setListOpen(false);
			pickerButton.focus();
		});
		pickerList.appendChild(option);

		return {id: map.id, name: map.name, aspect: preview?.aspect ?? 1, canvas: preview?.canvas ?? null, slide, option};
	});
	index = Math.min(index, Math.max(entries.length - 1, 0));
}

/** Places every slide relative to the selected one. Sizes depend on the window, positions on the selection. */
function layout(): void {
	const width = stage.clientWidth;
	const height = stage.clientHeight;
	if (width === 0 || height === 0) return;

	const peek = Math.min(Math.max(width * 0.075, 36), 120); // how much of the neighbour shows
	const maxWidth = Math.max(width - 2 * (peek + 28), 120);
	const maxHeight = height * 0.9;

	entries.forEach((entry, position) => {
		const slideWidth = Math.floor(Math.min(maxWidth, maxHeight * entry.aspect));
		const slideHeight = Math.floor(slideWidth / entry.aspect);
		const offset = position - index;
		const direction = Math.sign(offset);

		let x = 0;
		let scale = 1;
		let opacity = 1;
		if (offset !== 0) {
			scale = SIDE_SCALE;
			const sideWidth = slideWidth * scale;
			// the neighbour's inner edge sits `peek` pixels inside the window edge
			x = direction * (width / 2 - peek + sideWidth / 2);
			if (Math.abs(offset) > 1) {
				x += direction * (Math.abs(offset) - 1) * (sideWidth + 40);
				opacity = 0;
			} else {
				opacity = 0.62;
			}
		}

		const {slide} = entry;
		slide.style.width = `${slideWidth}px`;
		slide.style.height = `${slideHeight}px`;
		slide.style.transform = `translate(-50%, -50%) translateX(${Math.round(x)}px) scale(${scale})`;
		slide.style.opacity = String(opacity);
		slide.style.zIndex = String(10 - Math.abs(offset));
		slide.style.pointerEvents = Math.abs(offset) > 1 ? "none" : "";
		slide.classList.toggle("ms-slide-active", offset === 0);
		slide.classList.toggle("ms-slide-side", Math.abs(offset) === 1);
		slide.setAttribute("aria-hidden", String(offset !== 0));

		entry.option.setAttribute("aria-selected", String(offset === 0));
		entry.option.classList.toggle("ms-picker-option-current", offset === 0);
	});

	const current = entries[index];
	pickerName.textContent = current?.name ?? "No maps";
	arrowPrevious.hidden = index <= 0;
	arrowNext.hidden = index >= entries.length - 1;
	playButton.disabled = !current;
}

function select(position: number): void {
	if (entries.length === 0) return;
	const next = Math.max(0, Math.min(entries.length - 1, position));
	if (next === index) return;
	index = next;
	layout();
	entries[index].option.scrollIntoView({block: "nearest"});
}

function setListOpen(open: boolean): void {
	listOpen = open;
	pickerList.hidden = !open;
	picker.classList.toggle("ms-picker-open", open);
	pickerButton.setAttribute("aria-expanded", String(open));
	if (open) entries[index]?.option.scrollIntoView({block: "nearest"});
}

arrowPrevious.addEventListener("click", () => select(index - 1));
arrowNext.addEventListener("click", () => select(index + 1));
pickerButton.addEventListener("click", () => setListOpen(!listOpen));
document.addEventListener("pointerdown", event => {
	if (listOpen && event.target instanceof Node && !picker.contains(event.target)) setListOpen(false);
}, true);
window.addEventListener("resize", layout);

// swipe / drag on the stage
let dragStartX: number | null = null;
let dragPointer = -1;
stage.addEventListener("pointerdown", event => {
	if (event.button !== 0 || (event.target instanceof Element && event.target.closest(".ms-arrow"))) return;
	dragStartX = event.clientX;
	dragPointer = event.pointerId;
});
const endDrag = (event: PointerEvent) => {
	if (dragStartX === null || event.pointerId !== dragPointer) return;
	const distance = event.clientX - dragStartX;
	dragStartX = null;
	if (Math.abs(distance) >= SWIPE_DISTANCE) select(index + (distance < 0 ? 1 : -1));
};
stage.addEventListener("pointerup", endDrag);
stage.addEventListener("pointercancel", () => dragStartX = null);

// mouse wheel / trackpad
let wheelLockedUntil = 0;
stage.addEventListener("wheel", event => {
	const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
	if (Math.abs(delta) < 4 || performance.now() < wheelLockedUntil) return;
	wheelLockedUntil = performance.now() + 350;
	select(index + (delta > 0 ? 1 : -1));
}, {passive: true});

document.addEventListener("keydown", event => {
	if (root.style.display === "none" || leaving || isLoadingScreenActive()) return;
	switch (event.key) {
		case "ArrowLeft":
			select(index - 1);
			break;
		case "ArrowRight":
			select(index + 1);
			break;
		case "Escape":
			if (listOpen) setListOpen(false);
			else closeMapSelector();
			break;
		case "Enter":
			// a focused button handles Enter itself
			if (!(event.target instanceof HTMLButtonElement)) play();
			break;
		default:
			return;
	}
	event.preventDefault();
});

/* ------------------------------------------------------------------ opening, closing, playing */

/** Resets the animation state, so the next opening starts from the "hidden" pose again. */
function resetState(): void {
	root.classList.remove("ms-in", "ms-leaving");
	leaving = false;
	setListOpen(false);
}

/**
 * Opens the map selector: the loading screen covers the home menu while the previews are prepared in the background,
 * then it fades out and the selector animates in.
 */
export function openMapSelector(): void {
	if (opening || leaving || root.style.display !== "none") return;
	opening = true;
	const token = ++openToken;

	showLoadingScreen("Map Selector", () => {
		// "Go Back" while the selector is still being prepared: stay on the home menu
		openToken++;
		opening = false;
		fadeOutLoadingScreen();
	}, {minDisplayMs: OPEN_MIN_DISPLAY_MS});

	Promise.all([preparePreviews(token), whenMinimumTimePassed()]).then(() => {
		if (token !== openToken) return; // cancelled with "Go Back"
		opening = false;
		resetState();
		buildEntries();
		applyStageBackground();
		showUIElement("MapSelector");
		layout();
		void root.offsetWidth; // commit the hidden pose so the transitions below actually run
		root.classList.add("ms-in");
		fadeOutLoadingScreen();
	}).catch((error: unknown) => {
		if (token !== openToken) return;
		console.error("Failed to open the map selector.", error);
		opening = false;
		hideLoadingScreen();
		displayAlert("danger", "Could not open the map selector.", "slow");
	});
}

/** Leaves the selector and fades back to the home menu, which is still there underneath. */
export function closeMapSelector(): void {
	if (leaving || root.style.display === "none") return;
	leaving = true;
	setListOpen(false);
	root.classList.remove("ms-in");
	root.classList.add("ms-leaving");
	window.setTimeout(() => {
		hideUIElement("MapSelector");
	}, window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : LEAVE_MS);
}

function play(): void {
	const entry = entries[index];
	if (!entry || leaving || isLoadingScreenActive()) return;
	// "Go Back" cancels the load and leaves the player on the map selector
	showLoadingScreen(entry.name, () => {
		cancelGameLoad();
		fadeOutLoadingScreen();
	});
	tryStartGame(entry.id, GameModeIds.FFA, 23452345, [{name: getSetting("player-name"), countryFlag: getSetting("country-flag")}], 0, true, whenMinimumTimePassed());
}

backButton.addEventListener("click", closeMapSelector);
playButton.addEventListener("click", play);
