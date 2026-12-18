import {isFullscreen, isFullscreenSupported, toggleFullscreen} from "../../util/MobileSupport";
import {getSetting, getSettingObject, registerSettingListener, updateSetting, type SettingKey, type SettingType} from "../../util/settings/UserSettingManager";
import {UIPanel} from "../type/UIPanel";
import {blockInteraction} from "../UIEventResolver";
import {hideUIElement, registerUIElement, showUIElement} from "../UIManager";
import {isPlaying} from "../../game/GameData";

//@module ui

/**
 * The settings window, opened with the gear in the bottom right of the HUD (and from the main menu).
 * Styled like a pixel-art window: title on the frame, "Leave game" on top, tabs, then one row per option.
 * Every option here is stored in the normal settings registry, so it is saved and applied immediately.
 */

type KeyOfType<T> = { [K in SettingKey]: SettingType<K> extends T ? K : never }[SettingKey];
type BoolKey = KeyOfType<boolean>;
type NumKey = KeyOfType<number>;

interface CycleOption {
	value: number;
	label: string;
	/** Shown in grey instead of blue, for "off"-like values */
	off?: boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
	const element = document.createElement(tag);
	if (className) element.className = className;
	if (text !== undefined) element.textContent = text;
	return element;
}

function listen(key: SettingKey, callback: (value: unknown) => void): void {
	(registerSettingListener as (key: SettingKey, listener: (value: unknown) => void) => void)(key, callback);
}

function write(key: SettingKey, value: unknown): void {
	(updateSetting as (key: SettingKey, value: unknown) => void)(key, value);
}

/* ------------------------------------------------------------------ window shell */

const dialog = el("dialog", "gs-dialog");
dialog.id = "GameSettings";
const frame = el("div", "gs-frame");
const title = el("h2", "gs-title", "Settings");
const closeButton = el("button", "gs-close", "X");
closeButton.type = "button";
closeButton.setAttribute("aria-label", "Close settings");

const actions = el("div", "gs-actions");
const leaveButton = el("button", "gs-btn gs-btn-red", "Leave game");
const helpButton = el("button", "gs-btn gs-btn-grey", "How do I play?");
const discordButton = el("a", "gs-btn gs-btn-blue gs-link", "Join our Discord");
discordButton.href = "https://discord.gg/upAywr74ff";
discordButton.target = "_blank";
discordButton.rel = "noopener noreferrer";
for (const button of [leaveButton, helpButton]) button.type = "button";
actions.append(leaveButton, helpButton, discordButton);

const tabs = el("div", "gs-tabs");
tabs.setAttribute("role", "tablist");
const pages = el("div", "gs-pages");
const help = el("div", "gs-help");
help.hidden = true;

frame.append(title, closeButton, actions, el("hr", "gs-rule"), tabs, el("hr", "gs-rule"), pages, help);
dialog.appendChild(frame);
document.body.appendChild(dialog);

const panel = new UIPanel(dialog, frame, title);
registerUIElement("GameSettings", panel);
panel.setCloseHandler(() => hideUIElement("GameSettings"));
dialog.addEventListener("cancel", event => {
	event.preventDefault();
	panel.getCloseHandler()();
});
// A tap on the dimmed background closes the window. The press has to start there too: on touch screens the browser sends
// a click after the finger lifts, and that one would land on the window that the tap itself just opened (and close it).
let pressStartedOnBackground = false;
dialog.addEventListener("pointerdown", event => pressStartedOnBackground = event.target === dialog);
dialog.addEventListener("click", event => {
	const onBackground = event.target === dialog && pressStartedOnBackground;
	pressStartedOnBackground = false;
	if (onBackground) panel.getCloseHandler()();
});
closeButton.addEventListener("click", () => panel.getCloseHandler()());
blockInteraction(dialog);

/** Leaving ends the game, so ask once by turning the button into a confirmation for a few seconds. */
let leaveTimer: number | undefined;
function resetLeave(): void {
	window.clearTimeout(leaveTimer);
	leaveButton.textContent = "Leave game";
	leaveButton.classList.remove("gs-armed");
}
leaveButton.addEventListener("click", () => {
	if (leaveButton.classList.contains("gs-armed")) {
		window.location.reload();
		return;
	}
	leaveButton.textContent = "Click again to leave";
	leaveButton.classList.add("gs-armed");
	leaveTimer = window.setTimeout(resetLeave, 3000);
});

panel.showListeners.register(() => {
	leaveButton.hidden = !isPlaying; // nothing to leave from the main menu
	resetLeave();
	showMain();
});

/* ----------------------------------------------------------------------- rows */

interface Page {
	id: string;
	label: string;
	element: HTMLElement;
	/** Settings on this page, restored by "Reset page" */
	keys: SettingKey[];
}

const allPages: Page[] = [];

function addPage(id: string, label: string): Page {
	const page: Page = {id, label, element: el("div", "gs-page"), keys: []};
	page.element.id = `gs-page-${id}`;
	page.element.setAttribute("role", "tabpanel");
	page.element.hidden = true;
	pages.appendChild(page.element);
	allPages.push(page);

	const tab = el("button", "gs-tab", label);
	tab.type = "button";
	tab.setAttribute("role", "tab");
	tab.dataset["page"] = id;
	tab.addEventListener("click", () => selectPage(id));
	tabs.appendChild(tab);
	return page;
}

function selectPage(id: string): void {
	for (const page of allPages) page.element.hidden = page.id !== id;
	for (const tab of Array.from(tabs.children) as HTMLElement[]) tab.setAttribute("aria-selected", String(tab.dataset["page"] === id));
}

const section = (page: Page, label: string) => page.element.appendChild(el("div", "gs-section", label));
const note = (page: Page, text: string) => page.element.appendChild(el("p", "gs-note", text));

function row(page: Page, label: string): HTMLElement {
	const line = el("div", "gs-row");
	line.appendChild(el("span", "gs-label", label));
	page.element.appendChild(line);
	return line;
}

/** On/off checkbox. `inverted` is for settings that are phrased as "disable ...". */
function toggle(page: Page, key: BoolKey, label: string, inverted = false): void {
	page.keys.push(key);
	const box = el("button", "gs-check");
	box.type = "button";
	box.setAttribute("role", "switch");
	box.setAttribute("aria-label", label);
	let value = getSetting(key);
	box.addEventListener("click", () => write(key, !value)); // flips the stored value, `inverted` only changes what is shown
	listen(key, next => {
		value = next as boolean;
		box.setAttribute("aria-checked", String(inverted ? !value : value));
	});
	row(page, label).appendChild(box);
}

/** A button that steps through a fixed list of values when clicked. */
function cycle(page: Page, key: NumKey, label: string, options: CycleOption[]): void {
	page.keys.push(key);
	const button = el("button", "gs-cycle");
	button.type = "button";
	let index = 0;
	listen(key, next => {
		const found = options.findIndex(option => option.value === next);
		index = found >= 0 ? found : 0;
		button.textContent = options[index].label;
		button.dataset["on"] = String(!options[index].off);
	});
	button.addEventListener("click", () => write(key, options[(index + 1) % options.length].value));
	row(page, label).appendChild(button);
}

function slider(page: Page, key: NumKey, label: string): void {
	page.keys.push(key);
	const line = row(page, label);
	const input = el("input", "gs-slider");
	input.type = "range";
	input.min = "0";
	input.max = "100";
	input.step = "5";
	input.setAttribute("aria-label", label);
	const value = el("span", "gs-value");
	input.addEventListener("input", () => write(key, parseInt(input.value)));
	listen(key, next => {
		input.value = String(next);
		input.style.setProperty("--fill", `${String(next)}%`);
		value.textContent = `${String(next)}%`;
	});
	line.append(input, value);
}

function actionButton(page: Page, label: string, onClick: () => void): void {
	const button = el("button", "gs-btn gs-btn-grey gs-wide", label);
	button.type = "button";
	button.addEventListener("click", onClick);
	page.element.appendChild(button);
}

function resetButton(page: Page): void {
	actionButton(page, "Reset this page", () => {
		for (const key of page.keys) write(key, getSettingObject(key).getDefaultValue());
	});
}

/* --------------------------------------------------------------------- Graphics */

const graphics = addPage("graphics", "Graphics");

/** Quick presets for the options that decide how heavy the game is to run. */
const PRESETS = [
	{label: "Low", fps: 30, flagsOff: true},
	{label: "Balanced", fps: 60, flagsOff: false},
	{label: "High", fps: 0, flagsOff: false}
];
const presetTitle = el("div", "gs-section", "Quality · Custom");
const presetRow = el("div", "gs-presets");
graphics.element.append(presetTitle, presetRow);
const presetButtons = PRESETS.map(preset => {
	const button = el("button", "gs-preset", preset.label);
	button.type = "button";
	button.addEventListener("click", () => {
		write("fps-limit", preset.fps);
		write("disable-flags", preset.flagsOff);
	});
	presetRow.appendChild(button);
	return button;
});
function refreshPresets(fps: number, flagsOff: boolean): void {
	const active = PRESETS.findIndex(preset => preset.fps === fps && preset.flagsOff === flagsOff);
	presetTitle.textContent = `Quality · ${active >= 0 ? PRESETS[active].label : "Custom"}`;
	presetButtons.forEach((button, index) => button.setAttribute("aria-pressed", String(index === active)));
}
let presetFps = getSetting("fps-limit");
let presetFlagsOff = getSetting("disable-flags");
listen("fps-limit", value => refreshPresets(presetFps = value as number, presetFlagsOff));
listen("disable-flags", value => refreshPresets(presetFps, presetFlagsOff = value as boolean));

section(graphics, "Performance");
cycle(graphics, "fps-limit", "Frame rate", [{value: 0, label: "Display"}, {value: 60, label: "60 FPS"}, {value: 30, label: "30 FPS"}]);
toggle(graphics, "show-fps", "Show FPS counter");
section(graphics, "Map");
cycle(graphics, "territory-opacity", "Territory fill", [{value: 100, label: "100%"}, {value: 75, label: "75%"}, {value: 50, label: "50%"}]);
toggle(graphics, "show-names", "Player names");
toggle(graphics, "show-troops", "Troop counts");
toggle(graphics, "show-boats", "Boats");
toggle(graphics, "disable-flags", "Country flags", true);
cycle(graphics, "flag-size", "Flag size", [{value: 100, label: "100%"}, {value: 125, label: "125%"}, {value: 75, label: "75%"}]);
section(graphics, "Look");

// Theme: steps through every registered theme
{
	const themeSetting = getSettingObject("theme");
	const themeKeys: string[] = [];
	const themeLabels = new Map<string, string>();
	themeSetting.registerOptionListener((key, option) => {
		themeKeys.push(key);
		themeLabels.set(key, option.label);
	});
	const button = el("button", "gs-cycle");
	button.type = "button";
	button.dataset["on"] = "true";
	listen("theme", (_value) => button.textContent = themeLabels.get(themeSetting.getSelectedOption()) ?? themeSetting.getSelectedOption());
	button.addEventListener("click", () => {
		const next = themeKeys[(themeKeys.indexOf(themeSetting.getSelectedOption()) + 1) % themeKeys.length];
		if (next) themeSetting.select(next).save();
	});
	row(graphics, "Theme").appendChild(button);
}
toggle(graphics, "dark-mode", "Dark mode");
toggle(graphics, "disable-custom-cursor", "Custom cursor", true);
resetButton(graphics);

/* ------------------------------------------------------------------------ Audio */

const audio = addPage("audio", "Audio");
section(audio, "Background music");
toggle(audio, "music-enabled", "Music enabled");
slider(audio, "music-volume", "Music volume");
toggle(audio, "music-in-game", "Play music during games");
section(audio, "Effects");
slider(audio, "sfx-volume", "Effects volume");
resetButton(audio);

/* -------------------------------------------------------------------- Interface */

const ui = addPage("interface", "Interface");
if (isFullscreenSupported()) {
	// phones: more room for the map without the browser bars
	section(ui, "Screen");
	const fullscreenButton = el("button", "gs-btn gs-btn-grey gs-wide", "Fullscreen");
	fullscreenButton.type = "button";
	const refreshFullscreenLabel = () => fullscreenButton.textContent = isFullscreen() ? "Exit fullscreen" : "Fullscreen";
	fullscreenButton.addEventListener("click", () => void toggleFullscreen().then(refreshFullscreenLabel));
	document.addEventListener("fullscreenchange", refreshFullscreenLabel);
	ui.element.appendChild(fullscreenButton);
}
section(ui, "Home screen");
cycle(ui, "home-ui-size", "Home page size", [{value: 0, label: "UI Small"}, {value: 1, label: "UI Large"}]);
note(ui, "UI Large makes the home page bigger. The in-game interface is not affected.");
section(ui, "Heads-up display");
toggle(ui, "hud-clock", "Game timer");
toggle(ui, "show-leaderboard", "Leaderboard");
section(ui, "Game feed");
toggle(ui, "game-feed", "Show game feed");
cycle(ui, "feed-duration", "Message time", [{value: 5, label: "5 s"}, {value: 10, label: "10 s"}, {value: 20, label: "20 s"}]);
note(ui, "The feed lists attacks on you and your conquests.");
resetButton(ui);
actionButton(ui, "Advanced options...", () => showUIElement("SettingsPanel"));

/* --------------------------------------------------------------------- Controls */

const controls = addPage("controls", "Controls");
section(controls, "Map");
cycle(controls, "zoom-speed", "Zoom speed", [{value: 50, label: "50%"}, {value: 100, label: "100%"}, {value: 150, label: "150%"}, {value: 200, label: "200%"}]);
toggle(controls, "invert-zoom", "Invert scroll zoom");
section(controls, "How to move");
note(controls, "Scroll or pinch to zoom. Drag to move the map. Click or tap land to attack or expand, and use the attack bar at the bottom to choose how many troops to send.");
resetButton(controls);

/* ---------------------------------------------------------------------- Credits */

const credits = addPage("credits", "Credits");
section(credits, "TerriFront");
note(credits, "A real-time strategy game for your browser. This is an early beta, thanks for testing!");
section(credits, "Music");
note(credits, "\"Wintry\" by Matthew C. Wright");
section(credits, "Open source");
note(credits, "Based on the open-source WarFront client (MIT License). Country flags by PixelFlags.");

/* ------------------------------------------------------------------ How to play */

const helpTitle = el("div", "gs-section", "How do I play?");
const helpBack = el("button", "gs-btn gs-btn-grey gs-wide", "Back");
helpBack.type = "button";
help.append(helpTitle);
for (const [heading, body] of [
	["1. Pick a spawn", "While the spawn timer runs, click an unclaimed spot on the map to choose where you start."],
	["2. Expand", "Click unclaimed land next to your territory to claim it. More land means more troops over time."],
	["3. Attack", "Click a neighbouring player's land to attack. The attack bar at the bottom sets how many of your troops you send."],
	["4. Go by sea", "Click land you cannot reach on foot and a boat sets sail from your coast."],
	["5. Conquer", "Take all of a player's land to eliminate them. The feed in the bottom left warns you when someone attacks you."]
]) {
	help.append(el("div", "gs-help-heading", heading), el("p", "gs-note", body));
}
help.append(helpBack);

function showHelp(): void {
	pages.hidden = true;
	tabs.hidden = true;
	actions.hidden = true;
	help.hidden = false;
}

function showMain(): void {
	pages.hidden = false;
	tabs.hidden = false;
	actions.hidden = false;
	help.hidden = true;
}

helpButton.addEventListener("click", showHelp);
helpBack.addEventListener("click", showMain);

selectPage("graphics");
