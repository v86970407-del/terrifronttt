import {describe, test} from "node:test";
import {deepEqual, equal, ok} from "node:assert";
import {
	CATALOG_CACHE_KEY,
	CATALOG_MAX_AGE,
	FlagFailureTracker,
	filterFlags,
	isValidFlagSlug,
	normalizeSearch,
	parseFlagRows,
	pickRandomFlag,
	readCachedCatalog,
	writeCachedCatalog,
	type KeyValueStorage
} from "../../src/util/flags/FlagCatalog";
import {createRequire} from "node:module";

const flags = [{slug: "germany", name: "Germany"}, {slug: "cote_divoire", name: "Côte d'Ivoire"}, {slug: "japan", name: "Japan"}];

function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
	const data = new Map<string, string>();
	return {data, getItem: key => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value)};
}

describe("flag slugs", () => {
	test("accepts lower case identifiers only", () => {
		ok(isValidFlagSlug("united_states"));
		ok(isValidFlagSlug("a1"));
		for (const bad of ["", "Germany", "../etc", "a b", "x".repeat(49), "flag.png"]) equal(isValidFlagSlug(bad), false, bad);
	});
});

describe("flag search", () => {
	test("ignores case and accents", () => {
		equal(normalizeSearch("  Côte "), "cote");
		deepEqual(filterFlags(flags, "COTE").map(flag => flag.slug), ["cote_divoire"]);
	});

	test("empty query keeps everything, no match gives nothing", () => {
		equal(filterFlags(flags, "  ").length, 3);
		equal(filterFlags(flags, "zzz").length, 0);
	});
});

describe("parseFlagRows", () => {
	test("drops invalid, unnamed and duplicate rows, then sorts by name", () => {
		const result = parseFlagRows([
			{id: "japan", name: "Japan"}, {id: "Bad Slug", name: "Nope"}, {id: "germany", name: " Germany "},
			{id: "germany", name: "Germany again"}, {id: "empty", name: "  "}, {id: "none", name: null}
		]);
		deepEqual(result, [{slug: "germany", name: "Germany"}, {slug: "japan", name: "Japan"}]);
	});
});

describe("pickRandomFlag", () => {
	test("uses the random source and handles an empty list", () => {
		equal(pickRandomFlag(flags, () => 0)?.slug, "germany");
		equal(pickRandomFlag(flags, () => 0.999)?.slug, "japan");
		equal(pickRandomFlag([]), undefined);
	});
});

describe("catalog cache", () => {
	test("round trip, fresh and stale", () => {
		const storage = memoryStorage();
		writeCachedCatalog(storage, flags, 1000);
		const fresh = readCachedCatalog(storage, 1000 + CATALOG_MAX_AGE - 1);
		equal(fresh?.fresh, true);
		equal(fresh?.flags.length, 3);
		equal(readCachedCatalog(storage, 1000 + CATALOG_MAX_AGE)?.fresh, false);
	});

	test("a cache from the future counts as stale", () => {
		const storage = memoryStorage();
		writeCachedCatalog(storage, flags, 5000);
		equal(readCachedCatalog(storage, 1000)?.fresh, false);
	});

	test("missing, corrupt or wrongly shaped data gives null", () => {
		const storage = memoryStorage();
		equal(readCachedCatalog(storage, 0), null);
		for (const raw of ["not json", "42", "{}", JSON.stringify({savedAt: 1, flags: "x"}), JSON.stringify({savedAt: 1, flags: [{slug: 1}]}), JSON.stringify({savedAt: 1, flags: []})]) {
			storage.data.set(CATALOG_CACHE_KEY, raw);
			equal(readCachedCatalog(storage, 2), null, raw);
		}
	});

	test("storage that throws is tolerated", () => {
		const broken: KeyValueStorage = {getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); }};
		equal(readCachedCatalog(broken, 0), null);
		writeCachedCatalog(broken, flags, 0); // must not throw
	});
});

describe("FlagFailureTracker", () => {
	test("blocks a failed flag until the retry time has passed", () => {
		const tracker = new FlagFailureTracker(1000);
		equal(tracker.isBlocked("japan", 0), false);
		tracker.markFailed("japan", 100);
		equal(tracker.isBlocked("japan", 1099), true);
		equal(tracker.isBlocked("germany", 1099), false);
		equal(tracker.isBlocked("japan", 1100), false);
		equal(tracker.isBlocked("japan", 1101), false); // forgotten after the retry
	});
});

describe("download-flags script", () => {
	const require = createRequire(import.meta.url);
	const {parseCountryTable} = require("../../scripts/download-flags.js") as { parseCountryTable: (html: string) => { slug: string, name: string }[] };

	test("reads the country table and ignores other tables", () => {
		const html = `<h2 id="state">States</h2><table><tr id="texas"><td></td><td>Texas</td></tr></table>
			<h2 id="country">Countries</h2><table>
			<tr><th>Flag</th><th>Name</th></tr>
			<tr id="japan"><td><img></td><td><a href="#">Japan</a></td></tr>
			<tr id="cote_divoire"><td></td><td>C&ocirc;te &amp; <b>Ivoire</b></td></tr>
			<tr id="BAD ID"><td></td><td>Bad</td></tr>
			<tr id="japan"><td></td><td>Duplicate</td></tr></table>`;
		deepEqual(parseCountryTable(html).map(flag => flag.slug), ["cote_divoire", "japan"]);
		equal(parseCountryTable(html)[1]?.name, "Japan");
	});

	test("fails clearly when the page layout changed", () => {
		let message = "";
		try { parseCountryTable("<html></html>"); } catch (error) { message = (error as Error).message; }
		ok(message.includes("not found"));
	});
});
