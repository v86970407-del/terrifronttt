/**
 * Pure helpers for the country flag catalog (no DOM, no network), so they can be unit tested.
 * The runtime side (loading, URLs) lives in CountryFlags.ts.
 */

export interface FlagOption {
	/** Identifier used in image URLs and sent to the server, e.g. "germany" */
	slug: string;
	/** Display name, e.g. "Germany" */
	name: string;
}

export const FLAG_SLUG_PATTERN = /^[a-z0-9_]{1,48}$/;

export function isValidFlagSlug(slug: string): boolean {
	return FLAG_SLUG_PATTERN.test(slug);
}

/** Lower case, trimmed and without accents, so "cote" finds "Côte d'Ivoire". */
export function normalizeSearch(text: string): string {
	return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().trim();
}

export function filterFlags(flags: readonly FlagOption[], query: string): FlagOption[] {
	const needle = normalizeSearch(query);
	if (!needle) return [...flags];
	return flags.filter(flag => normalizeSearch(flag.name).includes(needle));
}

/**
 * Turns scraped table rows into a clean catalog: invalid slugs, missing names and duplicates are dropped, the rest is sorted by name.
 */
export function parseFlagRows(rows: Iterable<{ id: string, name: string | null | undefined }>): FlagOption[] {
	const seen = new Set<string>();
	const flags: FlagOption[] = [];
	for (const row of rows) {
		const name = row.name?.trim();
		if (!name || !isValidFlagSlug(row.id) || seen.has(row.id)) continue;
		seen.add(row.id);
		flags.push({slug: row.id, name});
	}
	return flags.sort((a, b) => a.name.localeCompare(b.name));
}

export function pickRandomFlag(flags: readonly FlagOption[], random: () => number = Math.random): FlagOption | undefined {
	return flags[Math.floor(random() * flags.length)];
}

/* ------------------------------------------------------------------ catalog cache */

export interface KeyValueStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

export const CATALOG_CACHE_KEY = "tf@flag-catalog";
/** A cached catalog younger than this is used without asking the network. */
export const CATALOG_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

export interface CachedCatalog {
	flags: FlagOption[];
	/** False once the cache is older than {@link CATALOG_MAX_AGE}; it is still usable when the network fails. */
	fresh: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

export function readCachedCatalog(storage: KeyValueStorage, now: number): CachedCatalog | null {
	try {
		const raw = storage.getItem(CATALOG_CACHE_KEY);
		if (!raw) return null;
		const data: unknown = JSON.parse(raw);
		if (!isRecord(data) || typeof data["savedAt"] !== "number" || !Array.isArray(data["flags"])) return null;

		const rows: { id: string, name: string }[] = [];
		for (const entry of data["flags"] as unknown[]) {
			if (isRecord(entry) && typeof entry["slug"] === "string" && typeof entry["name"] === "string") rows.push({id: entry["slug"], name: entry["name"]});
		}
		const flags = parseFlagRows(rows);
		if (flags.length === 0) return null;
		const age = now - data["savedAt"];
		return {flags, fresh: age >= 0 && age < CATALOG_MAX_AGE};
	} catch {
		return null; // corrupt cache or storage blocked, behave as if there was none
	}
}

export function writeCachedCatalog(storage: KeyValueStorage, flags: readonly FlagOption[], now: number): void {
	try {
		storage.setItem(CATALOG_CACHE_KEY, JSON.stringify({savedAt: now, flags}));
	} catch {
		// storage full or blocked: the catalog is simply fetched again next time
	}
}

/* ---------------------------------------------------------------- failed images */

/**
 * Remembers flags whose image failed to load, so a dead image is not requested again for every frame or leaderboard update.
 * After {@link retryAfter} milliseconds the flag is allowed to try again.
 */
export class FlagFailureTracker {
	private readonly failed = new Map<string, number>();

	constructor(private readonly retryAfter: number = 60000) {}

	markFailed(slug: string, now: number): void {
		this.failed.set(slug, now);
	}

	isBlocked(slug: string, now: number): boolean {
		const time = this.failed.get(slug);
		if (time === undefined) return false;
		if (now - time >= this.retryAfter) {
			this.failed.delete(slug);
			return false;
		}
		return true;
	}
}
