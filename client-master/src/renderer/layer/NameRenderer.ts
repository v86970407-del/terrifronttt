import type {GameGLContext} from "../GameGLContext";
import type {GameFont, GameTextEntry} from "../GameFont";
import {playerNameRenderingManager} from "../manager/PlayerNameRenderingManager";
import {playerManager} from "../../game/player/PlayerManager";
import {gameRenderer, rendererContextGameplay, renderingContextInit} from "../GameRenderer";
import {BaseRendererLayer} from "./BaseRendererLayer";
import {mapFontData} from "../shader/ShaderManager";
import {mapNavigationHandler} from "../../game/action/MapNavigationHandler";
import {formatTroops} from "../../util/StringFormatter";
import {getUsableFlagURL} from "../../util/flags/CountryFlags";
import {FlagOverlay, type FlagPlacement} from "./FlagOverlay";
import {getSetting} from "../../util/settings/UserSettingManager";
import {gameQuitRegistry} from "../../game/Game";

//@module renderer

class NameRenderer extends BaseRendererLayer {
	private font: GameFont;
	private readonly flags = new FlagOverlay();

	clearCountryFlags(): void {
		this.flags.clear();
	}

	setup(context: GameGLContext) {
		mapFontData(context).then(font => this.font = font).catch(() => {});
	}

	render(context: GameGLContext): void {
		if (!this.font) return;
		if (!getSetting("show-names")) {
			this.flags.update([]);
			return;
		}
		const showTroops = getSetting("show-troops");
		const xMin = mapNavigationHandler.getMapX(0);
		const xMax = mapNavigationHandler.getMapX(context.raw.canvas.width);
		const yMin = mapNavigationHandler.getMapY(0);
		const yMax = mapNavigationHandler.getMapY(context.raw.canvas.height);
		const toDraw: GameTextEntry[] = [];
		const flagPlacements: FlagPlacement[] = [];
		const showFlags = !getSetting("disable-flags");
		const flagScale = getSetting("flag-size") / 100;
		const zoom = mapNavigationHandler.zoom;
		for (let i = 0; i < playerNameRenderingManager.playerData.length; i++) {
			const player = playerManager.getPlayer(i);
			if (player && player.isAlive()) {
				const data = playerNameRenderingManager.playerData[i];
				if (data.size * mapNavigationHandler.zoom < 1 || data.nameX + data.size + 1 < xMin || data.nameX + 1 > xMax || data.nameY + data.size + 1 < yMin || data.nameY + 1 > yMax) {
					continue;
				}
				const nameEntry: GameTextEntry = {
					string: player.name,
					x: data.nameX,
					y: data.nameY - data.size * 0.18,
					size: data.size,
					baselineBottom: true,
					maxHeight: data.size * 0.28
				};
				const hasCountryFlag = showFlags && Boolean(getUsableFlagURL(player.countryFlag));
				toDraw.push(nameEntry);
				if (showTroops) toDraw.push({
					string: formatTroops(player.getTroops()),
					x: data.nameX,
					y: data.nameY + data.size * (hasCountryFlag ? 0.68 : 0.4),
					size: data.size,
					maxHeight: data.size * 0.28
				});
				if (hasCountryFlag) {
					flagPlacements.push({
						id: player.id,
						slug: player.countryFlag,
						x: mapNavigationHandler.x + (data.nameX + data.size / 2) * zoom,
						y: mapNavigationHandler.y + (data.nameY + data.size / 2) * zoom,
						height: this.font.getTextLayout(nameEntry).height * zoom * 0.8 * flagScale
					});
				}
			}
		}
		this.font.drawText(toDraw);
		this.flags.update(flagPlacements);
	}
}

export const nameRenderer = new NameRenderer();

renderingContextInit.register(id => id === rendererContextGameplay && gameRenderer.registerLayer(nameRenderer, 15));
gameQuitRegistry.register(() => {
	nameRenderer.clearCountryFlags();
});