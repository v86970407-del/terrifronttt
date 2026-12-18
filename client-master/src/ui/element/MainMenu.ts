import {getDefaultMapIds} from "../../map/MapRegistry";
import {getSetting, getSettingObject, registerSettingListener} from "../../util/settings/UserSettingManager";
import {GameModeIds} from "../../network/protocol/util/GameTypeIds";
import {registerClickListener} from "../UIEventResolver";
import {loadValidatedInput} from "../type/ValidatedInput";
import {showPanel} from "../type/UIPanel";
import {getUIElement, hideAllUIElements, loadStaticElement, showUIElement} from "../UIManager";
import {t} from "../../util/Lang";
import {buildButton, displayAlert} from "../type/TextNode";
import {buildContainer} from "../type/ContentField";
import {gameLoadFailRegistry, tryStartGame} from "../../game/GameLoader";
import {closeMultiplayerLobby, openMultiplayerLobby} from "./MultiplayerLobby";
import buttonSoundUrl from "../../../resources/assets/button-sound.ogg";
import backgroundMusicUrl from "../../../resources/assets/Wintry by Matthew C. Wright.mp3";
import {getCountryFlagURL, getFlagName, loadFlagCatalog} from "../../util/flags/CountryFlags";
import {filterFlags, pickRandomFlag, type FlagOption} from "../../util/flags/FlagCatalog";
import {getServerDisplayName, initServerBrowser} from "./ServerBrowser";
import {gameQuitRegistry, gameStartRegistry} from "../../game/Game";
import {gameStage, gameVersion} from "../../util/GameVersion";
import {clientHash} from "../../util/Constants";

//@module ui

loadStaticElement("MainMenu")

const buttonSound = new Audio(buttonSoundUrl);
buttonSound.preload = "auto";
const backgroundMusic = new Audio(backgroundMusicUrl);
backgroundMusic.loop = true;
backgroundMusic.preload = "auto";
let isMainMenuVisible = false;
let isLobbyActive = false;
let isGameActive = false;

/** Music plays in the main menu, and during a game only if the player turned that on. */
function shouldPlayMusic(): boolean {
	if (!getSetting("music-enabled")) return false;
	if (isGameActive) return getSetting("music-in-game");
	return isMainMenuVisible && !isLobbyActive;
}

registerSettingListener("music-volume", volume => backgroundMusic.volume = Math.max(0, Math.min(1, volume / 100)));
registerSettingListener("sfx-volume", volume => buttonSound.volume = Math.max(0, Math.min(1, volume / 100)));
// Setting listeners run before the new value is stored, so look at the setting one tick later
registerSettingListener("music-enabled", () => queueMicrotask(playBackgroundMusic));
registerSettingListener("music-in-game", () => queueMicrotask(playBackgroundMusic));
gameStartRegistry.register(() => {
	isGameActive = true;
	playBackgroundMusic();
});
gameQuitRegistry.register(() => {
	isGameActive = false;
	playBackgroundMusic();
});

function playBackgroundMusic(): void {
	if (!shouldPlayMusic()) {
		if (!backgroundMusic.paused) backgroundMusic.pause();
		return;
	}
	if (!backgroundMusic.paused) return;
	void backgroundMusic.play().catch(error => {
		if (isMainMenuVisible && !isLobbyActive) console.warn("Failed to play homepage background music.", error);
	});
}

getUIElement("MainMenu").showListeners.register(() => {
	isMainMenuVisible = true;
	playBackgroundMusic();
});
getUIElement("MainMenu").hideListeners.register(() => {
	isMainMenuVisible = false;
	playBackgroundMusic();
});

document.addEventListener("lobby-scene-change", () => {
	isLobbyActive = document.documentElement.classList.contains("lobby-active");
	playBackgroundMusic();
});

document.addEventListener("pointerdown", playBackgroundMusic, true);
document.addEventListener("keydown", event => {
	if (event instanceof KeyboardEvent) playBackgroundMusic();
}, true);

function playButtonSound(event: Event): void {
	if (!(event.target instanceof Element)) return;
	const button = event.target.closest("button");
	if (!button || (!button.closest("#MainMenuContainer") && !button.closest("#defaultPanel") && !button.closest("#GameSettings"))) return;
	buttonSound.currentTime = 0;
	void buttonSound.play().catch(error => console.warn("Failed to play homepage button sound.", error));
}

document.addEventListener("pointerdown", playButtonSound, true);
document.addEventListener("keydown", event => {
	if (event instanceof KeyboardEvent && (event.key === "Enter" || event.key === " ")) {
		playButtonSound(event);
	}
}, true);

/** Version label in the bottom left corner. The tooltip also names the exact build, which helps with bug reports. */
const homeMenuVersion = document.getElementById("homeMenuVersion");
if (homeMenuVersion) {
	homeMenuVersion.textContent = `v${gameVersion} ${gameStage}`;
	homeMenuVersion.title = `TerriFront ${gameVersion} (${gameStage.toLowerCase()})${clientHash ? ` - build ${clientHash}` : ""}`;
}

/**
 * "UI Large" / "UI Small" (Settings > Interface). Only the home page reacts: base.css scales #MainMenuContainer
 * when <html data-home-ui="large"> is set, the in-game UI never looks at this attribute.
 */
registerSettingListener("home-ui-size", size => {
	document.documentElement.dataset["homeUi"] = size === 1 ? "large" : "small";
});

const homeScreenLogo = document.getElementById("homeScreenLogo");
if (!(homeScreenLogo instanceof HTMLImageElement)) {
	console.error("Home screen logo element was not found.");
} else {
	const logLogoLoadError = () => console.error("Failed to load home screen logo.", {
		src: homeScreenLogo.src,
		currentSrc: homeScreenLogo.currentSrc,
		complete: homeScreenLogo.complete,
		naturalWidth: homeScreenLogo.naturalWidth,
		naturalHeight: homeScreenLogo.naturalHeight
	});
	homeScreenLogo.addEventListener("error", logLogoLoadError);
	if (homeScreenLogo.complete && homeScreenLogo.naturalWidth === 0) {
		logLogoLoadError();
	} else {
		homeScreenLogo.addEventListener("load", () => console.info("Home screen logo loaded.", {
			currentSrc: homeScreenLogo.currentSrc,
			naturalWidth: homeScreenLogo.naturalWidth,
			naturalHeight: homeScreenLogo.naturalHeight
		}), {once: true});
	}
}

/**
 * The multiplayer "Play!" button is intentionally not part of the menu while multiplayer is unfinished.
 * The lobby code stays in the project (see MultiplayerLobby.ts) and is only reachable by joining a server from the Servers tab.
 */
let playerNameValid = true;
const btnStartSingleplayer: HTMLButtonElement = (window.document.getElementById("btnStartSingleplayer") as HTMLButtonElement);
const btnThemeToggle: HTMLButtonElement = (window.document.getElementById("btnThemeToggle") as HTMLButtonElement);
const countryFlagButtonPreview = document.getElementById("countryFlagButtonPreview") as HTMLImageElement;
const countryFlagButtonText = document.querySelector<HTMLSpanElement>("#btnShowFlags span")!;
const homeMenuCenter: HTMLDivElement = document.getElementsByClassName("home-menu-center")[0] as HTMLDivElement;
const homeMenuMainView: HTMLDivElement = document.getElementById("homeMenuMainView") as HTMLDivElement;
const homeMenuThemeView: HTMLDivElement = document.getElementById("homeMenuThemeView") as HTMLDivElement;
const homeMenuFlagView: HTMLDivElement = document.getElementById("homeMenuFlagView") as HTMLDivElement;
const homeMenuServerView: HTMLDivElement = document.getElementById("homeMenuServerView") as HTMLDivElement;
const homeMenuServerCurrent: HTMLSpanElement = document.getElementById("homeMenuServerCurrent") as HTMLSpanElement;
const homeMenuFlagCatalog: HTMLDivElement = document.getElementById("homeMenuFlagCatalog") as HTMLDivElement;
const themePreviewImage: HTMLSpanElement = document.getElementById("themePreviewImage") as HTMLSpanElement;
const themePreviewName: HTMLSpanElement = document.getElementById("themePreviewName") as HTMLSpanElement;
const themePreviewSelected: HTMLSpanElement = document.getElementById("themePreviewSelected") as HTMLSpanElement;
const btnSelectTheme: HTMLButtonElement = document.getElementById("btnSelectTheme") as HTMLButtonElement;
const btnShowFlags: HTMLButtonElement = document.getElementById("btnShowFlags") as HTMLButtonElement;

const themeChoices = [
	{id: "pastel", name: "Pastel Theme", imageClass: "home-menu-theme-preview-pastel"},
	{id: "classic", name: "Classic Theme", imageClass: "home-menu-theme-preview-classic"},
	{id: "cartoon", name: "Cartoon Theme", imageClass: "home-menu-theme-preview-cartoon"}
] as const;
let displayedThemeIndex = Math.max(0, themeChoices.findIndex(theme => theme.id === getSetting("theme").id));

function updateThemePreview() {
	const theme = themeChoices[displayedThemeIndex];
	const isSelected = getSetting("theme").id === theme.id;
	themePreviewImage.className = `home-menu-theme-preview-image ${theme.imageClass}`;
	themePreviewImage.setAttribute("aria-label", theme.name);
	themePreviewName.textContent = theme.name;
	themePreviewSelected.hidden = !isSelected;
	btnSelectTheme.setAttribute("aria-pressed", String(isSelected));
}

function showThemePicker() {
	homeMenuMainView.hidden = true;
	homeMenuThemeView.hidden = false;
	homeMenuCenter.classList.add("home-menu-theme-picker-active");
	displayedThemeIndex = Math.max(0, themeChoices.findIndex(theme => theme.id === getSetting("theme").id));
	updateThemePreview();
}

function hideThemePicker() {
	homeMenuThemeView.hidden = true;
	homeMenuMainView.hidden = false;
	homeMenuCenter.classList.remove("home-menu-theme-picker-active");
}

let countryFlags: FlagOption[] = [];
let flagCatalogState: "loading" | "ready" | "failed" = "loading";

function updateCountryFlagButton(slug: string): void {
	const flagUrl = getCountryFlagURL(slug);
	countryFlagButtonPreview.hidden = !flagUrl;
	countryFlagButtonText.hidden = Boolean(flagUrl);
	if (flagUrl) {
		countryFlagButtonPreview.src = flagUrl;
		countryFlagButtonPreview.alt = `${getFlagName(slug) ?? "Selected"} flag`;
	} else {
		countryFlagButtonPreview.removeAttribute("src");
		countryFlagButtonPreview.alt = "";
	}
}

function selectCountryFlag(slug: string): void {
	getSettingObject("country-flag-none").set(!slug).save();
	getSettingObject("country-flag").set(slug).save();
	updateCountryFlagButton(slug);
	hideFlagPicker();
}

function flagActionButton(label: string, onClick: () => void): HTMLButtonElement {
	const button = document.createElement("button");
	button.type = "button";
	button.className = "home-menu-flag-action";
	button.textContent = label;
	button.addEventListener("click", onClick);
	return button;
}

function flagStatus(text: string): HTMLParagraphElement {
	const status = document.createElement("p");
	status.className = "home-menu-flag-status";
	status.textContent = text;
	return status;
}

function renderFlagCatalog(): void {
	homeMenuFlagCatalog.replaceChildren();
	if (flagCatalogState === "loading") {
		homeMenuFlagCatalog.appendChild(flagStatus("Loading flags..."));
		return;
	}
	if (flagCatalogState === "failed") {
		homeMenuFlagCatalog.append(
			flagStatus("Could not load flags. Check your connection and try again."),
			flagActionButton("Try again", () => {
				startFlagCatalogLoad();
				renderFlagCatalog();
			})
		);
		return;
	}

	const actions = document.createElement("div");
	actions.className = "home-menu-flag-actions";
	const noFlag = flagActionButton("No flag", () => selectCountryFlag(""));
	noFlag.setAttribute("aria-pressed", String(getSetting("country-flag-none")));
	actions.append(noFlag, flagActionButton("Random flag", () => selectCountryFlag(pickRandomFlag(countryFlags)?.slug ?? "")));
	homeMenuFlagCatalog.appendChild(actions);

	const search = document.createElement("input");
	search.type = "search";
	search.className = "home-menu-flag-search";
	search.placeholder = "Search flags";
	search.setAttribute("aria-label", "Search flags");
	search.autocomplete = "off";
	homeMenuFlagCatalog.appendChild(search);

	const selected = getSetting("country-flag");
	const cards = new Map<string, HTMLButtonElement>();
	for (const flag of countryFlags) {
		const card = document.createElement("button");
		card.type = "button";
		card.className = "home-menu-flag-card";
		card.setAttribute("aria-label", flag.name);
		card.setAttribute("aria-pressed", String(selected === flag.slug));

		const image = document.createElement("img");
		image.className = "home-menu-flag-image";
		image.src = getCountryFlagURL(flag.slug) ?? "";
		image.alt = "";
		image.loading = "lazy"; // there are over 200 flags, only the visible ones need to load
		image.decoding = "async";
		image.draggable = false;
		image.addEventListener("error", () => image.classList.add("home-menu-flag-image-missing"));

		const name = document.createElement("span");
		name.className = "home-menu-flag-name";
		name.textContent = flag.name;
		card.append(image, name);
		card.addEventListener("click", () => selectCountryFlag(flag.slug));
		homeMenuFlagCatalog.appendChild(card);
		cards.set(flag.slug, card);
	}

	const noResults = flagStatus("No matching flags.");
	noResults.hidden = true;
	homeMenuFlagCatalog.appendChild(noResults);

	let matches = countryFlags;
	search.addEventListener("input", () => {
		matches = filterFlags(countryFlags, search.value);
		const visible = new Set(matches.map(flag => flag.slug));
		for (const [slug, card] of cards) card.hidden = !visible.has(slug);
		noResults.hidden = matches.length > 0;
	});
	search.addEventListener("keydown", event => {
		if (event.key === "Enter" && matches[0] && search.value.trim()) selectCountryFlag(matches[0].slug);
	});

	cards.get(selected)?.scrollIntoView({block: "nearest"});
}

/** Shows which server is currently selected in the Servers tab. */
function updateCurrentServer(address: string = getSetting("game-server")): void {
	// setting listeners run before the value is stored, so they get the new value passed in
	if (address.trim() === "") {
		homeMenuServerCurrent.textContent = "";
		homeMenuServerCurrent.title = "";
		return;
	}
	const name = getServerDisplayName(address);
	homeMenuServerCurrent.textContent = `Server: ${name}`;
	homeMenuServerCurrent.title = name;
}

const serverBrowser = initServerBrowser({
	joinBlocker: () => !playerNameValid ? "Go back and enter a player name first (3-32 characters)." : null,
	join: () => {
		hideServerBrowser();
		openMultiplayerLobby();
	},
	requestClose: () => hideServerBrowser()
});

function showServerBrowser(): void {
	homeMenuMainView.hidden = true;
	homeMenuThemeView.hidden = true;
	homeMenuFlagView.hidden = true;
	homeMenuServerView.hidden = false;
	homeMenuCenter.classList.add("home-menu-server-picker-active");
	serverBrowser.open();
}

function hideServerBrowser(): void {
	serverBrowser.close();
	homeMenuServerView.hidden = true;
	homeMenuMainView.hidden = false;
	homeMenuCenter.classList.remove("home-menu-server-picker-active");
}

function showFlagPicker(): void {
	homeMenuMainView.hidden = true;
	homeMenuThemeView.hidden = true;
	homeMenuFlagView.hidden = false;
	homeMenuCenter.classList.add("home-menu-theme-picker-active", "home-menu-flag-picker-active");
	renderFlagCatalog();
}

function hideFlagPicker(): void {
	homeMenuFlagView.hidden = true;
	homeMenuMainView.hidden = false;
	homeMenuCenter.classList.remove("home-menu-flag-picker-active");
	if (homeMenuThemeView.hidden) {
		homeMenuCenter.classList.remove("home-menu-theme-picker-active");
	}
}

const playerNameValidationExp: RegExp = /^[a-zA-Z0-9\u00A0-\u00FF\u0100-\u024F\u1E00-\u1EFF\-_. ({)}<>]*$/;

/**
 * Loads the flag catalog. A player without a saved choice gets a random flag (unless they picked "No flag").
 */
function startFlagCatalogLoad(): void {
	flagCatalogState = "loading";
	loadFlagCatalog().then(flags => {
		countryFlags = flags;
		flagCatalogState = "ready";
		const saved = getSetting("country-flag");
		if (!getSetting("country-flag-none") && !flags.some(flag => flag.slug === saved)) {
			const random = pickRandomFlag(flags);
			if (random) getSettingObject("country-flag").set(random.slug).save();
		}
		updateCountryFlagButton(getSetting("country-flag-none") ? "" : getSetting("country-flag"));
	}).catch((error: unknown) => {
		flagCatalogState = "failed";
		console.error("Failed to load the country flag list.", error);
	}).finally(() => {
		if (!homeMenuFlagView.hidden) renderFlagCatalog();
	});
}

startFlagCatalogLoad();
updateCountryFlagButton(getSetting("country-flag-none") ? "" : getSetting("country-flag"));

registerClickListener("btnOpenSettings", () => showUIElement("GameSettings"));
registerClickListener("btnShowThemes", showThemePicker);
registerClickListener("btnBackFromThemes", hideThemePicker);
registerClickListener(btnShowFlags, showFlagPicker);
registerClickListener("btnShowServers", showServerBrowser);
registerClickListener("btnBackFromServers", hideServerBrowser);
registerSettingListener("game-server", updateCurrentServer);
updateCurrentServer();
registerClickListener("btnBackFromFlags", hideFlagPicker);
registerClickListener("btnPreviousTheme", () => {
	displayedThemeIndex = (displayedThemeIndex - 1 + themeChoices.length) % themeChoices.length;
	updateThemePreview();
});
registerClickListener("btnNextTheme", () => {
	displayedThemeIndex = (displayedThemeIndex + 1) % themeChoices.length;
	updateThemePreview();
});
registerClickListener(btnSelectTheme, () => {
	getSettingObject("theme").select(themeChoices[displayedThemeIndex].id).save();
	updateThemePreview();
});

registerSettingListener("theme", updateThemePreview);

btnThemeToggle.addEventListener("click", () => {
	getSettingObject("dark-mode").set(!getSetting("dark-mode")).save();
});

registerSettingListener("dark-mode", isDark => {
	if (isDark) {
		document.documentElement.dataset["menuTheme"] = "dark";
	} else {
		delete document.documentElement.dataset["menuTheme"];
	}
	btnThemeToggle.setAttribute("aria-label", `Switch to ${isDark ? "light" : "dark"} theme`);
	window.dispatchEvent(new Event("menu-theme-change"));
});

registerClickListener("btnStartSingleplayer", () => {
	showPanel(t("menu.map.select"), buildContainer("grid", "grid-3col", "map-select-grid").setContent(...getDefaultMapIds().sort((a, b) => a[1].name.localeCompare(b[1].name)).map(map =>
		buildButton(map[1].name).onClick(() => tryStartGame(map[0], GameModeIds.FFA, 23452345, [{name: getSetting("player-name"), countryFlag: getSetting("country-flag")}], 0, true)))
	));
});

gameLoadFailRegistry.register(() => {
	closeMultiplayerLobby();
	hideAllUIElements();
	showUIElement("MainMenu");
	displayAlert("danger", t("game.load.fail"), "slow")
});

loadValidatedInput("playerNameInput", "playerNameInputValidation")
	.onInput((_value, valid) => {
		playerNameValid = valid;
		btnStartSingleplayer.disabled = !valid;
	})
	.mutate(value => value.trim())
	.addRule("Name contains invalid characters.", value => playerNameValidationExp.test(value))
	.addRule("Name is too short (must be at least 3 characters).", value => value.length >= 3)
	.addRule("Name is too long (32 characters maximum).", value => value.length <= 32)
	.linkSetting(getSettingObject("player-name"), false);