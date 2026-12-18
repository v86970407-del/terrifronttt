import type {GameModeIds} from "../network/protocol/util/GameTypeIds";
import {mapFromId} from "../map/MapRegistry";
import {startGame} from "./Game";
import {EventHandlerRegistry} from "../event/EventHandlerRegistry";
import {gameModeFromId} from "./mode/GameModeRegistry";

/**
 * Start a new game with the given map.
 * @param map The map to start the game with
 * @param mode The game mode to use
 * @param seed The seed for the random number generator
 * @param players The players in the game
 * @param clientId The id of the local player
 * @param isLocal Whether the game is a local game
 * @param waitFor Optional promise the game additionally waits for before it starts (e.g. the minimum time of the loading screen)
 */
export function tryStartGame(map: string, mode: GameModeIds, seed: number, players: { name: string, countryFlag?: string }[], clientId: number, isLocal: boolean, waitFor: Promise<void> = Promise.resolve()) {
	const token = ++loadToken;
	Promise.all([mapFromId(map), waitFor])
		.then(([map]) => {
			if (token !== loadToken) return; // cancelled while the map was loading
			startGame(map, gameModeFromId(mode), seed, players, clientId, isLocal);
		})
		.catch(error => {
			if (token !== loadToken) return;
			gameLoadFailRegistry.broadcast(error);
		});
}

/** Identifies the latest load, so an older load that finishes after it was cancelled does not start a game. */
let loadToken = 0;

/**
 * Cancels the game that is currently loading (if any), e.g. when the player clicks "Go Back" on the loading screen.
 * The map is still downloaded in the background, but no game is started from it.
 */
export function cancelGameLoad(): void {
	loadToken++;
}

export const gameLoadFailRegistry = new EventHandlerRegistry<[Error]>();