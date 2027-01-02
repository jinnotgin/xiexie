import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createInterface } from "node:readline";
import { readFreehandModel } from "../tests/fixtures/freehandModel.ts";
import { embedFreehandCnn, embedSimilarity, predictFreehandCnn } from "../src/lib/freehandCnn.ts";
import { qualityFeatures } from "../src/features/practice/lib/inkQuality.ts";

const SCORE_SCALE = 0.568;
const model = readFreehandModel();
const wasmGeom = model.wasmGeom;
if (!wasmGeom) throw Error("WASM geometry engine required for feature extraction");
const data = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")));
const fontOffsets = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], "utf8")) : {};

const refEmbeds = new Map();
function refEmbed(ch) {
  let e = refEmbeds.get(ch);
  if (!e) {
    const meds = data[ch].medians;
    e = embedFreehandCnn(model, meds.map(s => s.map(([x, y]) => [x, -y])));
    refEmbeds.set(ch, e);
  }
  return e;
}

for await (const line of createInterface({ input: process.stdin })) {
  const [target, ink, label, split] = JSON.parse(line);
  const cnn = predictFreehandCnn(model, ink, target);
  const { l2, cos } = embedSimilarity(cnn.embed, refEmbed(target));
  const l2Adj = Math.max(0, l2 - (fontOffsets[target] ?? 0));
  const cp = target.codePointAt(0) ?? 0;
  if (!wasmGeom.hasRef(cp)) wasmGeom.setRef(cp, data[target].medians);
  wasmGeom.setInk(ink);
  const rawFit = wasmGeom.fitChar(cp);
  const fit = rawFit
    ? { geom: rawFit.cost * SCORE_SCALE, plain: rawFit.plain * SCORE_SCALE, aligned: rawFit.aligned * SCORE_SCALE }
    : { geom: 0.25, plain: 0.25, aligned: 0.25 };
  const features = qualityFeatures(ink, data[target].medians, cnn, l2Adj, cos, fit);
  console.log(JSON.stringify([label, split, ...features]));
}
