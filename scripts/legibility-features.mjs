// Offline only. No sample identifiers, labels or target identities enter the feature vector.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createInterface } from "node:readline";
import { readRelaxedModel } from "../tests/fixtures/relaxedModel.ts";
import { predictRelaxedCnn } from "../src/lib/relaxedCnn.ts";
import { classifyInk } from "../src/features/practice/lib/classifyInk.ts";
import { qualityFeatures } from "../src/features/practice/lib/inkQuality.ts";
import { makeChecker } from "../src/features/practice/lib/relaxed.ts";

const model = readRelaxedModel(process.argv[2]);
const data = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")));
const checker = makeChecker(data, model);

for await (const line of createInterface({ input: process.stdin })) {
  const { target, ink } = JSON.parse(line);
  const { ok, score } = checker.check(ink, target);
  const cnn = predictRelaxedCnn(model, ink, target);
  const medians = data[target].medians;
  const { distorted, unfinished } = classifyInk(ink, medians, cnn);
  const shape = qualityFeatures(ink, medians, cnn);
  // Measure how consistently the frozen recognizer reads the same ink under
  // small changes in slant and rotation. All variants stay in the same row.
  const probabilities = [];
  for (const sign of [-1, 1]) {
    for (const slope of [0, 0.12]) {
      const variant = ink.map(s => s.map(([x, y]) => [x + sign * 0.12 * y, y - sign * slope * x]));
      probabilities.push(predictRelaxedCnn(model, variant, target).targetProb);
    }
  }
  const features = [
    ...shape.slice(0, 8), ...shape.slice(13, 17), score, distorted, unfinished,
    cnn.targetProb, cnn.targetLogit - (cnn.best === target ? cnn.secondLogit : cnn.bestLogit),
    Math.min(...probabilities), probabilities.reduce((a, b) => a + b, 0) / probabilities.length,
  ];
  if (!features.every(Number.isFinite)) throw Error("Invalid legibility features");
  console.log(JSON.stringify([ok, ...features]));
}
