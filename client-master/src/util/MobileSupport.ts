import {gameInitRegistry, gameQuitRegistry} from "../game/Game";

//@module ui

/**
 * Support for phones and tablets.
 *
 * - Sets `data-mobile-ui` on the root element on touch devices and small screens, the stylesheet uses it for the compact
 *   HUD and bigger touch targets.
 * - Sets `data-touch` on touch devices (coarse primary pointer).
 * - Keeps the screen awake while a game is running.
 * - Stops the browser from showing its own context menu / page zoom gestures on top of the game.
 * - Fullscreen helpers (not available on iPhone Safari, where the page has to be added to the home screen instead).
 */

/** Touch screens and small windows get the compact UI. */
const compactQuery = window.matchMedia("(pointer: coarse), (max-width: 640px), (max-height: 520px)");
const touchQuery = window.matchMedia("(pointer: coarse)");

function applyMediaState(): void {
	const root = document.documentElement;
	if (compactQuery.matches) root.dataset["mobileUi"] = "true";
	else delete root.dataset["mobileUi"];
	if (touchQuery.matches) root.dataset["touch"] = "true";
	else delete root.dataset["touch"];
}

applyMediaState();
compactQuery.addEventListener("change", applyMediaState);
touchQuery.addEventListener("change", applyMediaState);

/** @returns whether the compact mobile UI is active (touch device or small window) */
export function isMobileUi(): boolean {
	return compactQuery.matches;
}

/** @returns whether the primary input is a touch screen */
export function isTouchDevice(): boolean {
	return touchQuery.matches;
}

/* ------------------------------------------------------------------ browser gestures */

function isTextField(target: EventTarget | null): boolean {
	return target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement);
}

// long press on the map must not open a context menu
document.addEventListener("contextmenu", event => {
	if (!isTextField(event.target)) event.preventDefault();
});
// Safari's own pinch zoom of the whole page
for (const type of ["gesturestart", "gesturechange", "gestureend"]) {
	document.addEventListener(type, event => event.preventDefault());
}

/* ------------------------------------------------------------------ screen wake lock */

let wakeLock: WakeLockSentinel | null = null;
let gameRunning = false;

async function requestWakeLock(): Promise<void> {
	if (!gameRunning || wakeLock || !("wakeLock" in navigator) || document.visibilityState !== "visible") return;
	try {
		wakeLock = await navigator.wakeLock.request("screen");
		wakeLock.addEventListener("release", () => wakeLock = null);
	} catch {
		// denied (battery saver, no permission): the screen may dim, nothing else breaks
	}
}

function releaseWakeLock(): void {
	void wakeLock?.release();
	wakeLock = null;
}

gameInitRegistry.register(() => {
	gameRunning = true;
	if (isTouchDevice()) void requestWakeLock();
});
gameQuitRegistry.register(() => {
	gameRunning = false;
	releaseWakeLock();
});
// the lock is dropped when the tab is hidden
document.addEventListener("visibilitychange", () => {
	if (isTouchDevice()) void requestWakeLock();
});

/* ------------------------------------------------------------------ fullscreen */

type FullscreenDocument = Document & { webkitFullscreenElement?: Element | null, webkitExitFullscreen?: () => Promise<void> };
type FullscreenElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };

/** @returns whether the browser lets the page go fullscreen */
export function isFullscreenSupported(): boolean {
	const element = document.documentElement as FullscreenElement;
	return !!(element.requestFullscreen || element.webkitRequestFullscreen);
}

export function isFullscreen(): boolean {
	const doc = document as FullscreenDocument;
	return !!(document.fullscreenElement || doc.webkitFullscreenElement);
}

/** Enters or leaves fullscreen. Has to be called from a click / tap. */
export async function toggleFullscreen(): Promise<void> {
	const doc = document as FullscreenDocument;
	const element = document.documentElement as FullscreenElement;
	try {
		if (isFullscreen()) {
			await (document.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
		} else {
			await (element.requestFullscreen?.({navigationUI: "hide"}) ?? element.webkitRequestFullscreen?.());
			// fullscreen on a phone is for playing, so lock to landscape where the browser allows it
			const orientation = screen.orientation as ScreenOrientation & { lock?: (orientation: string) => Promise<void> };
			void orientation.lock?.("landscape").catch(() => {});
		}
	} catch {
		// the browser refused (e.g. not triggered by a tap): stay as we are
	}
}
