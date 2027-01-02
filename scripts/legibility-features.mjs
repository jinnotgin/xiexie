// Offline only. No sample identifiers, labels or target identities enter the feature vector.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createInterface } from "node:readline";
import { readFreehandModel } from "../tests/fixtures/freehandModel.ts";
import { embedFreehandCnn, embedSimilarity, predictFreehandCnn } from "../src/lib/freehandCnn.ts";
import { classifyUnfinished, refEmbedOffset } from "../src/features/practice/lib/classifyInk.ts";
import { qualityFeatures } from "../src/features/practice/lib/inkQuality.ts";
import { makeChecker } from "../src/features/practice/lib/freehand.ts";

const SCORE_SCALE = 0.568;
const model = readFreehandModel(process.argv[2]);
const data = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")));
const checker = makeChecker(data, model);
const refEmbeds = new Map();
function refEmbed(ch) {
  let e = refEmbeds.get(ch);
  if (!e) {
    e = embedFreehandCnn(model, data[ch].medians.map(s => s.map(([x, y]) => [x, -y])));
    refEmbeds.set(ch, e);
  }
  return e;
}

for await (const line of createInterface({ input: process.stdin })) {
  const { target, ink } = JSON.parse(line);
  const { ok, score } = checker.check(ink, target);
  const cnn = predictFreehandCnn(model, ink, target);
  const medians = data[target].medians;
  const { l2, cos } = embedSimilarity(cnn.embed, refEmbed(target));
  const l2Adj = Math.max(0, l2 - refEmbedOffset(target));
  const wasmGeom = model.wasmGeom;
  let fit = { geom: score, plain: score, aligned: score };
  if (wasmGeom && wasmGeom.setInk(ink)) {
    const cp = target.codePointAt(0) ?? 0;
    if (!wasmGeom.hasRef(cp)) wasmGeom.setRef(cp, medians);
    const rf = wasmGeom.fitChar(cp);
    if (rf) fit = { geom: rf.cost * SCORE_SCALE, plain: rf.plain * SCORE_SCALE, aligned: rf.aligned * SCORE_SCALE };
  }
  const unfinished = classifyUnfinished(ink, medians, cnn, l2Adj, cos, fit);
  const shape = qualityFeatures(ink, medians, cnn, l2Adj, cos, fit);
  // Measure how consistently the frozen recognizer reads the same ink under
  // small changes in slant and rotation. All variants stay in the same row.
  const probabilities = [];
  for (const sign of [-1, 1]) {
    for (const slope of [0, 0.12]) {
      const variant = ink.map(s => s.map(([x, y]) => [x + sign * 0.12 * y, y - sign * slope * x]));
      probabilities.push(predictFreehandCnn(model, variant, target).targetProb);
    }
  }
  const features = [
    ...shape.slice(0, 13), ...shape.slice(18, 24), score, unfinished,
    cnn.targetProb, cnn.targetLogit - (cnn.best === target ? cnn.secondLogit : cnn.bestLogit),
    Math.min(...probabilities), probabilities.reduce((a, b) => a + b, 0) / probabilities.length,
  ];
  if (!features.every(Number.isFinite)) throw Error("Invalid legibility features");
  console.log(JSON.stringify([ok, ...features]));
}
