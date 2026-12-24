import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import HanziWriter from "../../src/vendor/hanzi-writer.js";
import { MAX_LATER, MAX_POINTS, stallReporter } from "../../src/features/practice/lib/strictStall";
import type { Events, track } from "../../src/lib/analytics";
import type { QuizStroke } from "../../src/lib/writer";

type XY = { x: number; y: number };
type Props = Events["practice_strict_stall"] & Partial<Events["practice_strict_stall_ended"]>;
type Sent = { event: string; props: Props };
const DATA = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const { Quiz, parseCharData, getStrokeEnding } = HanziWriter.internals;
const WRONG: XY[] = [{ x: 500, y: 700 }, { x: 500, y: 400 }, { x: 500, y: 100 }];   // a 竖, never right in 三
const ACROSS: XY[] = [{ x: 300, y: 500 }, { x: 700, y: 500 }];                        // a 横, never right in 小

/** The real quiz on `char`, reporting to a list of sent events, as PracticeView wires it. */
function setup(char: string) {
  const character = parseCharData(char, DATA[char]);
  const sent: Sent[] = [];
  const stall = stallReporter(((event: string, props: Props) => { sent.push({ event, props: structuredClone(props) }); }) as typeof track, {
    character: char, leniency: 1.25, padSize: 320, build: "abc1234", countsProgress: false,
    help: () => ({ hint_count: 0, was_revealed: false }),
  });
  const quiz = new Quiz(character, { state: { character: { outline: { opacity: 0 } } }, run: () => Promise.resolve() }, { convertExternalPoint: (p: XY) => p });
  quiz.startQuiz({
    leniency: 1.25, showHintAfterMisses: 3, highlightColor: "#aaaaaa", quizStartStrokeNum: 0,
    onMistake: (d: QuizStroke) => stall.miss(d, false), onCorrectStroke: (d: QuizStroke) => stall.hit(d, false),
  });
  const draw = (points: XY[], times = 1) => {
    for (let i = 0; i < times; i++) {
      quiz.startUserStroke(points[0]);
      points.slice(1).forEach(p => quiz.continueUserStroke(p));
      quiz.endUserStroke();
    }
  };
  return { stall, sent, draw, right: (n: number): XY[] => character.strokes[n - 1].points, hookless: (n: number): XY[] => getStrokeEnding(character, n - 1).hookless.points };
}
const tries = (e: Sent) => e.props.attempts.map(a => a.try);

describe("strict mode stall reports", () => {
  it("sends nothing for one or two misses, put right or dropped", () => {
    const q = setup("三");
    q.draw(WRONG, 2); q.draw(q.right(1));
    q.draw(WRONG, 2); q.stall.drop();
    expect(q.sent).toEqual([]);
  });

  it("sends all three tries on the third miss, with the points as drawn", () => {
    const q = setup("三");
    q.draw(q.right(1)); q.draw(WRONG, 3);
    expect(q.sent).toHaveLength(1);
    expect(q.sent[0]).toMatchObject({ event: "practice_strict_stall", props: { character: "三", stroke: 2, stroke_count: 3, miss_count: 3, counts_progress: false } });
    expect(tries(q.sent[0])).toEqual([1, 2, 3]);
    expect(q.sent[0].props.attempts[0].points).toEqual(WRONG.map(p => [p.x, p.y]));
  });

  it("ten misses in a row then a right one: two events, no try lost or repeated", () => {
    const q = setup("三");
    q.draw(WRONG, 10);
    expect(q.sent).toHaveLength(1);
    q.draw(q.right(1));
    expect(q.sent).toHaveLength(2);
    expect(q.sent[1]).toMatchObject({ event: "practice_strict_stall_ended", props: { stroke: 1, miss_count: 10, outcome: "matched", accepted: { try: 11 } } });
    expect(tries(q.sent[1])).toEqual([4, 5, 6, 7, 8, 9, 10]);
  });

  it("keeps only the latest tries of an endless run", () => {
    const q = setup("三");
    q.draw(WRONG, 40); q.stall.drop();
    expect(q.sent).toHaveLength(2);
    expect(q.sent[1].props).toMatchObject({ outcome: "dropped", miss_count: 40, accepted: null });
    expect(tries(q.sent[1])).toHaveLength(MAX_LATER);
    expect(tries(q.sent[1]).at(-1)).toBe(40);
  });

  it("reports a drop once, and each stalled stroke on its own", () => {
    const q = setup("三");
    q.draw(WRONG, 3); q.draw(q.right(1));
    q.draw(WRONG, 3); q.stall.drop(); q.stall.drop();
    expect(q.sent.map(e => [e.event, e.props.stroke])).toEqual([
      ["practice_strict_stall", 1], ["practice_strict_stall_ended", 1], ["practice_strict_stall", 2], ["practice_strict_stall_ended", 2],
    ]);
  });

  it("says when the stroke got through without its hook", () => {
    const q = setup("小");
    q.draw(ACROSS, 3); q.draw(q.hookless(1));
    expect(q.sent[1].props).toMatchObject({ outcome: "hook_forgiven", accepted: { missing_hook: "left" } });
  });

  it("thins a long scribble, keeping its ends and true length", () => {
    const q = setup("三");
    const scribble = Array.from({ length: 5000 }, (_, i) => ({ x: 500 + 300 * Math.sin(i / 9), y: 400 + 300 * Math.cos(i / 7) }));
    scribble.push({ x: 1, y: 2 });
    q.draw(scribble, 3);
    const a = q.sent[0].props.attempts[0];
    expect(a.point_count).toBe(5001);
    expect(a.points.length).toBeLessThanOrEqual(MAX_POINTS + 1);
    expect(a.points.at(-1)).toEqual([1, 2]);
  });
});
