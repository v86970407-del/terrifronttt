import {gameInitRegistry, gameQuitRegistry} from "../../game/Game";
import {gameLoadFailRegistry} from "../../game/GameLoader";
import {blockInteraction} from "../UIEventResolver";

//@module ui

/**
 * Full screen loading screen with a turning pixel hourglass and a "Go Back" button.
 *
 * It is shown as soon as the player picks a map (singleplayer map list or joining a lobby) and stays until the
 * game is loaded and initialised, but never shorter than {@link MIN_DISPLAY_MS}, so it does not just flash by on
 * fast loads. The player can always leave with "Go Back".
 */

/** The loading screen is never visible for less than this many milliseconds (unless the caller asks for a different time). */
const MIN_DISPLAY_MS = 3000;

/** Duration of the fade out, keep in sync with the transition of .loading-screen-leaving in base.css. */
const FADE_OUT_MS = 450;

/** Time between two animation frames. */
const FRAME_MS = 140;
/** Frames the sand needs to move down one row. */
const FRAMES_PER_SAND_STEP = 3;
/** Frames the hourglass needs to turn upside down. */
const TURN_FRAMES = 4;

/* ------------------------------------------------------------------ pixel hourglass */

/**
 * The hourglass is drawn on a 14x18 pixel grid. It is point symmetric, so after turning it by 180 degrees it looks exactly
 * like it did before. That is what makes the endless loop seamless: turn, reset the sand, repeat.
 */
const GRID_WIDTH = 14;
const GRID_HEIGHT = 18;
const SVG_NS = "http://www.w3.org/2000/svg";

/** Inner glass range [first, last] column for each row of the upper half, row 2 to row 8 (the neck). */
const UPPER_PROFILE: Record<number, [number, number]> = {
	2: [2, 11],
	3: [2, 11],
	4: [3, 10],
	5: [4, 9],
	6: [5, 8],
	7: [6, 7],
	8: [6, 7]
};
const SAND_ROWS_TOP = [2, 3, 4, 5, 6, 7];

const COLOR_OUTLINE = "#3b2a0e";
const COLOR_FRAME = "#f2ca54";
const COLOR_FRAME_SHADE = "#bd8e24";
const COLOR_GLASS = "rgba(190, 228, 255, 0.22)";
const COLOR_GLASS_WALL = "rgba(214, 240, 255, 0.85)";
const COLOR_SAND = "#ffd24d";
const COLOR_SAND_SHADE = "#e0a32c";

function profileOf(row: number): [number, number] {
	// the lower half is the upper half mirrored: row y <-> row 17 - y
	return row <= 8 ? UPPER_PROFILE[row]! : UPPER_PROFILE[GRID_HEIGHT - 1 - row]!;
}

function pixel(parent: Element, x: number, y: number, width: number, fill: string): SVGRectElement {
	const rect = document.createElementNS(SVG_NS, "rect");
	rect.setAttribute("x", String(x));
	rect.setAttribute("y", String(y));
	rect.setAttribute("width", String(width));
	rect.setAttribute("height", "1");
	rect.setAttribute("fill", fill);
	parent.appendChild(rect);
	return rect;
}

interface Hourglass {
	element: SVGSVGElement;
	/** Draws one animation frame. */
	setFrame(frame: number): void;
}

function buildHourglass(reducedMotion: boolean): Hourglass {
	const svg = document.createElementNS(SVG_NS, "svg");
	svg.setAttribute("viewBox", `0 0 ${GRID_WIDTH} ${GRID_HEIGHT}`);
	svg.setAttribute("shape-rendering", "crispEdges");
	svg.setAttribute("aria-hidden", "true");
	svg.classList.add("loading-screen-hourglass");

	const turning = document.createElementNS(SVG_NS, "g");
	svg.appendChild(turning);

	// glass
	for (let y = 2; y <= GRID_HEIGHT - 3; y++) {
		const [first, last] = profileOf(y);
		pixel(turning, first, y, last - first + 1, COLOR_GLASS);
		pixel(turning, first - 1, y, 1, COLOR_GLASS_WALL);
		pixel(turning, last + 1, y, 1, COLOR_GLASS_WALL);
	}

	// caps (symmetric: outline, frame, ... frame, outline)
	for (const [y, color] of [[0, COLOR_OUTLINE], [1, COLOR_FRAME], [GRID_HEIGHT - 2, COLOR_FRAME], [GRID_HEIGHT - 1, COLOR_OUTLINE]] as const) {
		pixel(turning, 1, y, 12, color);
	}
	pixel(turning, 2, 1, 10, COLOR_FRAME_SHADE);
	pixel(turning, 2, GRID_HEIGHT - 2, 10, COLOR_FRAME_SHADE);

	// sand: one rect per row, switched on and off to move the sand
	const topSand = new Map<number, SVGRectElement[]>();
	const bottomSand = new Map<number, SVGRectElement[]>();
	for (const row of SAND_ROWS_TOP) {
		const [first, last] = profileOf(row);
		const color = row === 7 ? COLOR_SAND_SHADE : COLOR_SAND;
		topSand.set(row, [pixel(turning, first, row, last - first + 1, color)]);
		const mirrored = GRID_HEIGHT - 1 - row;
		bottomSand.set(mirrored, [pixel(turning, first, mirrored, last - first + 1, row === 7 ? COLOR_SAND_SHADE : COLOR_SAND)]);
	}
	// falling grain in the neck, flickers between the two neck columns
	const streamA = [pixel(turning, 6, 8, 1, COLOR_SAND), pixel(turning, 6, 9, 1, COLOR_SAND)];
	const streamB = [pixel(turning, 7, 8, 1, COLOR_SAND), pixel(turning, 7, 9, 1, COLOR_SAND)];

	const show = (rects: SVGRectElement[], visible: boolean) => rects.forEach(rect => rect.setAttribute("visibility", visible ? "visible" : "hidden"));
	const sandRows = SAND_ROWS_TOP.length;
	const sandFrames = sandRows * FRAMES_PER_SAND_STEP;
	const cycleFrames = sandFrames + TURN_FRAMES;

	function setFrame(frame: number): void {
		const position = frame % cycleFrames;
		const draining = position < sandFrames;
		// number of rows of sand that already ran into the lower chamber
		const moved = draining ? Math.floor(position / FRAMES_PER_SAND_STEP) : sandRows;

		// the sand surface in the upper chamber sinks, so the rows far from the neck run out first
		SAND_ROWS_TOP.forEach((row, index) => {
			show(topSand.get(row)!, index >= moved);
		});
		// the lower sand piles up from the bottom of the glass
		SAND_ROWS_TOP.forEach((row, index) => {
			show(bottomSand.get(GRID_HEIGHT - 1 - row)!, index < moved);
		});

		show(streamA, draining && position % 2 === 0);
		show(streamB, draining && position % 2 === 1);

		let angle = 0;
		if (!draining && !reducedMotion) {
			angle = 180 * (position - sandFrames + 1) / TURN_FRAMES;
		}
		turning.setAttribute("transform", `rotate(${angle} ${GRID_WIDTH / 2} ${GRID_HEIGHT / 2})`);
	}

	setFrame(0);
	return {element: svg, setFrame};
}

/* ------------------------------------------------------------------ dialog */

const dialog = document.createElement("dialog");
dialog.id = "LoadingScreen";
dialog.classList.add("loading-screen");
dialog.setAttribute("aria-label", "Loading");
dialog.setAttribute("aria-live", "polite");

const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const hourglass = buildHourglass(reducedMotion);

const content = document.createElement("div");
content.classList.add("loading-screen-content");

const caption = document.createElement("p");
caption.classList.add("loading-screen-caption");

const backButton = document.createElement("button");
backButton.type = "button";
backButton.classList.add("loading-screen-back");
backButton.textContent = "Go Back";

content.append(hourglass.element, caption, backButton);
dialog.appendChild(content);
document.body.appendChild(dialog);
blockInteraction(dialog);

let active = false;
let gameReady = false;
let shownAt = 0;
let label = "";
let minDisplayMs = MIN_DISPLAY_MS;
let frame = 0;
let animationTimer: number | undefined;
let hideTimer: number | undefined;
let backHandler: () => void = () => {};

function renderCaption(): void {
	const dots = ".".repeat(1 + Math.floor(frame / 3) % 3);
	caption.textContent = `Loading ${label}${dots}`;
}

function tick(): void {
	frame++;
	hourglass.setFrame(frame);
	renderCaption();
}

function goBack(): void {
	if (!active || gameReady) return;
	backHandler();
}

backButton.addEventListener("click", goBack);
// Escape does the same as "Go Back" instead of closing the dialog behind our back
dialog.addEventListener("cancel", event => {
	event.preventDefault();
	goBack();
});

/**
 * Shows the loading screen.
 * @param mapName Name of what is loading (a map, or e.g. the map selector), shown in the caption
 * @param onBack Called when the player clicks "Go Back"; it has to cancel whatever is loading. The loading screen
 * does not hide itself, call {@link hideLoadingScreen} or {@link fadeOutLoadingScreen} from the handler.
 * @param options.minDisplayMs Minimum time the screen stays visible, defaults to {@link MIN_DISPLAY_MS}
 */
export function showLoadingScreen(mapName: string, onBack: () => void, options: { minDisplayMs?: number } = {}): void {
	window.clearTimeout(hideTimer);
	dialog.classList.remove("loading-screen-leaving");
	minDisplayMs = options.minDisplayMs ?? MIN_DISPLAY_MS;
	window.clearInterval(animationTimer);
	active = true;
	gameReady = false;
	shownAt = performance.now();
	label = mapName ? `${mapName}` : "map";
	backHandler = onBack;
	frame = 0;
	backButton.disabled = false;
	dialog.classList.remove("loading-screen-ready");
	hourglass.setFrame(0);
	renderCaption();

	if (!dialog.open) dialog.showModal();
	backButton.focus();
	animationTimer = window.setInterval(tick, FRAME_MS);
}

/** Hides the loading screen right away. */
export function hideLoadingScreen(): void {
	window.clearTimeout(hideTimer);
	dialog.classList.remove("loading-screen-leaving");
	window.clearInterval(animationTimer);
	active = false;
	gameReady = false;
	if (dialog.open) dialog.close();
}

/**
 * Fades the loading screen out instead of cutting it off, so whatever is behind it appears smoothly.
 * Use it when something else is shown right behind the loading screen (e.g. the map selector).
 */
export function fadeOutLoadingScreen(): void {
	if (!dialog.open) return;
	window.clearTimeout(hideTimer);
	window.clearInterval(animationTimer);
	active = false;
	gameReady = false;
	backButton.disabled = true;
	if (reducedMotion) {
		hideLoadingScreen();
		return;
	}
	dialog.classList.add("loading-screen-leaving");
	// the hourglass keeps turning while it fades
	animationTimer = window.setInterval(tick, FRAME_MS);
	hideTimer = window.setTimeout(hideLoadingScreen, FADE_OUT_MS);
}

/**
 * @returns a promise that resolves once the loading screen has been visible for its minimum time (immediately if it is not shown)
 */
export function whenMinimumTimePassed(): Promise<void> {
	if (!active) return Promise.resolve();
	return new Promise(resolve => window.setTimeout(resolve, Math.max(0, minDisplayMs - (performance.now() - shownAt))));
}

export function isLoadingScreenActive(): boolean {
	return active;
}

/** The game is loaded: hide the loading screen once it has been visible for at least {@link MIN_DISPLAY_MS}. */
function onGameReady(): void {
	if (!active) return;
	gameReady = true;
	backButton.disabled = true; // too late to go back, the game is about to start
	dialog.classList.add("loading-screen-ready");
	window.clearTimeout(hideTimer);
	hideTimer = window.setTimeout(hideLoadingScreen, Math.max(0, minDisplayMs - (performance.now() - shownAt)));
}

gameInitRegistry.register(onGameReady);
gameLoadFailRegistry.register(hideLoadingScreen);
gameQuitRegistry.register(hideLoadingScreen);
