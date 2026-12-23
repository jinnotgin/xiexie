import { describe, expect, it } from "vitest";
import { PARTS, nextPart, partsFor, stepAt, sunFor, type Growth } from "../../src/lib/world";
import { LEVELS } from "../../src/data/levels";
import { wordsIn } from "../../src/data/words";

const at = (written: number, total = 240): Growth => ({ level: "p1", total, written, mastered: 0 });

describe("landscape", () => {
  it("starts in ink and gains colour with the very first word", () => {
    expect(partsFor(at(0))).toBe(0);
    expect(partsFor(at(1))).toBe(1);
  });
  it("moves the sun a visible amount in the first round, and all the way by the end", () => {
    expect(sunFor(at(0))).toBe(0);
    for (const L of LEVELS) expect(sunFor(at(10, wordsIn(L.id).length))).toBeGreaterThan(0.14);
    expect(sunFor(at(240))).toBe(1);
  });
  it("needs strictly more words for each part, and exactly the whole level for the last", () => {
    for (const L of LEVELS) {
      const total = wordsIn(L.id).length;
      const steps = PARTS.map((_, i) => stepAt(i + 1, total));
      for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
      expect(steps[steps.length - 1]).toBe(total);
    }
  });
  it("names the next part and the words left, then nothing once finished", () => {
    expect(nextPart(at(0))).toMatchObject({ id: "water", words: 1 });
    expect(nextPart(at(240))).toBeNull();
    const n = nextPart(at(12))!;
    expect(partsFor(at(12 + n.words))).toBe(partsFor(at(12)) + 1);
  });
});
