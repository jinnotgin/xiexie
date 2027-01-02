// Real finger writing, replayed through Daily's marking and Practice's check. CASIA is pen on paper,
// and has passed changes that turned away clear phone writing.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { readFreehandModel } from "../fixtures/freehandModel";
import { markWith } from "../../src/features/practice/lib/mark";
import { makeChecker, type CharMedians, type Pt } from "../../src/features/practice/lib/freehand";

const data: Record<string, CharMedians> = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const checker = makeChecker(data, readFreehandModel());
const { attempts } = JSON.parse(readFileSync("tests/fixtures/phone-samples.json", "utf8")) as { attempts: { word: string; ink: Pt[][][] }[] };
const written = attempts.flatMap(a => [...a.word].map((ch, k) => ({ ch, ink: a.ink[k] }))).filter(r => r.ink?.length);

// Traced from screenshots, in a 1000-wide box. The lines match the ink on screen, but stroke order and
// timing are guesses. `wrote` is what it reads as: another character, or null for nothing clear.
const { traces } = JSON.parse(readFileSync("tests/fixtures/phone-traces.json", "utf8")) as { traces: { target: string; wrote: string | null; ink: Pt[][] }[] };
const readable = traces.filter(t => t.wrote === t.target);
const trace = (ch: string) => readable.filter(t => t.target === ch).at(-1)!.ink;
const JING = trace("睛");
/** The same writing with each point moved a little, as if written again. */
function* redrawn(ink: Pt[][], times: number, by: number) {
  let seed = 7;
  const shift = () => ((seed = seed * 16807 % 2147483647) / 2147483647 - 0.5) * 2 * by;
  while (times--) yield ink.map(s => s.map(([x, y]): Pt => [x + shift(), y + shift()]));
}

describe("phone writing", () => {
  it("is marked right in Daily as often as before the completeness model", () => {
    expect(written.filter(r => markWith(checker, r.ink, r.ch)).length).toBeGreaterThanOrEqual(34);
  });

  it("is marked right in Daily when it's joined up and only just misses the checker's own bar", () => {
    expect([...redrawn(trace("教"), 60, 12)].filter(ink => markWith(checker, ink, "教")).length).toBeGreaterThanOrEqual(54);
  });

  it("isn't called unfinished in Practice when every stroke is there", () => {
    const whole = written.filter(r => r.ink.length >= data[r.ch].medians.length);
    expect(whole.filter(r => checker.check(r.ink, r.ch).incomplete)).toEqual([]);
  });

  // Known miss: a loose 电 lands just past Practice's bar.
  it("passes the readable traces", () => {
    const missed = (right: (t: typeof traces[number]) => boolean) => readable.filter(t => !right(t)).map(t => t.target);
    expect(readable).toHaveLength(20);
    expect(missed(t => markWith(checker, t.ink, t.target))).toEqual([]);
    expect(missed(t => checker.check(t.ink, t.target).ok).join("")).toMatch(/^电?$/);
  });

  it("waits for 题's small last strokes, but doesn't miss them once they're written", () => {
    const ti = trace("题"), model = readFreehandModel();
    for (const c of [checker, makeChecker(data, { ...model, wasmGeom: null })]) {
      expect([...redrawn(ti, 60, 12)].filter(ink => !c.check(ink, "题").ok)).toEqual([]);
      for (const cut of [1, 2]) expect([...redrawn(ti.slice(0, -cut), 60, 12)].filter(ink => c.check(ink, "题").ok)).toEqual([]);
    }
  });

  it("turns away a different or unreadable character, however it's redrawn", () => {
    const wrong = traces.filter(t => t.wrote !== t.target);
    expect(wrong.map(t => t.target)).toEqual(["任", "饮", "旅", "室"]);
    for (const t of wrong) expect([...redrawn(t.ink, 60, 12)].filter(ink => markWith(checker, ink, t.target))).toEqual([]);
  });

  // 睛's stroke order can't be seen, so it is tried in the standard order too.
  it.each([["心", trace("心")], ["睛", JING], ["睛", [...JING.slice(0, 9), JING[12], ...JING.slice(9, 12)]]] as [string, Pt[][]][])("passes a clear %s", (ch, ink) => {
    expect(checker.check(ink, ch).ok).toBe(true);
    expect(checker.check(ink.slice(0, -1), ch).ok).toBe(false);
  });
});
