// Real finger writing, replayed through Daily's marking and Practice's check. CASIA is pen on paper,
// and has passed changes that turned away clear phone writing.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { readRelaxedModel } from "../fixtures/relaxedModel";
import { assessInk } from "../../src/features/practice/lib/inkCheck";
import { NO_GOOGLE } from "../../src/features/practice/lib/handwriting";
import { countsAs } from "../../src/features/practice/lib/mark";
import { makeChecker, type CharMedians, type Pt } from "../../src/features/practice/lib/relaxed";

const data: Record<string, CharMedians> = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const checker = makeChecker(data, readRelaxedModel());
const { attempts } = JSON.parse(readFileSync("tests/fixtures/phone-samples.json", "utf8")) as { attempts: { word: string; ink: Pt[][][] }[] };
const written = attempts.flatMap(a => [...a.word].map((ch, k) => ({ ch, ink: a.ink[k] }))).filter(r => r.ink?.length);

// 心 and 睛 traced from screenshots of clear writing that was marked wrong, in a 1000-wide box.
// 睛's stroke order can't be seen, so it is tried in the standard order too.
const XIN: Pt[][] = [
  [[195, 464], [157, 497], [118, 544]], [[272, 503], [293, 547], [325, 595], [393, 651], [482, 683], [615, 686], [719, 672], [772, 642], [775, 601], [689, 544]],
  [[482, 482], [527, 494], [580, 503]], [[817, 423], [858, 447], [899, 464]],
];
const JING: Pt[][] = [
  [[230, 198], [241, 423], [255, 694]], [[277, 135], [304, 101], [360, 101], [401, 164], [423, 333], [437, 705]],
  [[270, 356], [349, 322], [457, 306]], [[349, 459], [428, 423], [523, 414]], [[275, 694], [338, 689], [475, 649]],
  [[563, 137], [631, 104], [750, 99]], [[613, 232], [687, 209], [770, 205]], [[592, 74], [642, 176], [698, 300]], [[525, 333], [597, 315], [845, 304]],
  [[646, 430], [687, 367], [755, 360], [811, 457], [867, 604], [874, 723], [766, 723]], [[597, 514], [653, 468], [757, 464], [806, 480]],
  [[669, 592], [732, 554], [878, 547]], [[664, 491], [660, 604], [613, 833]],
];

describe("phone writing", () => {
  it("is marked right in Daily as often as before the completeness model", () => {
    expect(written.filter(r => countsAs(assessInk(checker, r.ink, r.ch, NO_GOOGLE))).length).toBeGreaterThanOrEqual(34);
  });

  it("isn't called unfinished in Practice when every stroke is there", () => {
    const whole = written.filter(r => r.ink.length >= data[r.ch].medians.length);
    expect(whole.filter(r => checker.check(r.ink, r.ch).incomplete)).toEqual([]);
  });

  it.each([["心", XIN], ["睛", JING], ["睛", [...JING.slice(0, 9), JING[12], ...JING.slice(9, 12)]]] as [string, Pt[][]][])("passes a clear %s", (ch, ink) => {
    expect(checker.check(ink, ch).ok).toBe(true);
    expect(checker.check(ink.slice(0, -1), ch).ok).toBe(false);
  });
});
