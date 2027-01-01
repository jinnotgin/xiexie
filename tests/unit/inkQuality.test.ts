import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { readRelaxedModel } from "../fixtures/relaxedModel";
import { embedRelaxedCnn, embedSimilarity, predictRelaxedCnn } from "../../src/lib/relaxedCnn";
import { classifyUnfinished, inkQualityFeatureCount, refEmbedOffset } from "../../src/features/practice/lib/classifyInk";
import { qualityFeatures, type GeomSummary } from "../../src/features/practice/lib/inkQuality";
import type { CharMedians, Pt } from "../../src/features/practice/lib/relaxed";

const data: Record<string, CharMedians> = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const model = readRelaxedModel();
const medians = data["好"].medians;
const ink = medians.map(s => s.map(([x, y]): Pt => [x, -y]));
const refEmb = embedRelaxedCnn(model, ink);
const sampleFit: GeomSummary = { geom: 0.05, plain: 0.05, aligned: 0.05 };

describe("ink quality", () => {
  it("uses the exported feature layout and ignores translation and uniform scaling", () => {
    const cnn = predictRelaxedCnn(model, ink, "好");
    const { l2, cos } = embedSimilarity(cnn.embed, refEmb);
    const features = qualityFeatures(ink, medians, cnn, l2, cos, sampleFit);
    expect(features.length).toBe(inkQualityFeatureCount());
    const moved = ink.map(s => s.map(([x, y]): Pt => [2 * x + 30, 2 * y - 50]));
    expect(qualityFeatures(moved, medians, cnn, l2, cos, sampleFit)).toEqual(features);
  });

  it("scores the missing ending more strongly than the complete reference", () => {
    const score = (strokes: Pt[][], fit: GeomSummary) => {
      const cnn = predictRelaxedCnn(model, strokes, "好");
      const { l2, cos } = embedSimilarity(cnn.embed, refEmb);
      return classifyUnfinished(strokes, medians, cnn, Math.max(0, l2 - refEmbedOffset("好")), cos, fit);
    };
    const whole = score(ink, { geom: 0.02, plain: 0.02, aligned: 0.02 });
    const cut = score(ink.slice(0, -2), { geom: 0.14, plain: 0.14, aligned: 0.14 });
    expect(whole).toBeGreaterThanOrEqual(0);
    expect(whole).toBeLessThanOrEqual(1);
    expect(cut).toBeGreaterThan(whole);
  });

  it("keeps dot strokes finite and exposes non-negative print-font offsets", () => {
    const dot: Pt[][] = [[[1, 1]]];
    const cnn = predictRelaxedCnn(model, dot, "一");
    const features = qualityFeatures(dot, dot, cnn, 0, 1, sampleFit);
    expect(features.every(Number.isFinite)).toBe(true);
    expect(refEmbedOffset("一")).toBeGreaterThanOrEqual(0);
    expect(refEmbedOffset("爽")).toBeGreaterThan(0);
  });
});
