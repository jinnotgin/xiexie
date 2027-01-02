import { describe, expect, it } from "vitest";
import type { Meta, ProgressRec, Word } from "../../src/types";
import { WORDS } from "../../src/data/words";
import {
  DAY, DEFAULT_META, INTERVALS, applyWritten, buildReview, buildSession, dueLabel, dueWords, gradeOf, migrateLevels,
  nextProgress, statusOf, streakLive, todayKey, weekKey, writtenThisWeek,
} from "../../src/lib/srs";

const word = (w: string, l = "p1"): Word => ({ w, p: "", e: "", l, id: w });
const NOW = new Date(2026, 9, 1, 12).getTime();
const seeded = (seed = 1) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

describe("words data", () => {
  it("gives business words their own id", () => {
    const biz = WORDS.filter(w => w.l === "biz");
    expect(biz.length).toBeGreaterThan(0);
    expect(biz.every(w => w.id === "biz:" + w.w)).toBe(true);
    expect(WORDS.filter(w => w.l !== "biz").every(w => w.id === w.w)).toBe(true);
  });
});

describe("nextProgress (Leitner boxes)", () => {
  it("starts a new word and moves it up a box on perfect", () => {
    const p = nextProgress(undefined, "人", "perfect", NOW);
    expect(p).toMatchObject({ id: "人", box: 1, seen: 1, perfect: 1, last: "perfect", due: NOW + INTERVALS[1] });
  });
  it("caps the box at 6", () => {
    const p = nextProgress({ id: "人", box: 6, due: 0, seen: 9, perfect: 9 }, "人", "perfect", NOW);
    expect(p.box).toBe(6);
    expect(p.due).toBe(NOW + 32 * DAY);
  });
  it("moves up a box on every second good, so good is slower than perfect but still gets there", () => {
    let p: ProgressRec | undefined;
    const boxes = Array.from({ length: 5 }, () => (p = nextProgress(p, "人", "good", NOW)).box);
    expect(boxes).toEqual([1, 1, 2, 2, 3]);
    expect(nextProgress({ id: "人", box: 1, due: 0, seen: 2, perfect: 0, half: true }, "人", "ok", NOW).half).toBeUndefined();
  });
  it("a first good keeps the box but at least 1, ok drops to 1, again drops to 0", () => {
    const prev: ProgressRec = { id: "人", box: 3, due: 0, seen: 3, perfect: 2 };
    expect(nextProgress(prev, "人", "good", NOW).box).toBe(3);
    expect(nextProgress({ ...prev, box: 0 }, "人", "good", NOW).box).toBe(1);
    expect(nextProgress(prev, "人", "ok", NOW).box).toBe(1);
    const again = nextProgress(prev, "人", "again", NOW);
    expect(again.box).toBe(0);
    expect(again.due).toBe(NOW);
  });
  it("does not mutate the previous record", () => {
    const prev: ProgressRec = { id: "人", box: 2, due: 0, seen: 2, perfect: 1 };
    nextProgress(prev, "人", "perfect", NOW);
    expect(prev).toEqual({ id: "人", box: 2, due: 0, seen: 2, perfect: 1 });
  });
});

describe("status and due words", () => {
  const progress = new Map<string, ProgressRec>([
    ["一", { id: "一", box: 4, due: NOW - 1, seen: 5, perfect: 5 }],
    ["二", { id: "二", box: 1, due: NOW + DAY, seen: 1, perfect: 1 }],
    ["三", { id: "三", box: 0, due: NOW - DAY, seen: 1, perfect: 0 }],
  ]);
  const words = [word("一"), word("二"), word("三"), word("四"), word("五", "p2")];
  it("classifies new / learning / mastered", () => {
    expect(statusOf(progress, "一")).toBe("mastered");
    expect(statusOf(progress, "二")).toBe("learning");
    expect(statusOf(progress, "四")).toBe("new");
  });
  it("masters a word only after two perfects beyond box 1", () => {
    const p = new Map<string, ProgressRec>();
    for (const g of ["good", "perfect"] as const) p.set("人", nextProgress(p.get("人"), "人", g, NOW));
    expect(statusOf(p, "人")).toBe("learning");
    p.set("人", nextProgress(p.get("人"), "人", "perfect", NOW));
    expect(statusOf(p, "人")).toBe("mastered");
  });
  it("lists only seen words whose due time has passed, whatever their level", () => {
    expect(dueWords(words, progress, NOW).map(w => w.w)).toEqual(["一", "三"]);
    const p2 = new Map([...progress, ["五", { id: "五", box: 1, due: NOW - 1, seen: 1, perfect: 1 }]] as [string, ProgressRec][]);
    expect(dueWords(words, p2, NOW).map(w => w.w)).toEqual(["一", "三", "五"]);
  });
});

describe("buildSession", () => {
  it("for a new learner picks the first 10 new words of the level", () => {
    const s = buildSession(WORDS, new Map(), ["p1"], 10, seeded());
    const firstTen = WORDS.filter(w => w.l === "p1").slice(0, 10).map(w => w.id).sort();
    expect(s.map(w => w.id).sort()).toEqual(firstTen);
  });
  const dueRecs = (ws: Word[]) => new Map<string, ProgressRec>(
    ws.map((w, i) => [w.id, { id: w.id, box: 1, due: NOW - (i + 1) * 1000, seen: 1, perfect: 0 }]));
  it("puts reviews first, up to 60% of the round, then new words", () => {
    const p1 = WORDS.filter(w => w.l === "p1");
    const progress = dueRecs(p1.slice(0, 8));
    const s = buildSession(WORDS, progress, ["p1"], 10, seeded(), NOW);
    expect(s).toHaveLength(10);
    // The 6 longest overdue are p1[7]..p1[2].
    expect(s.slice(0, 6).map(w => w.id).sort()).toEqual(p1.slice(2, 8).map(w => w.id).sort());
    expect(s.slice(6).every(w => !progress.has(w.id))).toBe(true);
  });
  it("leaves reviews from other levels out", () => {
    const p3 = WORDS.filter(w => w.l === "p3").slice(0, 3);
    const s = buildSession(WORDS, dueRecs(p3), ["p4"], 10, seeded(), NOW);
    expect(s).toHaveLength(10);
    expect(s.every(w => w.l === "p4")).toBe(true);
  });
  it("keeps room for new words however many reviews are due", () => {
    const p1 = WORDS.filter(w => w.l === "p1");
    const progress = new Map<string, ProgressRec>(
      p1.slice(0, 20).map((w, i) => [w.id, { id: w.id, box: 1, due: NOW - (i + 1) * 1000, seen: 1, perfect: 0 }]));
    const s = buildSession(WORDS, progress, ["p1"], 10, seeded(), NOW);
    expect(s).toHaveLength(10);
    expect(s.filter(w => progress.has(w.id))).toHaveLength(6);
  });
  it("fills up with the other due words when nothing is new", () => {
    const words = ["一", "二", "三", "四", "五"].map(w => word(w));
    expect(buildSession(words, dueRecs(words), ["p1"], 5, seeded(), NOW)).toHaveLength(5);
  });
  it("offers other new words after a skip without changing the saved record", () => {
    const words = [word("一"), word("二"), word("三")];
    const progress = new Map<string, ProgressRec>();
    const skipped = new Set(["一", "二"]);
    expect(buildSession(words, progress, ["p1"], 1, seeded(), NOW, skipped)).toEqual([words[2]]);
    expect(buildSession(words, progress, ["p1"], 1, seeded(), NOW)).toEqual([words[0]]);
  });
  it("defers skipped reviews behind other due words", () => {
    const words = [word("一"), word("二"), word("三"), word("四")];
    const progress = dueRecs(words.slice(0, 3));
    const skipped = new Set(["三"]);
    const list = buildSession(words, progress, ["p1"], 2, seeded(), NOW, skipped);
    expect(list.map(w => w.id).sort()).toEqual(["一", "二"]);
    expect(buildSession(words, progress, ["p1"], 4, seeded(), NOW, skipped)).toContainEqual(words[2]);
  });
  it("fills from already-seen words when nothing is new", () => {
    const words = [word("一"), word("二")];
    const progress = new Map<string, ProgressRec>(words.map(w => [w.id, { id: w.id, box: 2, due: NOW + DAY, seen: 1, perfect: 1 }]));
    expect(buildSession(words, progress, ["p1"], 10, seeded(), NOW)).toHaveLength(2);
  });
});

describe("buildReview", () => {
  const due = (ws: Word[]) => new Map<string, ProgressRec>(
    ws.map((w, i) => [w.id, { id: w.id, box: 1, due: NOW - (i + 1) * 1000, seen: 1, perfect: 0 }]));
  it("takes the longest overdue from every level, and nothing that isn't due", () => {
    const words = [word("一"), word("二", "s4"), word("三", "biz"), word("四")];
    const progress = due(words.slice(0, 3));
    expect(buildReview(words, progress, 10, seeded(), NOW).map(w => w.w).sort()).toEqual(["一", "三", "二"]);
    expect(buildReview(words, progress, 2, seeded(), NOW).map(w => w.w).sort()).toEqual(["三", "二"]);
  });
  it("puts words just skipped last", () => {
    const words = [word("一"), word("二"), word("三")];
    expect(buildReview(words, due(words), 2, seeded(), NOW, new Set(["三"])).map(w => w.w).sort()).toEqual(["一", "二"]);
  });
  it("keeps the older review when two levels share a spelling", () => {
    const words = [word("一"), { ...word("一", "biz"), id: "biz:一" }, word("二")];
    expect(buildReview(words, due(words.slice(0, 2)), 10, seeded(), NOW).map(w => w.id)).toEqual(["biz:一"]);
  });
});

it("stops counting out a long review queue", () => {
  expect([1, 20, 21, 143].map(dueLabel)).toEqual(["1", "20", "20+", "20+"]);
});

describe("gradeOf", () => {
  const c = { word: word("你好"), mistakes: 0, hints: 0, shaky: 0, revealed: false, notes: [] as { ch: string; order: number; backwards: number }[] };
  it("grades perfect, good, ok and again", () => {
    expect(gradeOf(c)).toBe("perfect");
    expect(gradeOf({ ...c, notes: [{ ch: "你", order: 1, backwards: 0 }] })).toBe("good");
    expect(gradeOf({ ...c, mistakes: 4 })).toBe("good");      // up to 2 per character
    expect(gradeOf({ ...c, shaky: 1 })).toBe("good");         // freehand: only just passed, or started over
    expect(gradeOf({ ...c, mistakes: 5 })).toBe("ok");
    expect(gradeOf({ ...c, hints: 1 })).toBe("ok");
    expect(gradeOf({ ...c, revealed: true })).toBe("again");
  });
});

describe("streak and written count", () => {
  const fresh = (): Meta => ({ ...DEFAULT_META, levels: ["p1"] });
  it("starts a streak at 1 and counts characters", () => {
    const m = applyWritten(fresh(), word("你好"), NOW);
    expect(m).toMatchObject({ streak: 1, lastDay: todayKey(new Date(NOW)), written: 2 });
  });
  it("weeks start on Monday", () => {
    expect(weekKey(new Date(2026, 9, 1))).toBe("2026-09-28");   // Thursday
    expect(weekKey(new Date(2026, 8, 28))).toBe("2026-09-28");  // Monday itself
    expect(weekKey(new Date(2026, 9, 4))).toBe("2026-09-28");   // Sunday
    expect(weekKey(new Date(2027, 0, 1))).toBe("2026-12-28");   // across the year end
  });
  it("counts this week's characters, starting afresh each week, while the total keeps growing", () => {
    const m = applyWritten(applyWritten(fresh(), word("你好"), NOW), word("人"), NOW);
    expect(writtenThisWeek(m, NOW)).toBe(3);
    const nextWeek = NOW + 7 * DAY;
    expect(writtenThisWeek(m, nextWeek)).toBe(0);
    applyWritten(m, word("大"), nextWeek);
    expect(writtenThisWeek(m, nextWeek)).toBe(1);
    expect(m.written).toBe(4);
  });
  it("extends the streak on consecutive days, resets after a gap, and holds within a day", () => {
    const yesterday = { ...fresh(), streak: 4, lastDay: todayKey(new Date(NOW - DAY)) };
    expect(applyWritten(yesterday, word("人"), NOW).streak).toBe(5);
    const stale = { ...fresh(), streak: 4, lastDay: todayKey(new Date(NOW - 3 * DAY)) };
    expect(applyWritten(stale, word("人"), NOW).streak).toBe(1);
    const today = { ...fresh(), streak: 4, lastDay: todayKey(new Date(NOW)) };
    expect(applyWritten(today, word("人"), NOW).streak).toBe(4);
  });
  it("shows the streak only while it is alive", () => {
    expect(streakLive({ ...fresh(), lastDay: todayKey(new Date(NOW - DAY)) }, NOW)).toBe(true);
    expect(streakLive({ ...fresh(), lastDay: todayKey(new Date(NOW - 2 * DAY)) }, NOW)).toBe(false);
  });
});

describe("migrateLevels", () => {
  it("maps old ids, drops unknown ones and never returns empty", () => {
    expect(migrateLevels(["p12", "jc"])).toEqual(["p1", "p2", "biz"]);
    expect(migrateLevels(["p1", "p12"])).toEqual(["p1", "p2"]);
    expect(migrateLevels(["nope"])).toEqual(["p1"]);
  });
});
