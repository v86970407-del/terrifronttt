import localCatalog from "../../../resources/flags/catalog.json";
import {
	FlagFailureTracker,
	isValidFlagSlug,
	parseFlagRows,
	readCachedCatalog,
	writeCachedCatalog,
	type FlagOption
} from "./FlagCatalog";

/**
 * Country flags.
 *
 * Flags come from PixelFlags (https://r74n.com/pixelflags/). By default the catalog and the images are loaded from there and the catalog is cached in the browser.
 * To not depend on that site at runtime, run `npm run flags:download` once: it saves every flag into resources/flags/catalog.json and the build then bundles them.
 */

const PIXEL_FLAGS_PAGE = "https://r74n.com/pixelflags/";
const PIXEL_FLAGS_IMAGES = `${PIXEL_FLAGS_PAGE}png/country/`;
const CATALOG_TIMEOUT = 10000;

interface BundledFlag {
	slug: string;
	name: string;
	/** `data:image/png;base64,...` */
	data: string;
}

const bundled = new Map<string, BundledFlag>();
for (const flag of localCatalog as BundledFlag[]) {
	if (isValidFlagSlug(flag.slug) && flag.data.startsWith("data:image/")) bundled.set(flag.slug, flag);
}

const names = new Map<string, string>();
const failures = new FlagFailureTracker();

/** Whether the flags were bundled into the game (no network needed). */
export function hasBundledFlags(): boolean {
	return bundled.size > 0;
}

/**
 * @returns The image URL of a flag, or undefined if the slug is not a valid flag identifier.
 */
export function getCountryFlagURL(slug: string): string | undefined {
	if (!isValidFlagSlug(slug)) return undefined;
	return bundled.get(slug)?.data ?? `${PIXEL_FLAGS_IMAGES}${slug}.png`;
}

/**
 * Like {@link getCountryFlagURL}, but undefined for flags whose image recently failed to load.
 */
export function getUsableFlagURL(slug: string): string | undefined {
	return failures.isBlocked(slug, Date.now()) ? undefined : getCountryFlagURL(slug);
}

/** Call when a flag image could not be loaded, it is not requested again for a minute. */
export function markFlagFailed(slug: string): void {
	failures.markFailed(slug, Date.now());
}

/** @returns The display name of a flag, once the catalog has been loaded. */
export function getFlagName(slug: string): string | undefined {
	return names.get(slug) ?? bundled.get(slug)?.name;
}

async function fetchRemoteCatalog(): Promise<FlagOption[]> {
	const controller = new AbortController();
	const timer = window.setTimeout(() => controller.abort(), CATALOG_TIMEOUT);
	try {
		const response = await fetch(PIXEL_FLAGS_PAGE, {signal: controller.signal});
		if (!response.ok) throw new Error(`PixelFlags returned HTTP ${response.status}`);
		const page = new DOMParser().parseFromString(await response.text(), "text/html");

		let table = page.querySelector("#country")?.nextElementSibling ?? null;
		while (table && table.tagName !== "TABLE" && !/^H[1-6]$/.test(table.tagName)) table = table.nextElementSibling;
		if (table?.tagName !== "TABLE") throw new Error("PixelFlags country list was not found");

		const flags = parseFlagRows(Array.from(table.querySelectorAll<HTMLTableRowElement>("tr[id]"), row => ({
			id: row.id,
			name: row.querySelector("td:nth-child(2)")?.textContent
		})));
		if (flags.length === 0) throw new Error("PixelFlags country list was empty");
		return flags;
	} finally {
		window.clearTimeout(timer);
	}
}

async function fetchCatalog(): Promise<FlagOption[]> {
	if (bundled.size > 0) return parseFlagRows(Array.from(bundled.values(), flag => ({id: flag.slug, name: flag.name})));

	const cached = readCachedCatalog(localStorage, Date.now());
	if (cached?.fresh) return cached.flags;
	try {
		const flags = await fetchRemoteCatalog();
		writeCachedCatalog(localStorage, flags, Date.now());
		return flags;
	} catch (error) {
		if (cached) return cached.flags; // an old catalog is better than none
		throw error;
	}
}

let pending: Promise<FlagOption[]> | null = null;

/**
 * Loads the list of all flags. The result is shared, a failed attempt is forgotten so calling again retries.
 */
export function loadFlagCatalog(): Promise<FlagOption[]> {
	pending ??= fetchCatalog().then(flags => {
		for (const flag of flags) names.set(flag.slug, flag.name);
		return flags;
	}, (error: unknown) => {
		pending = null;
		throw error;
	});
	return pending;
}
