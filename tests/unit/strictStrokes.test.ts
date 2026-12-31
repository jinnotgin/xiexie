import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import HanziWriter from "../../src/vendor/hanzi-writer.js";
import type { QuizStroke } from "../../src/lib/writer";

type XY = { x: number; y: number };
const DATA = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const { Quiz, parseCharData, getStrokeEnding } = HanziWriter.internals;

/** A strict-mode quiz, set up as in PracticeView, waiting for stroke `n` (from 1) of `char`. */
function quizAt(char: string, n: number) {
  const character = parseCharData(char, DATA[char]);
  const misses: QuizStroke[] = [], hits: QuizStroke[] = [];
  const renderState = { state: { character: { outline: { opacity: 0 } } }, run: () => Promise.resolve() };
  const quiz = new Quiz(character, renderState, { convertExternalPoint: (p: XY) => p });
  quiz.startQuiz({
    leniency: 1.25, showHintAfterMisses: 3, highlightColor: "#aaaaaa", quizStartStrokeNum: n - 1,
    onMistake: (d: QuizStroke) => misses.push(d), onCorrectStroke: (d: QuizStroke) => hits.push(d),
  });
  const draw = (points: XY[]) => {
    const before = hits.length;
    quiz.startUserStroke(points[0]);
    points.slice(1).forEach(p => quiz.continueUserStroke(p));
    quiz.endUserStroke();
    return hits.length > before;
  };
  const full: XY[] = character.strokes[n - 1].points;
  return { draw, misses, hits, full, hookless: getStrokeEnding(character, n - 1)?.hookless.points as XY[] };
}
const at = (s: string): [string, number] => [s[0], Number(s.slice(1))];

/** The same line as a phone would send it, with a touch point every `step` font units. */
const sampled = (points: XY[], step: number): XY[] => points.flatMap((b, i) => {
  if (!i) return [b];
  const a = points[i - 1], n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step));
  return Array.from({ length: n }, (_, k) => ({ x: a.x + (b.x - a.x) * (k + 1) / n, y: a.y + (b.y - a.y) * (k + 1) / n }));
});
const SLOW = 6, FAST = 40;
/** The stroke with a slide of `by` font units off to one side at the end. */
const flicked = (points: XY[], by: number): XY[] => {
  const a = points[0], b = points[points.length - 1], len = Math.hypot(b.x - a.x, b.y - a.y);
  return [...points, { x: b.x + by * (b.y - a.y) / len, y: b.y - by * (b.x - a.x) / len }];
};

describe("strict mode small and crowded strokes", () => {
  // Long straight runs beside a stroke drawn earlier, and a tiny bent tick (初).
  it.each(["嫌11", "赚12", "歉8", "初4"].flatMap(s => [[s, SLOW], [s, FAST]] as const))("%s passes traced exactly, a point every %i units", (s, step) => {
    const q = quizAt(...at(s));
    expect(q.draw(sampled(q.full, step))).toBe(true);
  });

  // Short strokes, with the finger sliding 7 to 9px sideways as it lifts.
  it.each(([["服3", -28], ["膨11", 36], ["漆11", 36], ["漆11", -36]] as const).flatMap(([s, by]) => [[s, by, SLOW], [s, by, FAST]] as const))("%s passes with a flick of %i units at the end, a point every %i", (s, by, step) => {
    const q = quizAt(...at(s));
    expect(q.draw(sampled(flicked(q.full, by), step))).toBe(true);
  });

  it.each(["膨11", "漆11", "服3", "小3"])("%s is still refused backwards or drawn across", s => {
    const back = quizAt(...at(s)), across = quizAt(...at(s));
    expect(back.draw([...back.full].reverse())).toBe(false);
    const mid = across.full[Math.floor(across.full.length / 2)];
    expect(across.draw(sampled(across.full.map(p => ({ x: mid.x - (p.y - mid.y), y: mid.y + (p.x - mid.x) })), SLOW))).toBe(false);
  });

  it.each([["三", 2, 1], ["言", 3, 2], ["目", 4, 3]])("%s stroke %i is refused when stroke %i is retraced", (ch, n, earlier) => {
    const points: XY[] = DATA[ch].medians[earlier - 1].map(([x, y]: number[]) => ({ x, y }));
    expect(quizAt(ch, n).draw(sampled(points, SLOW))).toBe(false);
  });
});

describe("strict mode stroke endings", () => {
  // Closed boxes, tails sinking (看) or level (香, 西), and the tiny one on 口.
  it.each(["看6", "目2", "自3", "百4", "香7", "西3", "亩4", "吃2", "唱2", "跑2"])("%s passes without its brush tail", s => {
    const q = quizAt(...at(s));
    expect(q.draw(q.hookless)).toBe(true);
    expect(q.misses).toEqual([]);
  });

  it("看6 passes drawn as a plain 横折", () => {
    expect(quizAt("看", 6).draw([{ x: 430, y: 360 }, { x: 670, y: 395 }, { x: 680, y: 30 }])).toBe(true);
  });

  it("看6 still needs its turn", () => {
    const horizontal = quizAt("看", 6), vertical = quizAt("看", 6);
    expect(horizontal.draw([{ x: 430, y: 360 }, { x: 670, y: 395 }])).toBe(false);
    expect(vertical.draw([{ x: 670, y: 395 }, { x: 680, y: 30 }])).toBe(false);
  });

  // 抱, 跑, 剪 and 闺 have a stroke inside that could be taken for the bottom of a box.
  it.each([
    ["小1", "left"], ["水1", "left"], ["丁2", "left"], ["月2", "left"], ["同2", "left"], ["门3", "left"],
    ["抱5", "left"], ["跑9", "left"], ["剪5", "left"], ["闺3", "left"], ["掏5", "left"],
    ["心2", "up"], ["长3", "right"],
  ])("%s needs its hook, says so, and lets it go on the third try", (s, hook) => {
    const q = quizAt(...at(s));
    expect(q.draw(q.hookless)).toBe(false);
    expect(q.draw(q.hookless)).toBe(false);
    expect(q.misses.map(m => m.missingHook)).toEqual([hook, hook]);
    expect(q.draw(q.hookless)).toBe(true);
    expect(q.hits).toMatchObject([{ missingHook: hook, mistakesOnStroke: 2 }]);
  });

  it("does not blame the hook, or give in, when the stroke itself is wrong", () => {
    const q = quizAt("小", 1);
    for (let i = 0; i < 5; i++) expect(q.draw([{ x: 300, y: 500 }, { x: 700, y: 500 }])).toBe(false);
    expect(q.misses.every(m => !m.missingHook)).toBe(true);
  });

  it.each(["看6", "小1", "月2", "抱5", "心2", "长3"])("%s passes as printed, with nothing to correct", s => {
    const q = quizAt(...at(s));
    expect(q.draw(q.full)).toBe(true);
    expect(q.hits[0].missingHook).toBeUndefined();
  });
});

describe("strict mode gentle curves and brush lifts", () => {
  const long = [{ x: 166, y: 520 }, { x: 203, y: 522 }, { x: 284, y: 522 }, { x: 380, y: 532 },
    { x: 461, y: 545 }, { x: 534, y: 555 }, { x: 679, y: 560 }];

  it("题14 accepts the straighter 撇 traced from the phone", () => {
    expect(quizAt("题", 14).draw([{ x: 679, y: 539 }, { x: 664, y: 492 }, { x: 652, y: 389 },
      { x: 630, y: 279 }, { x: 590, y: 102 }])).toBe(true);
  });

  it.each([0, 9, 18])("题 accepts the short 横 rising %i units, then the long 横", rise => {
    const q = quizAt("题", 4);
    expect(q.draw([{ x: 296, y: 541 }, { x: 391, y: 541 + rise }])).toBe(true);
    expect(q.hits[0].isMisplaced).toBe(false);
    expect(q.draw(long)).toBe(true);
    expect(q.misses).toEqual([]);
  });

  it.each([20, 40, 60])("题4 accepts a straight 横 displaced by %i units", offset => {
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      for (const rise of [0, 9, 18]) {
        const x = 296 + offset * Math.cos(angle), y = 541 + offset * Math.sin(angle);
        const line = [{ x, y }, { x: x + 95, y: y + rise }];
        expect(quizAt("题", 4).draw(sampled(line, SLOW)), `direction ${i}, rise ${rise}`).toBe(true);
      }
    }
  });

  it("counts an overlong 横 along 题4 once and still requires 题5", () => {
    const q = quizAt("题", 4);
    expect(q.draw(long)).toBe(true);
    expect(q.hits[0].isMisplaced).toBe(true);
    expect(q.draw(long)).toBe(true);
    expect(q.hits.map(hit => hit.strokeNum)).toEqual([3, 4]);
  });

  it("still refuses a reversed or unfinished 撇 and the neighbouring 竖 in 拂", () => {
    const q = quizAt("题", 14);
    expect(q.draw([...q.full].reverse())).toBe(false);
    expect(q.draw(q.full.slice(0, 5))).toBe(false);
    const other = sampled(quizAt("拂", 8).full, SLOW);
    const target = quizAt("拂", 7);
    for (let i = 0; i < 3; i++) expect(target.draw(other)).toBe(false);
  });

  it.each(["宏3", "学5"])("%s still needs the hook of its 横钩", s => {
    const q = quizAt(...at(s));
    expect(q.draw(q.full.slice(0, 4))).toBe(false);
  });
});
