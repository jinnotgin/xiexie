import { CURSIVE_ZI, XI, TA, YI, dense } from "../fixtures/freehand";
import { freehandHint } from "../../src/features/practice/lib/freehandHint";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { type CharMedians, type Pt, makeChecker } from "../../src/features/practice/lib/freehand";
import { ENGINES, readFreehandModel } from "../fixtures/freehandModel";

const DATA: Record<string, CharMedians> = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const MODEL = readFreehandModel();
const checker = makeChecker(DATA, MODEL);
const heuristicChecker = makeChecker(DATA);

// Reference medians as screen-space ink (y down), the way the InkPad records it.
const asInk = (meds: Pt[][]): Pt[][] => meds.map(s => s.map(([x, y]): Pt => [x / 3, (900 - y) / 3]));
// Joined-up writing: every stroke runs straight on into the next without lifting the pen.
const joined = (meds: Pt[][]): Pt[][] => [asInk(meds).flat()];

describe.each(ENGINES)("freehand checker on %s", engine => {
  const model = readFreehandModel(engine);
  const on = makeChecker(DATA, model);

  it("runs the engine asked for, and gives the same verdicts", () => {
    expect(model.wasmKind).toBe(engine);
    for (const char of ["字", "我", "你", "好", "学", "国"]) {
      const ink = asInk(DATA[char].medians);
      expect(on.check(ink, char).ok, char).toBe(true);
      expect(on.check(ink, char === "国" ? "字" : "国").ok, char).toBe(false);
    }
    expect(on.check(CURSIVE_ZI, "字").ok).toBe(true);
  });

  it("accepts a stroke joined on backwards after a turn, but not as a look-alike or unfinished", () => {
    const ink = YI.map(dense);
    expect(on.check(ink, "已")).toMatchObject({ ok: true, rank: 1, incomplete: false });
    for (const c of "己巳") expect(on.check(ink, c).ok, c).toBe(false);
    for (const stroke of ink) expect(on.check([stroke], "已").ok).toBe(false);
  });
});

describe("freehand checker", () => {
  it("accepts real cursive writing with joined strokes", () => {
    const v = checker.check(CURSIVE_ZI, "字");
    expect(v.ok).toBe(true);
    expect(v.rank).toBe(1);
  });

  it("does not accept the same ink as a look-alike", () => {
    expect(checker.check(CURSIVE_ZI, "交").ok).toBe(false);
    expect(checker.check(CURSIVE_ZI, "学").ok).toBe(false);
  });

  it("accepts neat stroke-by-stroke writing", () => {
    for (const c of "你好我们学字中国爱写") expect(checker.check(asInk(DATA[c].medians), c).ok, c).toBe(true);
  });

  it("accepts a whole character written without lifting the pen", () => {
    for (const c of "你我字是") expect(checker.check(joined(DATA[c].medians), c).ok, c).toBe(true);
  });

  it("ignores stroke order", () => {
    const { top, pie, inR, leftBottom, hengZhe } = XI;
    expect(checker.check([top, leftBottom, hengZhe, pie, inR], "西").ok).toBe(true);
    expect(checker.check([pie, inR, hengZhe, leftBottom, top], "西").ok).toBe(true);
    // a whole character's strokes reversed in order
    for (const c of "你我国写") expect(checker.check(asInk([...DATA[c].medians].reverse()), c).ok, c).toBe(true);
  });

  it("keeps a stroke's legs together when sorting handwriting into order", () => {
    // the 𡿨 of 女 splits at its corner; sorted as pieces, its legs fell either side of the 丿
    // and 他 won, unless 也 happened to be written in the usual order
    const { nv, pie, heng, hengZheGou, shu, shuWanGou, hook } = TA;
    for (const ye of [[hengZheGou, shu, shuWanGou, hook], [shuWanGou, hengZheGou, shu, hook], [shu, hook, shuWanGou, hengZheGou]]) {
      const v = checker.check([nv, pie, heng, ...ye].map(dense), "她");
      expect(v.ok).toBe(true);
      expect(v.rank).toBe(1);
    }
  });

  it("ignores stroke direction", () => {
    for (const c of "你我国写西") expect(checker.check(asInk(DATA[c].medians.map(s => [...s].reverse())), c).ok, c).toBe(true);
  });

  it("waits for the rest of the character", () => {
    // 宀 alone, and 亻 alone, are not yet 字 or 你
    expect(checker.check(asInk(DATA["字"].medians.slice(0, 3)), "字").ok).toBe(false);
    expect(checker.check(asInk(DATA["你"].medians.slice(0, 2)), "你").ok).toBe(false);
  });

  it("waits for the last stroke, even when nothing else fits better", () => {
    // each of these used to pass with its last stroke still to write
    for (const c of "的家因象石云昨全加共响苦") {
      const v = checker.check(asInk(DATA[c].medians.slice(0, -1)), c);
      expect(v.ok, c).toBe(false);
      expect(v.incomplete, c).toBe(true);
    }
  });

  it("marks a pass clean only with room to spare", () => {
    for (const c of "你好我们学字中国爱写") expect(checker.check(asInk(DATA[c].medians), c).clean, c).toBe(true);
    // passes, but only just ahead of 交: a near miss, not full marks
    const zi = checker.check(CURSIVE_ZI, "字");
    expect(zi.ok).toBe(true);
    expect(zi.clean).toBe(false);
  });

  it("tells finished joined-up writing from unfinished ink, whatever the stroke count", () => {
    const finished = (ink: Pt[][], c: string) => checker.looksFinished(ink, c, checker.check(ink, c).score);
    expect(finished(CURSIVE_ZI, "字")).toBe(true);
    for (const c of "你我字是国") expect(finished(joined(DATA[c].medians), c), c).toBe(true);
    // a stroke short, joined up or not: Google would read these as the character
    for (const c of "的家因象石云昨全加共响苦") {
      expect(finished(asInk(DATA[c].medians.slice(0, -1)), c), c).toBe(false);
      expect(finished(joined(DATA[c].medians.slice(0, -1)), c), c).toBe(false);
    }
    const zigzag: Pt[][] = [Array.from({ length: 20 }, (_, i): Pt => [i * 15, i % 2 ? 0 : 200])];
    expect(finished(zigzag, "字")).toBe(false);
  });

  it("rejects scribbles and empty ink", () => {
    const zigzag: Pt[][] = [Array.from({ length: 20 }, (_, i): Pt => [i * 15, i % 2 ? 0 : 200])];
    expect(checker.check(zigzag, "字").ok).toBe(false);
    expect(checker.check([], "字").ok).toBe(false);
    expect(checker.check(asInk(DATA["字"].medians), "not a character").ok).toBe(false);
  });

  it("knows each character's stroke count", () => {
    expect(checker.strokeCount("字")).toBe(6);
    expect(checker.strokeCount("not a character")).toBe(0);
  });
});

describe("freehand checker (heuristic fallback)", () => {
  it("accepts cursive and neat writing without the CNN model", () => {
    const zi = heuristicChecker.check(CURSIVE_ZI, "字");
    expect(zi.ok).toBe(true);
    expect(zi.rank).toBe(1);
    for (const c of "你好我们学字") expect(heuristicChecker.check(asInk(DATA[c].medians), c).ok, c).toBe(true);
  });

  it("rejects 因 missing its last stroke as incomplete", () => {
    const v = heuristicChecker.check(asInk(DATA["因"].medians.slice(0, -1)), "因");
    expect(v.ok).toBe(false);
    expect(v.incomplete).toBe(true);
  });
});

describe("freehand stroke hints", () => {
  const pad = (m: Pt[][]) => m.map(s => s.map(([x, y]): Pt => [21 + x / 4, 21 + (900 - y) / 4]));
  it.each([["你", 2], ["好", 3], ["林", 4], ["明", 4]] as const)("waits for the right side of %s", (ch, count) => {
    const m = DATA[ch].medians;
    const ink = pad(m.slice(0, count)).reverse().map(s => s.reverse());
    expect(freehandHint(ink, m, 298)).toEqual({ next: count, partial: true });
    expect(freehandHint(pad(m), m, 298).partial).toBe(false);
  });
  it("finds a gap even when the learner wrote later strokes first", () => {
    const m = DATA["好"].medians;
    expect(freehandHint(pad([m[2], m[0]]), m, 298).next).toBe(1);
  });
  it("starts at the first stroke for empty or unrelated ink", () => {
    const m = DATA["你"].medians;
    expect(freehandHint([], m, 298).next).toBe(0);
    expect(freehandHint([...pad([m[0]]), [[0, 0], [298, 0]]], m, 298).next).toBe(0);
  });
});
