import { describe, expect, it } from "vitest";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { freehandHintPlan } from "../../src/features/practice/lib/freehandHint";
import type { Pt } from "../../src/features/practice/lib/freehand";

const data: Record<string, { medians: Pt[][] }> = JSON.parse(
  gunzipSync(readFileSync("src/data/chardata.json.gz")).toString(),
);

const SIZE = 340;
const PAD = Math.round(SIZE * 0.07);
const SCALE = (SIZE - 2 * PAD) / 1024;

/** Convert Make Me a Hanzi median strokes into screen-space ink, with optional offset & scale. */
function toInk(medians: Pt[][], dx = 0, dy = 0, s = 1): Pt[][] {
  return medians.map(stroke =>
    stroke.map(([x, y]): Pt => [
      PAD + ((x - 512) * s + 512 + dx) * SCALE,
      PAD + (900 - ((y - 388) * s + 388 + dy)) * SCALE,
    ]),
  );
}

describe("freehandHint", () => {
  it("returns all strokes in order when the pad is empty", () => {
    const meds = data["资"].medians;
    const res = freehandHintPlan([], meds, SIZE);
    expect(res).toEqual({ next: 0, missing: meds.map((_, i) => i), partial: false });
  });

  it("still advances past strokes drawn off-position or off-proportion", () => {
    const meds = data["资"].medians;
    // Stroke 0 shifted ~90 units left and ~80 units down, stroke 1 drawn way down in the bottom half
    // (reproducing the proportion drift from real phone writing).
    const ink: Pt[][] = [
      ...toInk([meds[0]], -90, -80),
      ...toInk([meds[1]], -20, -280),
    ];
    const res = freehandHintPlan(ink, meds, SIZE);
    // Stroke 0 should be recognised instead of resetting back to 0!
    expect(res.next).toBe(1);
    expect(res.missing[0]).toBe(1);
    expect(res.missing).not.toContain(0);
  });

  it("aligns whole-character shift when writing slightly off-centre", () => {
    const meds = data["资"].medians;
    const ink = toInk(meds.slice(0, 3), -120, -90);
    const res = freehandHintPlan(ink, meds, SIZE);
    expect(res.next).toBe(3);
    expect(res.missing.slice(0, 2)).toEqual([3, 4]);
  });

  it("never double-counts parallel strokes on 三 or 目", () => {
    const san = data["三"].medians;
    // Draw only the top bar shifted down 70 units: must match only stroke 0, not stroke 1.
    const res = freehandHintPlan(toInk([san[0]], 0, -70), san, SIZE);
    expect(res.next).toBe(1);
    expect(res.missing).toEqual([1, 2]);
  });

  it("supports out-of-order writing and reports the earliest missing stroke", () => {
    const meds = data["好"].medians;
    // Write strokes 0 and 2, skipping stroke 1
    const res = freehandHintPlan(toInk([meds[0], meds[2]]), meds, SIZE);
    expect(res.next).toBe(1);
    expect(res.missing).toContain(1);
    expect(res.missing).not.toContain(0);
    expect(res.missing).not.toContain(2);
  });

  it("marks a single completed half of a left-right character as partial", () => {
    const meds = data["好"].medians;
    // Left radical 女 (first 3 strokes)
    const res = freehandHintPlan(toInk(meds.slice(0, 3)), meds, SIZE);
    expect(res.partial).toBe(true);
    expect(res.next).toBe(3);
  });

  it("does not mark completely unrelated strokes as partial", () => {
    const meds = data["好"].medians;
    const wrong = toInk(data["木"].medians);
    expect(freehandHintPlan(wrong, meds, SIZE).partial).toBe(false);
  });
});
