import weights from "../../../data/ink-quality.json" with { type: "json" };
import { qualityFeatures } from "./inkQuality.ts";
import type { Pt } from "./relaxed.ts";
import type { CnnPrediction } from "../../../lib/relaxedCnn.ts";

export function classifyInk(strokes: Pt[][], medians: Pt[][], cnn: CnnPrediction) {
  let x = qualityFeatures(strokes, medians, cnn).map((v, i) =>
    Math.max(-6, Math.min(6, (v - weights.mean[i]) / weights.std[i])));
  for (const layer of weights.layers) {
    x = layer.w.map((row, i) => {
      let value = layer.b[i];
      for (let j = 0; j < row.length; j++) value += row[j] * x[j];
      return layer === weights.layers.at(-1) ? value : Math.max(0, value);
    });
  }
  const max = Math.max(...x);
  const [original, cut, shifted] = x.map(v => Math.exp(v - max));
  const total = original + cut + shifted;
  return { complete: original / total, unfinished: cut / total, distorted: shifted / total };
}
