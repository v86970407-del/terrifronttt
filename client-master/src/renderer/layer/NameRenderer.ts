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
import {NAME_TAG_HEIGHT_EM, NAME_TAG_MIN_FONT_SIZE, NameTagOverlay, nameTagWidthEm, type CrownPlacement, type NameTagPlacement} from "./NameTagOverlay";
import {getSetting} from "../../util/settings/UserSettingManager";
import {gameQuitRegistry} from "../../game/Game";

//@module renderer

class NameRenderer extends BaseRendererLayer {
	private font: GameFont;
	private readonly flags = new FlagOverlay();
	private readonly nameTags = new NameTagOverlay();

	clearCountryFlags(): void {
		this.flags.clear();
		this.nameTags.clear();
	}

	setup(context: GameGLContext) {
		mapFontData(context).then(font => this.font = font).catch(() => {});
	}

	render(context: GameGLContext): void {
		if (!this.font) return;
		if (!getSetting("show-names")) {
			this.flags.update([]);
			this.nameTags.update([], null);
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
		const nameTagPlacements: NameTagPlacement[] = [];
		let crownPlacement: CrownPlacement | null = null;
		const leaderId = this.findLeaderId();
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
				const layout = this.font.getTextLayout(nameEntry);
				const isLeader = player.id === leaderId;

				// Human players get a name tag (flag + name in a badge), bots keep the plain map text
				let tagFontSize = 0;
				if (!playerManager.isBot(player.id)) {
					const widthEm = nameTagWidthEm(player.name, hasCountryFlag);
					tagFontSize = Math.min(data.size * 0.46 * zoom / NAME_TAG_HEIGHT_EM, data.size * 1.7 * zoom / widthEm);
				}
				if (tagFontSize >= NAME_TAG_MIN_FONT_SIZE) {
					const centerX = mapNavigationHandler.x + (data.nameX + data.size / 2) * zoom;
					const centerY = mapNavigationHandler.y + (data.nameY + data.size * 0.3) * zoom;
					nameTagPlacements.push({
						id: player.id,
						name: player.name,
						flagSlug: hasCountryFlag ? player.countryFlag : undefined,
						x: centerX,
						y: centerY,
						fontSize: tagFontSize
					});
					if (isLeader) crownPlacement = {x: centerX, y: centerY - NAME_TAG_HEIGHT_EM * tagFontSize / 2 - tagFontSize * 0.1, fontSize: tagFontSize};
					if (showTroops) toDraw.push({
						string: formatTroops(player.getTroops()),
						x: data.nameX,
						y: data.nameY + data.size * 0.56,
						size: data.size,
						maxHeight: data.size * 0.28
					});
					continue;
				}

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
						height: layout.height * zoom * 0.8 * flagScale
					});
				}
				if (isLeader) {
					// the crown sits right above the plain name
					crownPlacement = {
						x: mapNavigationHandler.x + (layout.x + layout.width / 2) * zoom,
						y: mapNavigationHandler.y + layout.y * zoom - 2,
						fontSize: layout.height * zoom * 0.9
					};
				}
			}
		}
		this.font.drawText(toDraw);
		this.flags.update(flagPlacements);
		this.nameTags.update(nameTagPlacements, crownPlacement);
	}

	/**
	 * @returns the id of the player who is first on the leaderboard (most territory, the lower id wins a tie), or -1 if nobody owns land
	 */
	private findLeaderId(): number {
		let leaderId = -1;
		let leaderLand = 0;
		for (const player of playerManager.getPlayers()) {
			const land = player.getTerritorySize();
			if (land > leaderLand) {
				leaderLand = land;
				leaderId = player.id;
			}
		}
		return leaderId;
	}
}

export const nameRenderer = new NameRenderer();

renderingContextInit.register(id => id === rendererContextGameplay && gameRenderer.registerLayer(nameRenderer, 15));
gameQuitRegistry.register(() => {
	nameRenderer.clearCountryFlags();
});