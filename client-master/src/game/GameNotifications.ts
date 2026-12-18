import type {Player} from "./player/Player";
import {EventHandlerRegistry} from "../event/EventHandlerRegistry";

/**
 * Things that happen in a game that players may want to be told about (shown by the game feed in the HUD).
 *
 * These are fired from the game simulation, which runs identically on every client, so listeners must only
 * present them and never change game state.
 */
export type GameNotification =
	/** A new attack on another player started. */
	| { type: "attack", attacker: Player, target: Player, troops: number }
	/** A boat left the coast. The target is the owner of the landing tile, or null for unclaimed land. */
	| { type: "naval", owner: Player, target: Player | null, troops: number }
	/** The defender's counter-attack overpowered an attack of the attacker. */
	| { type: "repelled", defender: Player, attacker: Player }
	/** The conqueror took the last tile of the victim. */
	| { type: "conquered", conqueror: Player, victim: Player }
	/** An attack on another player ran out of tiles or troops. `captured` is the number of tiles it conquered. */
	| { type: "attack-ended", attacker: Player, target: Player, returned: number, captured: number };

export const gameNotificationRegistry = new EventHandlerRegistry<[GameNotification]>();

/**
 * Announce something that happened in the game.
 * @param notification What happened
 */
export function notifyGame(notification: GameNotification): void {
	gameNotificationRegistry.broadcast(notification);
}
