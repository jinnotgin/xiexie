import { describe, expect, it } from "vitest";
import { LINES } from "../../src/lib/momo";
import { resultLines } from "../../src/features/practice/lib/resultLine";

const c = { mistakes: 0, hints: 0, shaky: 0, restarts: 0 };

describe("resultLines", () => {
  it("gives the reason a word was good and not perfect", () => {
    expect(resultLines("good", { ...c, mistakes: 1 }, true)).toBe(LINES.goodOneSlip);
    expect(resultLines("good", { ...c, mistakes: 2 }, true)).toBe(LINES.goodFewTries);
    expect(resultLines("good", { ...c, shaky: 1, restarts: 1 }, true)).toBe(LINES.goodRestarted);
    expect(resultLines("good", { ...c, shaky: 1 }, true)).toBe(LINES.goodJustRead);
    expect(resultLines("good", c, true)).toBe(LINES.good);
  });

  it("names the wrong tries first when there was more than one reason", () => {
    expect(resultLines("good", { mistakes: 1, hints: 0, shaky: 2, restarts: 1 }, true)).toBe(LINES.goodOneSlip);
  });

  it("mentions hints only when one was used", () => {
    expect(resultLines("ok", { ...c, mistakes: 9 }, true).join()).not.toMatch(/hint/i);
    expect(resultLines("ok", { ...c, hints: 1 }, true)).toBe(LINES.okHinted);
  });

  it("promises the word will come back only when progress is saved", () => {
    expect(resultLines("again", c, true)).toBe(LINES.againSaved);
    expect(resultLines("again", c, false)).toBe(LINES.again);
  });
});
