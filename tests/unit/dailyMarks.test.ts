import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { isFar, matchOf, packInk, marksScore, type Ink, type Point } from "../../src/lib/daily";
import { closeness, passesCloseness } from "../../src/features/practice/lib/closeness";
import { readFreehandModel } from "../fixtures/freehandModel";

const DATA: Record<string, { medians: Ink }> = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const model = readFreehandModel("simd128");
vi.mock("../../src/lib/chardata", () => ({ charData: () => DATA }));
vi.mock("../../src/lib/freehandModel", () => ({ freehandModel: () => model }));
const { markWord } = await import("../../src/features/practice/lib/daily/markWord");

const print = (c: string): Ink => packInk(DATA[c].medians.map(s => s.map(([x, y]): Point => [x, 900 - y])), 1024);
const score = (wrote: Ink[], word: string) => {
  const { marks, wrong } = markWord(wrote, [...word]);
  return marksScore(marks, !wrong.length);
};
const typed = (wrote: string, word: string) => score([...wrote].map(print), word);
const phone: { word: string; ink: Ink[] }[] = JSON.parse(readFileSync("tests/fixtures/phone-samples.json", "utf8")).attempts.toReversed();

// 电脑 from a phone, traced from a screenshot. The line under the dot of 脑 is an S.
const BENT: Ink[] = [[[[207,387],[236,428],[270,507],[333,608]],[[207,387],[338,327],[495,286],[653,282],[691,315],[691,372],[653,484],[608,590]],[[270,489],[360,462],[484,441],[619,446]],[[387,615],[450,613],[541,590],[626,577]],[[500,90],[486,101],[489,450],[489,653],[514,743],[574,773],[698,773],[755,721],[761,597]]],[[[243,209],[252,360],[252,597],[216,777]],[[273,277],[275,225],[320,191],[405,180],[432,225],[455,315],[489,495],[505,676],[505,806],[471,804],[396,727]],[[259,405],[297,365],[354,354],[426,351]],[[327,480],[342,489],[399,482],[446,462]],[[583,142],[624,153],[676,162]],[[563,300],[538,338],[541,405],[568,432],[613,432],[669,383],[748,322],[815,304],[849,306],[851,372],[831,439]],[[804,482],[766,486],[736,552],[691,662]],[[649,498],[748,574],[856,646]],[[563,577],[581,597],[581,653],[613,709],[680,732],[793,730],[860,676]],[[899,527],[869,552],[867,631],[883,721],[919,804]]]];

describe("marking a daily word", () => {
  it("gives perfect writing 100", () => expect(typed("太阳", "太阳")).toBe(100));
  it("gives a near miss something, and the wrong character nothing", () => {
    for (const [wrote, word] of [["大阳", "太阳"], ["眼晴", "眼睛"], ["末来", "未来"], ["心清", "心情"]]) expect(typed(wrote, word), wrote).toBe(70);
    expect(typed("流行", "旅行")).toBe(50);
    expect(typed("中国", "太阳")).toBe(0);
    expect(score([print("太"), []], "太阳")).toBe(50);
    expect(score([print("眼"), print("睛").slice(0, 5)], "眼睛")).toBe(60);
  });
  it("marks real phone writing close to what blind judges gave it", () => {
    expect(phone.map(p => score(p.ink, p.word))).toEqual([87, 83, 88, 83, 71, 81, 80, 90, 69, 81, 74, 83, 84, 71, 20, 40, 40, 80, 79, 77, 76]);
  });
  it("gives a loosely written wrong character nothing", () => {
    const traces: { target: string; wrote?: string; ink: Ink }[] = JSON.parse(readFileSync("tests/fixtures/phone-traces.json", "utf8")).traces;
    for (const [wrote, target] of ["认任", "流旅"]) {
      const { marks } = markWord([traces.find(t => t.target === target && t.wrote === wrote)!.ink], [target]);
      expect(marks, `${wrote} for ${target}`).toEqual([0]);
    }
  });
  it("is told apart from ink that is far off as surely by the server's quicker check", () => {
    for (const { word, ink } of phone) for (const asked of [...word, ..."大晴流国"]) for (const d of ink) {
      const ref = DATA[asked].medians;
      expect(passesCloseness(d, ref, cost => !isFar(matchOf(cost)))).toBe(!isFar(matchOf(closeness(d, ref))));
    }
  });
  it("takes marks off a character with a straight stroke drawn as an S, but still finds it right", () => {
    const { marks, wrong } = markWord(BENT, [..."电脑"]);
    expect(wrong).toEqual([]);
    expect(marks[1]).toBeLessThan(82);
    
  });
});
