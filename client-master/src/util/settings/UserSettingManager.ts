import type {Setting, SettingCategory} from "./Setting";
import type {DebugRendererLayer} from "../../renderer/layer/debug/DebugRenderer";
import type {GameTheme} from "../../renderer/GameTheme";
import {SettingRegistry} from "./SettingRegistry";
import {MultiSelectSetting} from "./MultiSelectSetting";
import {SingleSelectSetting} from "./SingleSelectSetting";
import {StringSetting} from "./StringSetting";
import {gameServerAddress} from "../Constants";

export const categoryGeneral = {name: "General"} as SettingCategory;
export const interfaceGeneral = {name: "Game Interface"} as SettingCategory;
export const categoryAdvanced = {name: "Advanced"} as SettingCategory;

/**
 * Setting registry, all register calls need to be chained together
 */
const registry = SettingRegistry.init("wf")
	.register("theme", new SingleSelectSetting<GameTheme>("pastel", categoryGeneral))
	.registerBoolean("dark-mode", false, categoryGeneral)
	.registerString("player-name", "Unknown Player", null)
	.registerString("country-flag", "", null)
	.registerBoolean("country-flag-none", false, null)
	// The game timer is off by default, players can turn it on in Settings > Interface
	.registerBoolean("hud-clock", false, interfaceGeneral)
	.registerBoolean("disable-custom-cursor", false, interfaceGeneral)
	.registerBoolean("disable-flags", false, interfaceGeneral)
	.registerBoolean("game-feed", true, interfaceGeneral)
	// Settings below are shown by the in-game settings panel (GameSettings.ts), not by the legacy category panel
	.registerInteger("fps-limit", 0, null)
	.registerBoolean("show-names", true, null)
	.registerBoolean("show-troops", true, null)
	.registerBoolean("show-boats", true, null)
	.registerInteger("flag-size", 100, null)
	.registerInteger("territory-opacity", 100, null)
	.registerBoolean("music-enabled", true, null)
	.registerInteger("music-volume", 100, null)
	.registerBoolean("music-in-game", false, null)
	.registerInteger("sfx-volume", 100, null)
	.registerInteger("zoom-speed", 100, null)
	.registerBoolean("invert-zoom", false, null)
	.registerBoolean("show-leaderboard", true, null)
	.registerBoolean("show-fps", false, null)
	.registerInteger("feed-duration", 10, null)
	// Size of the home page UI: 0 = "UI Small" (default), 1 = "UI Large". The in-game UI is not affected.
	.registerInteger("home-ui-size", 0, null)
	.register("game-server", StringSetting.asAddress(gameServerAddress, categoryAdvanced))
	.register("debug-renderer", MultiSelectSetting.init<DebugRendererLayer>(categoryAdvanced));

/**
 * Get a setting value
 * @param key identifier of the setting
 * @throws IllegalStateException if the setting has not been initialized
 */
export function getSetting<K extends SettingKey>(key: K): SettingType<K> {
	return registry.get(key).get() as SettingType<K>;
}

/**
 * Get a setting object
 * @param key identifier of the setting
 */
export function getSettingObject<K extends SettingKey>(key: K): typeof registry["registry"][K] {
	return registry.get(key);
}

/**
 * Update and save a setting value
 * @param key identifier of the setting
 * @param value new value
 */
export function updateSetting<K extends SettingKey>(key: K, value: SettingType<K>) {
	registry.get(key).set(value as never).save();
}

/**
 * Register a setting listener that will be called before the value is updated or initialized
 * @param key identifier of the setting
 * @param listener listener to register, argument is the new value of the setting
 */
export function registerSettingListener<K extends SettingKey>(key: K, listener: (value: SettingType<K>, obj: typeof registry["registry"][K]) => void) {
	registry.get(key).registerListener(listener as never);
}

export type SettingKey = keyof typeof registry["registry"];
export type SettingType<K extends SettingKey> = typeof registry["registry"][K] extends Setting<infer T> ? T : never;