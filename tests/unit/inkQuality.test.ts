import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { readRelaxedModel } from "../fixtures/relaxedModel";
import { predictRelaxedCnn } from "../../src/lib/relaxedCnn";
import { classifyInk } from "../../src/features/practice/lib/classifyInk";
import { qualityFeatures } from "../../src/features/practice/lib/inkQuality";
import type { CharMedians, Pt } from "../../src/features/practice/lib/relaxed";
import weights from "../../src/data/ink-quality.json";

const data: Record<string, CharMedians> = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const model = readRelaxedModel();
const medians = data["好"].medians;
const ink = medians.map(s => s.map(([x, y]): Pt => [x, -y]));

describe("ink quality", () => {
  it("uses the exported feature layout and ignores translation and uniform scaling", () => {
    const cnn = predictRelaxedCnn(model, ink, "好");
    const features = qualityFeatures(ink, medians, cnn);
    expect(features.length).toBe(weights.mean.length);
    expect(features.length).toBe(weights.layers[0].w[0].length);
    const moved = ink.map(s => s.map(([x, y]): Pt => [2 * x + 30, 2 * y - 50]));
    expect(qualityFeatures(moved, medians, cnn)).toEqual(features);
  });

  it("scores the missing ending more strongly than the complete reference", () => {
    const score = (strokes: Pt[][]) => classifyInk(strokes, medians, predictRelaxedCnn(model, strokes, "好"));
    const whole = score(ink), cut = score(ink.slice(0, -2));
    expect(whole.complete + whole.unfinished + whole.distorted).toBeCloseTo(1);
    expect(cut.unfinished).toBeGreaterThan(whole.unfinished);
  });

  it("keeps dot strokes finite", () => {
    const dot: Pt[][] = [[[1, 1]]];
    const features = qualityFeatures(dot, dot, predictRelaxedCnn(model, dot, "一"));
    expect(features.every(Number.isFinite)).toBe(true);
  });
});
