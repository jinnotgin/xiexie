import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createInterface } from "node:readline";
import { readRelaxedModel } from "../tests/fixtures/relaxedModel.ts";
import { predictRelaxedCnn } from "../src/lib/relaxedCnn.ts";
import { qualityFeatures } from "../src/features/practice/lib/inkQuality.ts";

const model = readRelaxedModel();
const data = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")));
for await (const line of createInterface({ input: process.stdin })) {
  const [target, ink, label, split] = JSON.parse(line);
  const features = qualityFeatures(ink, data[target].medians, predictRelaxedCnn(model, ink, target));
  console.log(JSON.stringify([label, split, ...features]));
}
