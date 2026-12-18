import {readFileSync, writeFileSync} from "fs";
import {encodeMap, type RawMapData, type TileType} from "../src/map/codec/MapCodec";

/**
 * Encodes the raw output of scripts/terrain-image-to-raw.py (<prefix>.tiles.bin + <prefix>.types.json) into a .map file.
 * Usage: npm run encode-raw-map -- <prefix> <output.map>
 */
const [prefix, output] = process.argv.slice(2);
if (!prefix || !output) {
	console.error("Usage: npm run encode-raw-map -- <prefix> <output.map>");
	process.exit(2);
}
const meta = JSON.parse(readFileSync(`${prefix}.types.json`, "utf8")) as {width: number, height: number, types: TileType[]};
const bytes = readFileSync(`${prefix}.tiles.bin`);
const tiles = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
if (tiles.length !== meta.width * meta.height) throw new Error("Tile data does not match the map size");
const data: RawMapData = {width: meta.width, height: meta.height, tiles, types: meta.types};
const encoded = encodeMap(data);
writeFileSync(output, encoded);
console.log(`Encoded ${meta.width}x${meta.height} map with ${meta.types.length} tile types to ${output} (${encoded.length} bytes)`);
