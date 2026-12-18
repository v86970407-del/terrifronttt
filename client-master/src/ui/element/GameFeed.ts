import type {Player} from "../../game/player/Player";
import {gameNotificationRegistry, type GameNotification} from "../../game/GameNotifications";
import {gameInitRegistry, gameQuitRegistry, gameStartRegistry} from "../../game/Game";
import {gameTicker} from "../../game/GameTicker";
import {clientPlayer, playerManager} from "../../game/player/PlayerManager";
import {territoryManager} from "../../game/TerritoryManager";
import {getSetting, registerSettingListener} from "../../util/settings/UserSettingManager";

//@module ui

/**
 * The game feed: a Minecraft-style chat box in the bottom left of the HUD.
 * Messages slide in at the bottom, push older ones up, and fade out after a few seconds.
 *
 * Everything here is presentation only. Events come from {@link gameNotificationRegistry}
 * (attacks, conquests, boats...) plus a few things the feed works out itself (milestones).
 *
 * Only things that involve the local player are shown. Bots and other players fighting each other stay silent.
 * Lines start with ">", ">>" or ">>>" depending on how important the message is.
 */

/** Visible lines at once, older ones fade out early. */
const MAX_LINES = 8;
const FADE_TIME = 900;
/** The same attacker/target pair is announced at most once per this many milliseconds. */
const PAIR_COOLDOWN = 4000;

type Tone = "info" | "danger" | "success" | "gold" | "muted";

interface Segment {
	text: string;
	/** CSS color, used for player names */
	color?: string;
	tone?: Tone;
}

/** Arrow colors per tone, from the outer to the inner arrow, like the gradient in the Minecraft chat. */
const ARROWS: Record<Tone, string[]> = {
	danger: ["#ff3333", "#ff5555", "#ffaa00"],
	success: ["#00aaaa", "#55ff55", "#ffff55"],
	gold: ["#ff5555", "#ffaa00", "#ffff55"],
	info: ["#5555ff", "#55ffff", "#ffffff"],
	muted: ["#555555", "#aaaaaa", "#ffffff"]
};

let active = false;
const pairSeen = new Map<string, number>();
const milestonesSeen = new Set<string>();
let leaderId = -1;
let lastTick = 0;

function container(): HTMLElement | null {
	return document.getElementById("gameFeed");
}

function enabled(): boolean {
	return active && getSetting("game-feed");
}

/* ---------------------------------------------------------------- formatting */

function compact(value: number): string {
	const n = Math.max(0, Math.floor(value));
	if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.?0+$/, "") + "M";
	if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "K";
	return String(n);
}

function isMe(player: Player | null): boolean {
	return player !== null && player === clientPlayer;
}

/** Player colors can be very dark, so lift them to stay readable on the dark chat background. */
function colorOf(player: Player): string {
	const base = player.baseColor;
	return base.withLightness(Math.max(base.l, 0.64)).withSaturation(Math.max(base.s, 0.5)).toString();
}

function shortName(name: string): string {
	return name.length > 20 ? name.slice(0, 19) + "\u2026" : name;
}

type Form = "subject" | "object" | "possessive";

/** A player in a sentence: "You" / "you" / "your" for the local player, their colored name otherwise. */
function who(player: Player, form: Form = "subject"): Segment {
	if (isMe(player)) {
		return {text: form === "subject" ? "You" : form === "object" ? "you" : "your", color: "#55ffff"};
	}
	return {text: shortName(player.name) + (form === "possessive" ? "'s" : ""), color: colorOf(player)};
}

const text = (value: string, tone?: Tone): Segment => tone ? {text: value, tone} : {text: value};

/* ----------------------------------------------------------------------- DOM */

/** Importance of a message: how many arrows it starts with. */
type Level = 1 | 2 | 3;

function buildArrows(tone: Tone, level: Level, reverse: boolean): HTMLElement {
	const wrap = document.createElement("span");
	wrap.className = "feed-arrows";
	const colors = ARROWS[tone].slice(3 - level);
	for (const color of reverse ? colors.reverse() : colors) {
		const arrow = document.createElement("span");
		arrow.textContent = reverse ? "<" : ">";
		arrow.style.color = color;
		wrap.appendChild(arrow);
	}
	return wrap;
}

interface LineOptions {
	tone: Tone;
	/** ">" for small news, ">>" for notable, ">>>" for big moments (these are also closed with "<<<") */
	level: Level;
}

function removeLine(line: HTMLElement): void {
	if (line.dataset["leaving"] === "true") return;
	line.dataset["leaving"] = "true";
	line.classList.add("feed-line-out");
	setTimeout(() => line.remove(), FADE_TIME + 50);
}

function post(options: LineOptions, ...segments: Segment[]): void {
	const root = container();
	if (!root) return;

	const line = document.createElement("div");
	line.className = "feed-line";
	line.dataset["tone"] = options.tone;

	const body = document.createElement("span");
	body.className = "feed-text";
	body.append(buildArrows(options.tone, options.level, false), " ");
	for (const segment of segments) {
		const span = document.createElement("span");
		span.className = "feed-seg";
		span.textContent = segment.text; // textContent: player names are user input
		if (segment.color) span.style.color = segment.color;
		if (segment.tone) span.dataset["tone"] = segment.tone;
		body.appendChild(span);
	}
	if (options.level === 3) body.append(" ", buildArrows(options.tone, options.level, true));
	line.appendChild(body);

	root.appendChild(line);

	const visible = Array.from(root.children).filter(child => (child as HTMLElement).dataset["leaving"] !== "true");
	for (const old of visible.slice(0, Math.max(0, visible.length - MAX_LINES))) removeLine(old as HTMLElement);
	setTimeout(() => removeLine(line), getSetting("feed-duration") * 1000);
}

/* ---------------------------------------------------------------- rate limits */

/** Stops the same attacker/target pair from filling the feed when attacks start and stop quickly. */
function allow(key: string): boolean {
	const now = performance.now();
	const seen = pairSeen.get(key);
	if (seen !== undefined && now - seen < PAIR_COOLDOWN) return false;
	pairSeen.set(key, now);
	if (pairSeen.size > 200) {
		for (const [pair, time] of pairSeen) if (now - time > PAIR_COOLDOWN) pairSeen.delete(pair);
	}
	return true;
}

/* ------------------------------------------------------------------- messages */

function handle(event: GameNotification): void {
	if (!enabled()) return;

	switch (event.type) {
		case "attack": {
			const {attacker, target, troops} = event;
			if (isMe(target)) {
				if (!allow(`a${attacker.id}>${target.id}`)) return;
				post({tone: "danger", level: 3}, who(attacker), text(" attacked ", "danger"), who(target, "object"), text(` with ${compact(troops)} troops!`, "danger"));
			} else if (isMe(attacker)) {
				if (!allow(`a${attacker.id}>${target.id}`)) return;
				post({tone: "info", level: 1}, who(attacker), text(" attacked "), who(target), text(` with ${compact(troops)} troops`, "muted"));
			}
			break;
		}
		case "naval": {
			const {owner, target, troops} = event;
			if (target && isMe(target)) {
				if (!allow(`n${owner.id}>${target.id}`)) return;
				post({tone: "danger", level: 3}, who(owner), text(" is invading ", "danger"), who(target, "object"), text(` by sea with ${compact(troops)} troops!`, "danger"));
			} else if (isMe(owner)) {
				post({tone: "info", level: 1}, text("Your fleet set sail with "), text(`${compact(troops)} troops`, "muted"), ...(target ? [text(" toward "), who(target)] : []));
			}
			break;
		}
		case "repelled": {
			const {defender, attacker} = event;
			if (isMe(defender)) {
				post({tone: "success", level: 2}, who(defender), text(" repelled "), who(attacker, "possessive"), text(" attack!", "success"));
			} else if (isMe(attacker)) {
				post({tone: "danger", level: 2}, who(defender), text(" repelled "), who(attacker, "possessive"), text(" attack"));
			}
			break;
		}
		case "conquered": {
			const {conqueror, victim} = event;
			if (isMe(victim)) {
				post({tone: "danger", level: 3}, who(victim), text(" were conquered by ", "danger"), who(conqueror));
			} else if (isMe(conqueror)) {
				post({tone: "success", level: 3}, who(conqueror), text(" conquered ", "success"), who(victim), text("!", "success"));
			}
			break;
		}
		case "attack-ended": {
			const {attacker, target, captured} = event;
			if (isMe(attacker)) {
				if (captured > 0) post({tone: "success", level: 2}, who(attacker), text(" conquered ", "success"), text(`${compact(captured)} ${captured === 1 ? "tile" : "tiles"} `, "success"), text("from "), who(target));
				else post({tone: "muted", level: 1}, text("Your attack on "), who(target), text(" gained no ground"));
			}
			break;
		}
	}
}

gameNotificationRegistry.register(handle);

/* ------------------------------------------------- things the feed works out itself */

const SHARE_MILESTONES = [1, 5, 10, 25, 50, 75];
const REMAINING_MILESTONES = [250, 100, 50, 25, 10, 5, 3, 2];

function scan(): void {
	const players = playerManager.getPlayers();
	const conquerable = territoryManager.conquerableTiles;
	if (!clientPlayer || players.length === 0 || conquerable <= 0) return;

	// Your share of the map
	const share = clientPlayer.getTerritorySize() / conquerable * 100;
	for (const milestone of SHARE_MILESTONES) {
		const id = `share${milestone}`;
		if (share >= milestone && !milestonesSeen.has(id)) {
			milestonesSeen.add(id);
			post({tone: "success", level: 2}, text(`You now control ${milestone}% of the map!`, "success"));
		}
	}

	// Players left
	const alive = players.filter(player => player.isAlive()).length;
	for (const milestone of REMAINING_MILESTONES) {
		const id = `left${milestone}`;
		if (alive <= milestone && !milestonesSeen.has(id)) {
			milestonesSeen.add(id);
			if (clientPlayer.isAlive()) post({tone: "gold", level: 2}, text(`Only ${milestone} players remain!`, "gold"));
		}
	}

	// Taking the lead (only when it is you, other players' lead changes do not concern you)
	let top = players[0];
	for (const player of players) if (player.getTerritorySize() > top.getTerritorySize()) top = player;
	const topShare = top.getTerritorySize() / conquerable * 100;
	if (isMe(top) && topShare >= 2 && leaderId !== top.id) {
		leaderId = top.id;
		post({tone: "success", level: 3}, text("You took the lead with ", "success"), text(`${topShare.toFixed(1)}% of the map!`, "success"));
	} else if (!isMe(top) && leaderId === clientPlayer.id && top.getTerritorySize() > clientPlayer.getTerritorySize() * 1.05) {
		leaderId = -1;
		post({tone: "danger", level: 2}, who(top), text(" took the lead from you", "danger"));
	}
}

gameTicker.registry.register(() => {
	if (!active) return;
	const tick = gameTicker.getTickCount();
	if (tick - lastTick >= 20) {
		lastTick = tick;
		scan();
	}
});

/* ---------------------------------------------------------------- game lifecycle */

function reset(): void {
	active = false;
	pairSeen.clear();
	milestonesSeen.clear();
	leaderId = -1;
	lastTick = 0;
	container()?.replaceChildren();
}

gameInitRegistry.register(reset);
gameQuitRegistry.register(reset);

gameStartRegistry.register(() => {
	reset();
	active = true;
	// Don't announce thresholds that are already behind us when the game starts
	const alive = playerManager.getPlayers().filter(player => player.isAlive()).length;
	for (const milestone of REMAINING_MILESTONES) if (alive <= milestone) milestonesSeen.add(`left${milestone}`);

	if (!enabled() || !clientPlayer) return;
	post({tone: "info", level: 3}, who(clientPlayer), text(" spawned into the world!", "info"));
	post({tone: "muted", level: 1}, text("Expand your territory, then attack your neighbours to conquer them.", "muted"));
});

registerSettingListener("game-feed", show => {
	if (!show) container()?.replaceChildren();
});
