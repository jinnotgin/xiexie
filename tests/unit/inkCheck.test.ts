import { describe, expect, it } from "vitest";
import { countsAs, markWith } from "../../src/features/practice/lib/mark";
import { NO_GOOGLE } from "../../src/features/practice/lib/handwriting";
import { askWhenIdle, assessInk, judgeIdle, judgeInk, type Assessment } from "../../src/features/practice/lib/inkCheck";
import type { Pt, Verdict } from "../../src/features/practice/lib/freehand";

const verdict = (v: Partial<Verdict> = {}): Verdict => ({
  ok: false, okAsFinal: false, rank: 2, score: 0.12, geom: 0.12, best: "大", bestScore: 0.12, rival: "大", rivalScore: 0.12,
  incomplete: false, finished: false, clean: false, ...v,
});
const BOTH = { lookalike: true, rescue: true };
const LOOKALIKE = { lookalike: true, rescue: false };
const RESCUE = { lookalike: false, rescue: true };
const strokes = (n: number): Pt[][] => Array.from({ length: n }, () => [[0, 0], [1, 1]] as Pt[]);

/** A stand-in checker: 太 has 4 strokes, 大 3, 犬 4. `finished` lists the characters the ink looks finished as. */
const checker = (v: Verdict, finished: string[] = []) => ({
  check: () => v,
  strokeCount: (c: string) => ({ 太: 4, 大: 3, 犬: 4 } as Record<string, number>)[c] ?? 0,
  looksFinished: (_: Pt[][], c: string) => finished.includes(c),
});

const assessment = (a: Partial<Assessment> = {}): Assessment => ({
  v: verdict(), fullCount: false, rivalFull: false, overshot: false, fullMiss: false, sendAs: "", ...a,
});

describe("assessInk", () => {
  it("doesn't count a pass as a miss of any kind", () => {
    const a = assessInk(checker(verdict({ ok: true })), strokes(6), "太", BOTH);
    expect(a).toMatchObject({ fullCount: true, overshot: false, fullMiss: false, sendAs: "" });
  });

  it("is an overshoot only two strokes past the character's count", () => {
    expect(assessInk(checker(verdict()), strokes(5), "太", NO_GOOGLE).overshot).toBe(false);
    expect(assessInk(checker(verdict()), strokes(6), "太", NO_GOOGLE).overshot).toBe(true);
  });

  it("sends a full-count miss to Google, but only with Google on", () => {
    expect(assessInk(checker(verdict()), strokes(4), "太", BOTH)).toMatchObject({ fullMiss: true, sendAs: "count" });
    expect(assessInk(checker(verdict()), strokes(4), "太", NO_GOOGLE)).toMatchObject({ fullMiss: true, sendAs: "" });
  });

  it("sends joined-up ink the checker judges finished as the target", () => {
    expect(assessInk(checker(verdict(), ["太"]), strokes(2), "太", BOTH)).toMatchObject({ fullMiss: true, sendAs: "shape" });
  });

  it("leaves short, unfinished ink alone", () => {
    expect(assessInk(checker(verdict()), strokes(2), "太", BOTH)).toMatchObject({ fullMiss: false, sendAs: "" });
  });

  it("sends a finished look-alike with at least the target's strokes, but not a smaller one that may be part of it", () => {
    expect(assessInk(checker(verdict({ best: "犬" }), ["犬"]), strokes(2), "太", BOTH).sendAs).toBe("rival");
    expect(assessInk(checker(verdict({ best: "大" }), ["大"]), strokes(2), "太", BOTH).sendAs).toBe("");
  });
});

describe("judgeInk", () => {
  it("passes what the checker accepts, keeping its clean mark", () => {
    expect(judgeInk(assessment({ v: verdict({ ok: true, clean: true }) }), null, "太", BOTH).outcome).toEqual({ kind: "pass", clean: true });
  });

  it("passes a miss Google reads as the target, never as clean", () => {
    const j = judgeInk(assessment({ overshot: true }), ["太", "犬"], "太", BOTH);
    expect(j).toMatchObject({ outcome: { kind: "pass", clean: false }, rescued: true });
  });

  it("waits while the ink hasn't overshot and nobody agrees on a look-alike", () => {
    expect(judgeInk(assessment(), ["犬"], "太", BOTH).outcome).toEqual({ kind: "wait" });
  });

  it("names a look-alike straight away when Google and the checker agree on it", () => {
    const j = judgeInk(assessment({ v: verdict({ best: "犬", bestScore: 0.12 }) }), ["犬"], "太", BOTH);
    expect(j).toMatchObject({ outcome: { kind: "rival", char: "犬" }, agreed: "犬" });
  });

  it("names a look-alike on an overshoot only when the ink fits it well", () => {
    expect(judgeInk(assessment({ overshot: true, v: verdict({ bestScore: 0.05 }) }), null, "太", BOTH).outcome).toEqual({ kind: "rival", char: "大" });
    expect(judgeInk(assessment({ overshot: true, v: verdict({ bestScore: 0.12 }) }), null, "太", BOTH).outcome).toEqual({ kind: "miss" });
  });
});

describe("countsAs, marking a character handed in once", () => {
  const handed = (v: Partial<Verdict>, more: Partial<Assessment> = {}) => countsAs(assessment({ v: verdict(v), fullCount: true, fullMiss: true, ...more }));
  it("takes the checker's pass", () => expect(handed({ ok: true })).toBe(true));
  it("takes ink only the completeness model doubts, as handing it in says it's finished", () => {
    expect(handed({ okAsFinal: true, incomplete: true }, { fullMiss: false })).toBe(true);
  });
  it("gives a near miss the benefit of the doubt", () => {
    expect(handed({ score: 0.13 })).toBe(true);
    expect(handed({ score: 0.14 })).toBe(false);
  });
  it("gives joined-up ink the same benefit, past the checker's own bar", () => {
    const joined = (score: number) => markWith({
      ...checker(verdict({ rank: 1, best: "太", score, bestScore: score })),
      looksFinished: (_: Pt[][], __: string, s: number, limit = 0.15) => s <= limit,
    }, strokes(3), "太");
    expect(joined(0.17)).toBe(true);
    expect(joined(0.19)).toBe(false);
  });
  it("doesn't for unfinished ink", () => {
    expect(handed({ score: 0.12 }, { fullMiss: false })).toBe(false);
    expect(handed({ score: 0.12, incomplete: true })).toBe(false);
  });
});

describe("judgeIdle", () => {
  it("names a shorter look-alike without clearing when Google and the checker agree", () => {
    const a = assessment({ fullCount: false, v: verdict({ best: "大", bestScore: 0.11 }) });
    expect(judgeIdle(a, ["大", "太"], "太", true, 3, BOTH)).toEqual({ kind: "rival", char: "大", clear: false });
  });

  it("names a shorter look-alike locally when it is a strong finished match", () => {
    const a = assessment({ fullCount: false, v: verdict({ best: "次", bestScore: 0.06 }) });
    expect(judgeIdle(a, null, "资", true, 6, BOTH)).toEqual({ kind: "rival", char: "次", clear: false });
  });

  it("clears when the learner stopped on a full-count wrong character", () => {
    const a = assessment({ fullCount: true, v: verdict({ best: "犬", bestScore: 0.06 }) });
    expect(judgeIdle(a, null, "太", true, 4, BOTH)).toEqual({ kind: "rival", char: "犬", clear: true });
  });

  it("clears joined-up ink of a wrong character with too many strokes to be part of this one", () => {
    const pause = (best: string) => {
      const a = assessInk(checker(verdict({ best, bestScore: 0.06 })), strokes(2), "太", NO_GOOGLE);
      return judgeIdle(a, null, "太", true, 2, NO_GOOGLE);
    };
    expect(pause("犬")).toEqual({ kind: "rival", char: "犬", clear: true });
    expect(pause("大")).toEqual({ kind: "rival", char: "大", clear: false });
  });

  it("does not nag on a lone first stroke of a multi-stroke character", () => {
    const a = assessment({ fullCount: false, v: verdict({ best: "一", bestScore: 0.03 }) });
    expect(judgeIdle(a, ["一"], "太", true, 1, BOTH)).toEqual({ kind: "wait" });
  });

  it("does not pass a stroke-short attempt via Google autocorrect", () => {
    const a = assessment({ fullCount: false, fullMiss: false, v: verdict({ ok: false, best: "大", bestScore: 0.12 }) });
    expect(judgeIdle(a, ["太"], "太", false, 3, BOTH)).toEqual({ kind: "wait" });
  });
});

describe("Google's uses, switched on separately", () => {
  const rival = verdict({ best: "犬", bestScore: 0.12 });
  const nearMiss = verdict({ best: "太", bestScore: 0.12 });

  it("doesn't pass what Google reads as the target with rescue off", () => {
    expect(judgeInk(assessment({ fullMiss: true }), ["太"], "太", LOOKALIKE)).toMatchObject({ outcome: { kind: "wait" }, rescued: false });
    expect(judgeIdle(assessment({ fullMiss: true }), ["太"], "太", false, 4, LOOKALIKE)).toEqual({ kind: "wait" });
    expect(judgeIdle(assessment({ fullMiss: true }), ["太"], "太", false, 4, RESCUE)).toEqual({ kind: "pass", clean: false });
  });

  it("names an agreed look-alike only with lookalike on", () => {
    const a = assessment({ v: rival, fullCount: true, fullMiss: true });
    expect(judgeInk(a, ["犬"], "太", LOOKALIKE).outcome).toEqual({ kind: "rival", char: "犬" });
    expect(judgeIdle(a, ["犬"], "太", false, 4, LOOKALIKE)).toEqual({ kind: "rival", char: "犬", clear: true });
    expect(judgeInk(a, ["犬"], "太", RESCUE).outcome).toEqual({ kind: "wait" });
    expect(judgeIdle(a, ["犬"], "太", false, 4, RESCUE)).toEqual({ kind: "wait" });
  });

  it("with rescue off, sends ink only when there is a look-alike to confirm", () => {
    expect(assessInk(checker(rival), strokes(4), "太", LOOKALIKE).sendAs).toBe("count");
    expect(assessInk(checker(nearMiss), strokes(4), "太", LOOKALIKE)).toMatchObject({ fullMiss: true, sendAs: "" });
    expect(assessInk(checker(nearMiss), strokes(4), "太", RESCUE).sendAs).toBe("count");
  });

  it("asks on a pause only for a use that is on", () => {
    const partial = assessment({ v: rival });
    expect(askWhenIdle(partial, "太", LOOKALIKE, 2)).toBe(true);
    expect(askWhenIdle(partial, "太", LOOKALIKE, 1)).toBe(false);
    expect(askWhenIdle(partial, "太", RESCUE, 2)).toBe(false);
    expect(askWhenIdle(assessment({ v: nearMiss, fullMiss: true }), "太", LOOKALIKE, 4)).toBe(false);
    expect(askWhenIdle(assessment({ v: nearMiss, fullMiss: true }), "太", RESCUE, 4)).toBe(true);
    expect(askWhenIdle(partial, "太", NO_GOOGLE, 4)).toBe(false);
  });
});
