// Writes server/medians.json: the stroke data the daily's server scores with, for every character in a two-character word.
// Run it after changing words.json, server/specialDays.ts or chardata.json.gz (a test says when it's out of date):
//   node scripts/daily-medians.mjs
// Each character's data is kept as text, so the server only reads the few it needs.
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { RESERVED } from "../server/specialDays.ts";

const read = f => readFileSync(new URL("../src/data/" + f, import.meta.url));
const strokes = JSON.parse(gunzipSync(read("chardata.json.gz")).toString());
const words = [...JSON.parse(read("words.json").toString()).map(w => w.w).filter(w => [...w].length === 2), ...RESERVED];
const chars = [...new Set(words.join(""))].filter(c => strokes[c]).sort();
const lines = chars.map(c => `${JSON.stringify(c)}: ${JSON.stringify(JSON.stringify(strokes[c].medians))}`);
writeFileSync(new URL("../server/medians.json", import.meta.url), `{\n${lines.join(",\n")}\n}\n`);
