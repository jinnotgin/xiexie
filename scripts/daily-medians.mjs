// Writes server/medians.json: the stroke data the daily's server marks with. It has every character the app knows, not
// only the daily's: a missing look-alike would let the server pass what the app marks wrong. Run it after changing chardata.json.gz (a test says when it's out of date):
//   node scripts/daily-medians.mjs
// Each character's data is kept as text, so the server only reads the few it needs.
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const read = f => readFileSync(new URL("../src/data/" + f, import.meta.url));
const strokes = JSON.parse(gunzipSync(read("chardata.json.gz")).toString());
const lines = Object.keys(strokes).sort().map(c => `${JSON.stringify(c)}: ${JSON.stringify(JSON.stringify(strokes[c].medians))}`);
writeFileSync(new URL("../server/medians.json", import.meta.url), `{\n${lines.join(",\n")}\n}\n`);
