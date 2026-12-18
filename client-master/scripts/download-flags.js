/**
 * Downloads all PixelFlags country flags into resources/flags/catalog.json so the game can ship them
 * and no longer needs r74n.com at runtime (faster, works offline, no third-party requests from players).
 *
 *   npm run flags:download
 *
 * Environment: FLAGS_BASE_URL (default https://r74n.com/pixelflags/) to download from another copy of the site.
 * Flags are PixelFlags' work, keep the credit in the game (the flag picker and Credits tab already do) and check their terms before redistributing.
 * To go back to loading flags from the web, put `[]` back into resources/flags/catalog.json.
 */
const {writeFileSync} = require("fs");
const path = require("path");

const BASE_URL = process.env.FLAGS_BASE_URL || "https://r74n.com/pixelflags/";
const OUTPUT = path.join(__dirname, "..", "resources", "flags", "catalog.json");
const CONCURRENCY = 8;
const MAX_IMAGE_BYTES = 64 * 1024;
const SLUG = /^[a-z0-9_]{1,48}$/;

const ENTITIES = {"&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&apos;": "'", "&nbsp;": " "};

function textOf(html) {
	return html.replace(/<[^>]*>/g, "").replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, entity => ENTITIES[entity]).replace(/\s+/g, " ").trim();
}

/**
 * Reads the country table of the PixelFlags page: the first table after the element with id "country",
 * each `<tr id="slug">` is a flag and its second cell holds the name.
 * @returns {{slug: string, name: string}[]}
 */
function parseCountryTable(html) {
	const start = html.search(/\bid=["']country["']/i);
	if (start < 0) throw new Error("Country section not found on the page");
	const tableStart = html.indexOf("<table", start);
	if (tableStart < 0) throw new Error("Country table not found on the page");
	const tableEnd = html.indexOf("</table>", tableStart);
	const table = html.slice(tableStart, tableEnd < 0 ? undefined : tableEnd);

	const flags = [];
	const seen = new Set();
	for (const row of table.matchAll(/<tr\b[^>]*\bid=["']([^"']+)["'][^>]*>([\s\S]*?)<\/tr>/gi)) {
		const slug = row[1];
		const cells = [...row[2].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
		const name = cells[1] ? textOf(cells[1][1]) : "";
		if (!SLUG.test(slug) || !name || seen.has(slug)) continue;
		seen.add(slug);
		flags.push({slug, name});
	}
	return flags.sort((a, b) => a.name.localeCompare(b.name));
}

async function downloadFlag(slug) {
	const response = await fetch(`${BASE_URL}png/country/${slug}.png`);
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const bytes = Buffer.from(await response.arrayBuffer());
	if (bytes.length > MAX_IMAGE_BYTES) throw new Error(`image too large (${bytes.length} bytes)`);
	if (bytes.subarray(1, 4).toString("latin1") !== "PNG") throw new Error("not a PNG image");
	return `data:image/png;base64,${bytes.toString("base64")}`;
}

async function main() {
	console.log(`Reading the flag list from ${BASE_URL} ...`);
	const response = await fetch(BASE_URL);
	if (!response.ok) throw new Error(`Flag list: HTTP ${response.status}`);
	const flags = parseCountryTable(await response.text());
	if (flags.length === 0) throw new Error("The flag list is empty");
	console.log(`Found ${flags.length} flags, downloading ...`);

	const catalog = [];
	const failed = [];
	let next = 0;
	await Promise.all(Array.from({length: CONCURRENCY}, async () => {
		while (next < flags.length) {
			const flag = flags[next++];
			try {
				catalog.push({...flag, data: await downloadFlag(flag.slug)});
			} catch (error) {
				failed.push(`${flag.slug} (${error.message})`);
			}
		}
	}));

	if (catalog.length === 0) throw new Error("No flag could be downloaded, catalog.json was not changed");
	catalog.sort((a, b) => a.name.localeCompare(b.name));
	writeFileSync(OUTPUT, JSON.stringify(catalog, null, "\t") + "\n");
	console.log(`Saved ${catalog.length} flags (${Math.round(JSON.stringify(catalog).length / 1024)} KB) to resources/flags/catalog.json`);
	if (failed.length > 0) console.warn(`Skipped ${failed.length}: ${failed.join(", ")}`);
}

if (require.main === module) {
	main().catch(error => {
		console.error(`Failed: ${error.message}`);
		process.exit(1);
	});
}

module.exports = {parseCountryTable};
