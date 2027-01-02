import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { clockTime, timeOf, isFar, allRight, rightOf, dailyNumber, dateInChinese, levelName, levelOf, levelPoints, markOf, marksOf, type Attempt, type DailyResult, type Ink, type Point, bonusOpen, charsRight, rightLine, dailyKey, endOfDaily, matchOf, packInk, shareText, standingLine, standingOf, totals, upTo, TOP, timeLeft, marksFor, marksScore, scoreOf } from "../../src/lib/daily";
import { wordsFor } from "../../server/dailyWords";
import { useDailyStore } from "../../src/features/daily/stores/daily";
import { attemptFor } from "../../src/features/daily/attempt";
import { applyPatch, emptyCloud, freshSync, pushPatch, type CloudDoc } from "../../src/lib/sync";
import { DEFAULT_META } from "../../src/lib/srs";
import medians from "../../server/medians.json";
import words from "../../src/data/words.json";
import { type Env, onRequestGet, onRequestPost } from "../../functions/api/daily";

vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2027-06-15T04:00:00Z") });

const DATA: Record<string, { medians: Ink }> = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const asInk = (c: string): Ink => packInk(DATA[c].medians.map(s => s.map(([x, y]): Point => [x / 3, (900 - y) / 3])), 341);
const WORDS = ["牛奶", "礼物", "冰箱", "提醒", "距离", "翠绿"];
const wrote = (w: string, more: Partial<Attempt> = {}): Attempt => ({ ink: [...w].map(asInk), wrong: [], skipped: false, ...more });
const day = dailyKey();
const SKIP: Attempt = { ink: [], wrong: [], skipped: true };

describe("daily rules", () => {
  it("changes day at midnight in Singapore", () => {
    expect(dailyKey(Date.parse("2026-12-24T15:59:59Z"))).toBe("2026-12-24");
    expect(dailyKey(Date.parse("2026-12-24T16:00:00Z"))).toBe("2026-12-25");
    expect(endOfDaily("2026-12-24")).toBe(Date.parse("2026-12-24T16:00:00Z"));
  });
  it("writes the date as a class would", () => expect(dateInChinese("2026-12-30")).toEqual(["12月\u200930日", "星期三"]));
  it("turns closeness into a percentage", () => {
    expect(matchOf(0)).toBe(100);
    expect(matchOf(0.05)).toBeGreaterThanOrEqual(90);
    expect(matchOf(0.08)).toBeGreaterThan(70);
    expect(matchOf(0.0664)).toBe(100);   // as neat as real handwriting gets
    expect(matchOf(0.138)).toBe(50);     // where right begins hasn't moved
    expect(matchOf(0.111)).toBe(73);     // plain, readable writing (70 before the lift)
    expect(matchOf(0.5)).toBe(0);
    expect(matchOf(Infinity)).toBe(0);
  });
  it("makes a word right exactly when every character is ticked, however messy", () => {
    for (const [matches, wrong] of [[[36, 40], []], [[100, 100], [1]], [[100, 34], []]]) {
      const a = { wrong, skipped: false };
      expect(allRight(matches, a)).toBe(matches[1] === 40);
    }
    expect(allRight([], { wrong: [], skipped: true })).toBe(false);
  });
  it("gives nothing for ink that is hardly the character", () => {
    expect(isFar(34)).toBe(true);
    expect(isFar(35)).toBe(false);
    expect(allRight([100, 34], { wrong: [], skipped: false })).toBe(false);
  });
  it("opens the bonus once every one of the five has a right character", () => {
    const half = [true, false], none = [false, false];
    expect(bonusOpen(Array(5).fill(half))).toBe(true);
    expect(bonusOpen(Array(4).fill(half))).toBe(false);
    expect(bonusOpen([...Array(4).fill([true, true]), none])).toBe(false);
    expect(bonusOpen([...Array(4).fill([true, true]), []])).toBe(false);   // skipped
  });
  it("tells which characters are right", () => {
    expect(charsRight([90, 90, 20], { wrong: [1], skipped: false })).toEqual([true, false, false]);
    expect(charsRight([], { wrong: [], skipped: true })).toEqual([]);
  });
  it("counts characters over the five words, and words in an older result", () => {
    const r = { words: [35, 82, 48, 37, 10], bonus: 90, right: [false, true, false, false, false, true] };
    const chars = [[true, false], [true, true], [true, false], [false, true], [false, false], [true, true]];
    expect(rightLine({ ...r, chars })).toBe("5 of 10 characters right");
    expect(rightLine(upTo({ ...r, chars }, 2))).toBe("3 of 10 characters right");
    expect(rightLine(r)).toBe("1 of 5 right");
  });
  it("keeps the bonus out of the match", () => {
    expect(totals([94, 92, 95, 86, 88, 84])).toEqual({ words: [94, 92, 95, 86, 88], match: 91, bonus: 84 });
    expect(totals([94, 92, 95, 86, 88]).bonus).toBeNull();
  });
  it("compares with everyone else", () => {
    const s = standingOf([{ points: 100, n: 3 }, { points: 300, n: 2 }, { points: 500, n: 1 }], 300);
    expect(s).toMatchObject({ total: 6, better: 60 });
    expect(Math.max(...s.bars)).toBe(100);
  });
  it("dares friends without giving the words away", () => {
    const r: DailyResult = { day: "2020-01-01", match: 23, points: 113, words: [81, 0, 42, 0, 0], bonus: null, standing: null };
    expect(shareText(r, "https://x.test/daily")).toBe("I reached Primary 2 in today's 听写 #1 ✍️\n🟩🟥🟨🟥🟥\nCan you beat me?\nhttps://x.test/daily");
    const all = shareText({ ...r, words: [90, 90, 90, 90, 90], bonus: 80 }, "");
    expect(all).toContain("I went beyond Primary 6 in");
    expect(all).toContain("🟩🟩🟩🟩🟩 密");
    expect(shareText({ ...r, words: [0, 42, 0, 0, 0] }, "")).toContain("I tried today's");
    expect(shareText({ ...r, words: [48, 90, 0, 0, 0], right: [false, true, false, false, false], chars: [[true, false], [true, true], ...Array(3).fill([false, false])] }, "")).toContain("🟨🟩🟥🟥🟥");
  });
  it("shares the time when there is one", () => {
    const r: DailyResult = { day, match: 90, points: 450, words: [90, 90, 90, 90, 90], bonus: 90, ms: 72900, standing: null };
    expect(shareText(r, "")).toContain("🟩🟩🟩🟩🟩 密 ⏱️ 1:12\n");
  });
  it("adds up the time on the five words, not the sixth or a skip", () => {
    expect(timeOf([9000, null, 14000, undefined, 1000, 50000])).toBe(24000);
    expect(timeOf([null, null, null, null, null])).toBeNull();
    expect(timeOf([])).toBeNull();
    expect([0, 9999, 72000, 600000].map(clockTime)).toEqual(["0:00", "0:09", "1:12", "10:00"]);
  });
  it("puts a standing into words", () => {
    const s = { bars: [] };
    expect(standingLine({ ...s, better: 100 })).toBe("Better than everyone so far");
    expect(standingLine({ ...s, better: 70 })).toBe("Better than 70% of players");
    expect(standingLine({ ...s, better: 2 })).toBe("Better than 2% of players");
  });
});

describe("marks by character", () => {
  const ink = [[[[0, 0]]], [[[0, 0]]]] as Ink[], a = (marks: number[] | undefined, wrong: number[] = []) => ({ ink, wrong, marks, skipped: false });
  const score = (marks: number[] | undefined, wrong: number[] = [], matches = [90, 90]) => scoreOf(matches, a(marks, wrong));
  it("averages what each character earned", () => {
    expect(score([94, 88])).toBe(91);
    expect(score([92, 60], [1])).toBe(76);
    expect(score([90, 0], [1])).toBe(45);
    expect(scoreOf([], SKIP)).toBe(0);
  });
  it("has no minimum for a right word, but keeps a wrong one below what an app that hasn't updated takes as right", () => {
    expect(score([66, 64])).toBe(65);
    expect(score([100, 60], [1])).toBe(79);
    expect(marksScore([100, 100, 60], false)).toBe(79);
  });
  it("tells right from wrong apart from the score, and by the score in older results", () => {
    const r = { words: [66, 79, 0, 0, 0], bonus: null };
    expect(rightOf({ ...r, right: [true, false, false, false, false] })).toEqual([true, false, false, false, false]);
    expect(rightOf({ ...r, words: [80, 79] })).toEqual([true, false]);
  });
  it("counts messy words towards the level, the secret word and the squares shared", () => {
    const r = { day, words: [66, 79, 70, 65, 72], bonus: 64, right: [true, false, true, true, true, true], match: 70, points: 416, standing: null };
    expect(levelOf({ ...r, right: Array(6).fill(true) })).toBe(TOP);
    expect(levelOf(r)).toBe(6);   // one of the five isn't right
    expect(levelOf({ ...r, bonus: null, right: r.right.slice(0, 5) })).toBe(5);
    expect(Array.from({ length: 7 }, (_, n) => levelOf(upTo(r, n)))).toEqual([1, 2, 2, 3, 4, 5, 6]);
    expect(shareText(r, "")).toContain("🟩🟨🟩🟩🟩 密");
  });
  it("holds what the app claims to what the ink allows", () => {
    expect(marksFor([90, 90], a([999, 100], [1]))).toEqual([100, 60]);
    expect(marksFor([90, 90], a([-5, -5], [1]))).toEqual([0, 0]);
    expect(marksFor([10, 90], a([100, 90]))).toEqual([40, 90]);   // hardly the character, whatever it says
    expect(marksFor([90, 90], { ...a([90, 90]), ink: [[], ink[1]] })).toEqual([0, 90]);
  });
  it("marks a round from an app that hasn't updated yet", () => {
    expect(marksFor([100, 40], a(undefined))).toEqual([100, 80]);
    expect(marksFor([100, 100], a(undefined, [1]))).toEqual([100, 0]);
  });
  it("shows a tick, a half tick or a cross", () => {
    expect(markOf(65, true, [true, true])).toBe("right");      // however messy
    expect(markOf(33, false, [true, false])).toBe("partly");   // one character right
    expect(markOf(20, false, [false, false])).toBe("partly");  // one nearly right, the other blank
    expect(markOf(10, false, [false, false])).toBe("wrong");
    expect(markOf(0, false, [])).toBe("wrong");                // skipped
    expect(marksOf({ words: [90, 45, 0, 79, 80], bonus: 12 })).toEqual(["right", "partly", "wrong", "partly", "right", "wrong"]);   // an older result
  });
});

describe("daily words", () => {
  const days = Array.from({ length: 800 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
  const of = (seed: string) => Promise.all(days.map(d => wordsFor(d, seed)));
  it("follow from the date and the seed", async () => {
    const [a, again, b] = await Promise.all([of("a"), of("a"), of("b")]);
    expect(a).toEqual(again);
    const levels = new Map(words.filter(w => w.l !== "biz").map(w => [w.w, w.l]));
    expect(a.every(six => six.map(w => levels.get(w.w)).join() === "p2,p3,p4,p5,p6,sec1")).toBe(true);
    expect(a.flat().filter(({ w, p }) => p.split(" ").length !== [...w].length)).toEqual([]);   // the button names each sound
    expect(a[60]).not.toEqual(a[61]);
    expect(a.filter((six, i) => six[5].w === b[i][5].w).length).toBeLessThan(20);
  });
  it("don't come back for months", async () => {
    const a = await of("a");
    for (let slot = 0; slot < 6; slot++) {
      const last = new Map<string, number>();
      let gap = Infinity;
      a.forEach((six, i) => { const { w } = six[slot]; gap = Math.min(gap, i - (last.get(w) ?? -Infinity)); last.set(w, i); });
      expect(gap).toBeGreaterThan(100);
    }
  });
  it("can be scored with the server's stroke data (if not: node scripts/daily-medians.mjs)", () => {
    const own = medians as Record<string, string>;
    for (const c of new Set(words.filter(w => [...w.w].length === 2).flatMap(w => [...w.w]))) {
      expect(own[c], c).toBe(DATA[c] && JSON.stringify(DATA[c].medians));
    }
  });
});

/** Just enough of D1 over an in-memory SQLite, with the real migration. */
function database(): Env["DB"] & { raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").sort()) raw.exec(readFileSync("migrations/" + f, "utf8"));
  const prepare = (sql: string, args: SQLInputValue[] = []): ReturnType<Env["DB"]["prepare"]> => ({
    bind: (...v) => prepare(sql, v as SQLInputValue[]),
    first: async <T>() => (raw.prepare(sql).get(...args) as T) ?? null,
    all: async <T>() => ({ results: raw.prepare(sql).all(...args) as T[] }),
    run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...args).changes) } }),
  });
  return { raw, prepare };
}

describe("daily server", () => {
  let env: Env & { DB: ReturnType<typeof database> };
  const me = "me".padEnd(20, "0");
  const send = async (attempts: unknown, player = me, on = day) => {
    const res = await onRequestPost({ env, request: new Request("http://x/api/daily", { method: "POST", body: JSON.stringify({ day: on, player, attempts }) }) });
    return { status: res.status, ...(await res.json()) as { result: DailyResult; error?: string } };
  };
  beforeEach(() => {
    env = { DB: database(), DAILY_MIN_PLAYERS: "3" };
    env.DB.raw.prepare("INSERT INTO daily VALUES (?, ?)").run(day, JSON.stringify(WORDS.map(w => ({ w, p: "", e: "" }))));
  });

  it("scores the ink itself, and keeps the first go", async () => {
    const first = await send(WORDS.map(w => wrote(w)));
    expect(first.result).toMatchObject({ match: 100, points: 600, bonus: 100, standing: null });
    const again = await send(WORDS.slice(0, 5).map(() => SKIP));
    expect(again.result.points).toBe(600);
    expect(env.DB.raw.prepare("SELECT SUM(n) AS n FROM tally").get()).toEqual({ n: 1 });
  });
  it("keeps the time on each word without scoring it, and does without it", async () => {
    const [a, , c, d, e] = WORDS;
    const { result } = await send([wrote(a, { ms: 9000.4 }), { ...SKIP, ms: 5000 }, wrote(c, { ms: -1 }), wrote(d, { ms: 1e12 }), wrote(e, { ms: "x" as unknown as number })]);
    expect(result.ms).toBe(9000);
    expect(result.points).toBe(371);
    expect(env.DB.raw.prepare("SELECT times FROM scores").get()).toEqual({ times: "[9000,null,null,null,null]" });
    expect((await send(WORDS.slice(0, 5).map(w => wrote(w)), "o".repeat(20))).result.ms).toBeNull();
  });
  it("gives little for the wrong character", async () => {
    const { result } = await send([wrote("礼物"), ...WORDS.slice(1, 5).map(w => wrote(w))]);
    expect(result.words[0]).toBeLessThan(50);
    expect(result.words[1]).toBe(100);
  });
  it("takes a word with one character left blank as wrong, but not one left blank altogether", async () => {
    const rest = WORDS.slice(1, 5).map(w => wrote(w)), [a, b] = [...WORDS[0]].map(asInk);
    for (const ink of [[[], b], [a, []]]) {   // blank even if the app didn't mark it wrong
      const { result } = await send([{ ink, wrong: [], skipped: false }, ...rest], (ink[0].length ? "f" : "s").repeat(20));
      expect(result.words).toEqual([50, 100, 100, 100, 100]);
      expect(result.right).toEqual([false, true, true, true, true]);
    }
    expect((await send([{ ink: [[], []], wrong: [0, 1], skipped: false }, ...rest])).error).toBe("bad-attempts");
  });
  it("refuses a bonus that wasn't earned, and nonsense", async () => {
    const five = WORDS.slice(0, 5).map(w => wrote(w));
    expect((await send([...five.slice(0, 4), wrote("距离", { wrong: [0, 1] }), wrote("翠绿")])).error).toBe("bad-attempts");
    expect((await send(five.slice(1))).error).toBe("bad-attempts");
    expect((await send([{ ink: [[["x"]]] }, ...five.slice(1)])).error).toBe("bad-attempts");
    expect((await send([null, ...five.slice(1)])).error).toBe("bad-attempts");
    expect((await send(five, "short")).error).toBe("bad-player");
    expect((await send(five, me, "2020-01-01")).status).toBe(410);
  });
  it("compares players once there are enough, without giving out ids or how many there are", async () => {
    await send(WORDS.map(w => wrote(w)), "a".repeat(20));
    await send([...WORDS.slice(0, 4).map(w => wrote(w)), SKIP], "b".repeat(20));
    const { result } = await send(WORDS.slice(0, 5).map(w => wrote(w)));
    expect(result.standing).toMatchObject({ better: 50 });
    expect(JSON.stringify(result)).not.toContain("a".repeat(20));
    expect(JSON.stringify(result)).not.toContain("total");
  });
  it("compares with the past month while today has few players, and with nobody until there are enough", async () => {
    const past = (ago: number, points: number, n: number) => env.DB.raw.prepare("INSERT INTO tally VALUES (?, ?, ?)").run(new Date(Date.parse(day) - ago * 86400000).toISOString().slice(0, 10), points, n);
    past(40, 100, 9);   // too long ago to count
    const five = WORDS.slice(0, 5).map(w => wrote(w));
    expect((await send(five)).result.standing).toBeNull();
    past(3, 300, 3); past(5, 600, 1);
    expect((await send(five)).result.standing).toMatchObject({ better: 75 });
  });
  it("takes each character's marks from the app, within limits", async () => {
    const rest = WORDS.slice(1, 5).map(w => wrote(w));
    expect((await send([wrote(WORDS[0], { wrong: [1], marks: [92, 60] }), ...rest])).result.words[0]).toBe(76);
    expect((await send([wrote(WORDS[0], { wrong: [1], marks: [500, 500] }), ...rest], "c".repeat(20))).result.words[0]).toBe(79);
    for (const marks of ["x", [1], [null, 90]]) expect((await send([{ ...wrote(WORDS[0]), marks }, ...rest], "d".repeat(20))).result.words[0]).toBe(100);
  });
  it("keeps which words were right apart from their scores, so messy ones can open the secret word", async () => {
    const messy = WORDS.map(w => wrote(w, { marks: [66, 64] }));
    const { result } = await send(messy);
    expect(result).toMatchObject({ words: [65, 65, 65, 65, 65], bonus: 65, points: 600, right: Array(6).fill(true) });
    expect(env.DB.raw.prepare("SELECT words, correct FROM scores").get()).toEqual({ words: "[65,65,65,65,65,65]", correct: JSON.stringify(Array(6).fill(true)) });
  });
  it("keeps which characters were right, and takes the secret word once each of the five has one", async () => {
    const half = WORDS.slice(0, 5).map(w => wrote(w, { marks: [90, 0], wrong: [1] })), secret = wrote(WORDS[5], { marks: [90, 90] });
    const { result } = await send([...half, secret]);
    const chars = [...Array(5).fill([true, false]), [true, true]];
    expect(result).toMatchObject({ words: [45, 45, 45, 45, 45], bonus: 90, right: [false, false, false, false, false, true], chars });
    expect(env.DB.raw.prepare("SELECT chars FROM scores").get()).toEqual({ chars: JSON.stringify(chars) });
    const missed = wrote(WORDS[4], { marks: [20, 20], wrong: [0, 1] });
    for (const last of [missed, SKIP]) expect((await send([...half.slice(0, 4), last, secret], "w".repeat(20))).error).toBe("bad-attempts");
    expect((await send([...half.slice(0, 4), SKIP], "w".repeat(20))).result.chars?.[4]).toEqual([false, false]);
  });
  it("still reads rounds saved before that, and ones an app that hasn't updated sends", async () => {
    env.DB.raw.prepare("INSERT INTO scores (day, player, points, words, at) VALUES (?, ?, 329, '[90,80,79,80,0]', 0)").run(day, me);
    const { result } = await send([], me).then(() => onRequestGet({ env, request: new Request("http://x/api/daily?player=" + me) })).then(r => r.json()) as { result: DailyResult };
    expect(rightOf(result)).toEqual([true, true, false, true, false]);
    // The 80-minimum app, and the one before it, which sent no marks.
    const old = [wrote(WORDS[0], { marks: [80, 84] }), wrote(WORDS[1], { marks: [100, 60], wrong: [1] }), wrote(WORDS[2]), SKIP, wrote(WORDS[4], { wrong: [0] })];
    const sent = (await send(old, "o".repeat(20))).result;
    expect(sent.right).toEqual([true, false, true, false, false]);
    expect(sent.words.map(n => n >= 80)).toEqual(sent.right);   // what those apps go by
  });
  describe("keeping the writing", () => {
    const post = (player: string) => onRequestPost({ env, request: new Request("http://x/api/daily", { method: "POST", body: JSON.stringify({ day, player, attempts: WORDS.slice(0, 5).map(w => wrote(w, { marks: [90, 90] })) }) }) });
    const kept = () => env.DB.raw.prepare("SELECT day, round FROM ink").all() as { day: string; round: string }[];
    it("happens once a round, without saying whose it is", async () => {
      await post(me); await post(me);
      const [row, ...more] = kept();
      expect(more).toEqual([]);
      expect(row.day).toBe(day);
      expect(row.round).not.toContain(me);
      expect(JSON.parse(row.round)[0]).toEqual({ ink: [...WORDS[0]].map(asInk), wrong: [], marks: [90, 90], score: 90 });
    });
    it("stops at so many a day, and never costs the player their result", async () => {
      for (let i = 0; i < 200; i++) env.DB.raw.prepare("INSERT INTO ink (day, round) VALUES (?, '')").run(day);
      expect((await post(me)).status).toBe(200);
      expect(kept()).toHaveLength(200);
      env.DB.raw.exec("DROP TABLE ink");
      expect((await post("q".repeat(20))).status).toBe(200);
    });
    it("is cleared after 90 days", async () => {
      const ago = (n: number) => new Date(Date.parse(day) - n * 86400000).toISOString().slice(0, 10);
      for (const n of [89, 90, 91]) env.DB.raw.prepare("INSERT INTO ink (day, round) VALUES (?, '')").run(ago(n));
      env.DB.raw.exec("DELETE FROM daily");
      env.DAILY_SEED = "a";
      await onRequestGet({ env, request: new Request("http://x/api/daily") });
      expect(kept().map(r => r.day)).toEqual([ago(89), ago(90)]);
    });
  });
  it("hands a guest's go to their account, unless the account has had one", async () => {
    const hand = async (player: string, was: string) => (await (await onRequestPost({ env, request: new Request("http://x/api/daily", { method: "POST", body: JSON.stringify({ day, player, was }) }) })).json()) as { result: DailyResult | null };
    const guest = "g".repeat(20), other = "h".repeat(20);
    await send(WORDS.slice(0, 5).map(w => wrote(w)), guest);
    expect((await hand(me, guest)).result?.points).toBe(429);
    expect((await send(WORDS.map(w => wrote(w)))).result.points).toBe(429);
    await send(WORDS.map(w => wrote(w)), other);
    expect((await hand(me, other)).result?.points).toBe(429);
  });
  it("answers the app's other addresses and nobody else's", async () => {
    env.DAILY_ORIGINS = "https://a.example https://b.example";
    const from = async (Origin: string) => (await onRequestGet({ env, request: { url: "http://x/api/daily", headers: new Headers({ Origin }) } as Request })).headers.get("Access-Control-Allow-Origin");
    expect(await from("https://b.example")).toBe("https://b.example");
    expect(await from("https://c.example")).toBeNull();
  });
  it("works out a new day from the seed, then keeps to those words", async () => {
    const get = async () => (await onRequestGet({ env, request: new Request("http://x/api/daily") })).json() as Promise<{ error?: string; daily?: { words: unknown[]; bonus: unknown } }>;
    env.DB.raw.exec("DELETE FROM daily");
    expect((await get()).error).toBe("no-daily");
    env.DAILY_SEED = "a";
    const first = await get();
    expect([...first.daily!.words, first.daily!.bonus]).toEqual(await wordsFor(day, "a"));
    env.DAILY_SEED = "b";
    expect(await get()).toEqual(first);
    expect(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM daily").get()).toEqual({ n: 1 });
  });
  it("gives today's words, and a returning player's result", async () => {
    const get = async (q = "") => (await onRequestGet({ env, request: new Request("http://x/api/daily" + q) })).json() as Promise<{ daily: { words: unknown[]; bonus: { w: string } }; result: DailyResult | null }>;
    expect(await get()).toMatchObject({ daily: { day, bonus: { w: "翠绿" } }, result: null });
    expect((await get()).daily.words).toHaveLength(5);
    await send(WORDS.slice(0, 5).map(w => wrote(w)));
    expect((await get("?player=" + me)).result?.points).toBe(429);
  });

  describe("one go each", () => {
    const five = WORDS.slice(0, 5).map(w => ({ ...wrote(w), score: 100 }));
    /** The app opened in a browser with this storage. */
    function open(storage: Map<string, string>) {
      vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); } });
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) => (init?.method === "POST" ? onRequestPost : onRequestGet)({ env, request: new Request("http://x" + url, init) }));
      setActivePinia(createPinia());
      return useDailyStore();
    }
    const play = async (d: ReturnType<typeof useDailyStore>) => { five.forEach(a => d.add(a)); d.passBonus(); return d.send(); };
    const players = () => env.DB.raw.prepare("SELECT COUNT(*) AS n FROM scores").get()!.n;

    it("offers the secret word once each of the five has a right character, whatever the scores", async () => {
      const d = open(new Map());
      await d.load();
      five.forEach(a => d.add({ ...a, score: 30, wrong: [1] }));
      expect(d.canBonus).toBe(true);
      d.saved.attempts[4].wrong = [0, 1];
      expect(d.canBonus).toBe(false);
    });
    it("holds in one browser after a reload, for a guest", async () => {
      const browser = new Map<string, string>();
      const d = open(browser);
      await d.load(); await play(d);
      const again = open(browser);
      await again.load();
      expect(again.done).toBe(true);
    });
    it("holds across an account's devices, and for a guest who then signs in", async () => {
      const phone = open(new Map());
      await phone.load(); await play(phone);
      await phone.playAs("jin");
      expect(phone.saved.claim).toBe(false);
      const laptop = open(new Map());
      await laptop.playAs("jin");
      expect(laptop.done).toBe(true);
      expect(laptop.saved.player).not.toContain("jin");
      expect(players()).toBe(1);
    });
    it("is noticed on a device that was already open", async () => {
      const a = open(new Map()), b = open(new Map());
      await a.playAs("jin"); await b.playAs("jin");
      await play(a);
      expect(b.done).toBe(false);
      await b.catchUp();
      expect(b.done).toBe(true);
    });
    describe("on an account's other devices", () => {
      let cloud: CloudDoc;
      beforeEach(() => { cloud = emptyCloud("e"); });
      /** A sync as the account store does it. */
      const sync = async (d: ReturnType<typeof useDailyStore>, uid = "jin") => {
        const mine = await d.copyFor(uid);
        cloud = applyPatch(cloud, pushPatch(new Map(), DEFAULT_META, { ...freshSync(), settingsAt: -1 }, cloud, mine), "e");
        if (mine) await d.take(uid, cloud.daily);
      };
      it("shows the week and today's writing", async () => {
        const phone = open(new Map());
        await phone.playAs("jin");
        const ago = (n: number) => new Date(Date.parse(day) - n * 86400000).toISOString().slice(0, 10);
        phone.saved.past = [{ day: ago(20), level: 7 }, { day: ago(2), level: 4 }];
        await play(phone); await sync(phone);
        const laptop = open(new Map());
        await laptop.playAs("jin");
        expect(attemptFor(laptop.saved.result!, laptop.saved.attempts, 0)).toBe("elsewhere");
        await sync(laptop);
        expect(attemptFor(laptop.saved.result!, laptop.saved.attempts, 0)).toMatchObject({ ink: five[0].ink });
        expect(laptop.saved.past).toEqual([{ day: ago(2), level: 4 }, { day, level: 6 }]);
        expect(cloud.daily!.days).not.toContain(ago(20));
      });
      it("comes back after signing out and in, and never mixes with a guest or someone else", async () => {
        const d = open(new Map());
        await d.playAs("jin"); await play(d);
        d.saved.past.unshift({ day: "2027-06-13", level: 5 });
        await sync(d);
        const kept = cloud.daily;
        await d.playAs(null);
        expect(await d.copyFor("jin")).toBeNull();
        await d.playAs("sam");
        expect(d.saved.past).toEqual([]);
        await d.take("jin", kept);
        expect(d.saved.past).toEqual([]);
        await d.playAs("jin"); await sync(d);
        expect(d.saved.past.map(p => p.level)).toEqual([5, 6]);
      });
      it("isn't taken from a copy that is broken or from another round", async () => {
        const phone = open(new Map()), laptop = open(new Map());
        await phone.playAs("jin"); await play(phone);
        await laptop.playAs("jin");
        for (const writing of ["{", "[1]", JSON.stringify(five.map(a => ({ ...a, score: 12 })))]) {
          await laptop.take("jin", { days: "", day, writing });
          expect(laptop.saved.attempts).toEqual([]);
        }
      });
    });
    it("isn't reset by signing out, but the next account on the device gets its own", async () => {
      const d = open(new Map());
      await d.playAs("jin"); await play(d);
      await d.playAs(null);
      expect(d.done).toBe(true);
      await d.playAs("sam");
      expect(d.done).toBe(false);
      await play(d);
      expect(players()).toBe(2);
    });
  });
});

describe("the day's level", () => {
  const level = (right: number[], bonus: number | null = null, score = 80) => levelName(levelOf({ words: [1, 2, 3, 4, 5].map(n => right.includes(n) ? score : 0), bonus }));
  it("is how far you got when the words are right in order", () => {
    expect([[1], [1, 2], [1, 2, 3], [1, 2, 3, 4], [1, 2, 3, 4, 5]].map(r => level(r))).toEqual([2, 3, 4, 5, 6].map(n => `Primary ${n}`));
  });
  it("gives a harder word more", () => {
    expect([level([2]), level([5]), level([1, 3, 5]), level([2, 3, 4, 5])]).toEqual(["Primary 2", "Primary 3", "Primary 4", "Primary 5"]);
  });
  it("isn't lowered by messy writing, and is Primary 1 for wrong or skipped words", () => {
    expect(levelName(levelOf({ words: [51, 51, 51, 51, 51], bonus: null, right: Array(5).fill(true) }))).toBe("Primary 6");
    expect(levelOf({ words: [0, 0, 0, 0, 0], bonus: null, right: Array(5).fill(false) })).toBe(1);
  });
  it("counts a third of a word partly right, whatever it scored", () => {
    const of = (words: number[], right: boolean[] = [], bonus: number | null = null) => levelOf({ words, bonus, right: words.concat(bonus ?? []).map((_, i) => !!right[i]) });
    expect(of([35, 82, 48, 37, 0], [false, true])).toBe(3);    // Primary 2 for the right word alone
    expect(of([20, 100, 20, 20, 0], [false, true])).toBe(3);
    expect(of([45, 45, 45, 45, 45])).toBe(3);
    expect(of([79, 79, 79, 79, 79])).toBe(3);                  // the most without a right word
    expect(of([45, 45, 45, 45, 45], [false, false, false, false, false, true], 90)).toBe(5);
    expect(of([90, 90, 90, 90, 79], [true, true, true, true, false, true], 90)).toBe(6);
  });
  it("compares players by the same points, so neatness puts nobody behind", () => {
    const of = (score: number, bonus: number | null) => levelPoints({ words: Array(5).fill(score), bonus, right: Array(6).fill(true) });
    expect([of(65, 65), of(100, 100), of(65, null), of(100, null)]).toEqual([600, 600, 429, 429]);
    expect(levelPoints({ words: [0, 0, 0, 0, 0], bonus: null })).toBe(0);
    expect(levelPoints({ words: [45, 0, 0, 0, 0], bonus: null })).toBe(10);
  });
  it("goes beyond Primary 6 only with the secret word", () => {
    expect(level([1, 2, 3, 4, 5], 85)).toBe("beyond Primary 6");
    expect(level([1, 2, 3, 4, 5], 40)).toBe("Primary 6");
  });
});

describe("a result read out word by word", () => {
  it("climbs from Primary 1 to the day's level", () => {
    const at = (r: { words: number[]; bonus: number | null }) => Array.from({ length: 7 }, (_, n) => levelOf(upTo(r, n)));
    expect(at({ words: [92, 88, 100, 0, 81], bonus: null })).toEqual([1, 2, 3, 4, 4, 5, 5]);
    expect(at({ words: [92, 88, 100, 90, 81], bonus: 84 })).toEqual([1, 2, 3, 4, 5, 6, TOP]);
  });
});

describe("looking back at a word", () => {
  const ink = [[[[0, 0]]], [[[0, 0]]]] as Ink[];
  const wrote2 = (score: number, more: Partial<Attempt> = {}) => ({ ink, wrong: [] as number[], skipped: false, score, ...more });
  const attempts = [wrote2(91, { marks: [94, 88] }), wrote2(35, { wrong: [1], marks: [94, 0] }), { ...SKIP, score: 0 }, wrote2(79, { wrong: [1], marks: [100, 60] }), wrote2(80)];
  const r: DailyResult = { day, match: 57, points: 285, words: [91, 35, 0, 79, 80], bonus: null, standing: null };
  const at = (i: number) => attemptFor(r, attempts, i);
  it("gives the writing and which characters are wrong", () => {
    expect(at(0)).toEqual({ ink, wrong: [] });
    expect(at(1)).toEqual({ ink, wrong: [1] });
    expect(at(2)).toBe("skipped");
  });
  it("doesn't show writing that isn't the round that counted", () => {
    expect(attemptFor(r, [], 0)).toBe("elsewhere");
    expect(attemptFor(r, attempts.slice(0, 3), 0)).toBe("elsewhere");
    expect(attemptFor({ ...r, words: [91, 35, 0, 79, 81] }, attempts, 0)).toBe("elsewhere");
  });
});

describe("the 听写 number", () => {
  it("goes up by one a day, and never below 1", () => {
    expect(dailyNumber("2026-12-31")).toBe(1);
    expect(dailyNumber("2027-01-01")).toBe(2);
    expect(dailyNumber("2027-01-14")).toBe(15);
    expect(dailyNumber("2026-12-01")).toBe(1);
  });
});

describe("timeLeft", () => {
  it("counts down to midnight in Singapore", () => {
    const midnight = Date.parse("2027-01-02T00:00:00+08:00");
    expect(timeLeft("2027-01-01", midnight - 312 * 60000)).toBe("5h 12m");
    expect(timeLeft("2027-01-01", midnight - 47.5 * 60000)).toBe("48m");
    expect(timeLeft("2027-01-01", midnight + 1)).toBe("0m");
  });
});
