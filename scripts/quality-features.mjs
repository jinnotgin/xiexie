import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createInterface } from "node:readline";
import { readRelaxedModel } from "../tests/fixtures/relaxedModel.ts";
import { embedRelaxedCnn, embedSimilarity, predictRelaxedCnn } from "../src/lib/relaxedCnn.ts";
import { qualityFeatures } from "../src/features/practice/lib/inkQuality.ts";

const model = readRelaxedModel();
const data = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")));
const refEmbeds = new Map();
function refEmbed(ch) {
  let e = refEmbeds.get(ch);
  if (!e) {
    const meds = data[ch].medians;
    e = embedRelaxedCnn(model, meds.map(s => s.map(([x, y]) => [x, -y])));
    refEmbeds.set(ch, e);
  }
  return e;
}

for await (const line of createInterface({ input: process.stdin })) {
  const [target, ink, label, split] = JSON.parse(line);
  const cnn = predictRelaxedCnn(model, ink, target);
  const { l2, cos } = embedSimilarity(cnn.embed, refEmbed(target));
  const features = qualityFeatures(ink, data[target].medians, cnn, l2, cos);
  console.log(JSON.stringify([label, split, ...features]));
}
