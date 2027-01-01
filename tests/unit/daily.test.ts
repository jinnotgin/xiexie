import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { clockTime, timeOf, isFar, isRight, dailyNumber, dateInChinese, levelName, levelOf, type Attempt, type DailyResult, type Ink, type Point, bonusOpen, dailyKey, endOfDaily, matchOf, neatness, packInk, shareText, standingLine, standingOf, totals, upTo, TOP, wordScore } from "../../src/lib/daily";
import { wordsFor } from "../../server/dailyWords";
import { useDailyStore } from "../../src/features/daily/stores/daily";
import { markOf } from "../../server/marking";
import { markInk } from "../../src/features/practice/lib/mark";
import { makeChecker } from "../../src/features/practice/lib/relaxed";
import { readRelaxedModel } from "../fixtures/relaxedModel";
import medians from "../../server/medians.json";
import words from "../../src/data/words.json";
import { type Env, onRequestGet, onRequestPost } from "../../functions/api/daily";

const DATA: Record<string, { medians: Ink }> = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const asInk = (c: string): Ink => packInk(DATA[c].medians.map(s => s.map(([x, y]): Point => [x / 3, (900 - y) / 3])), 341);
const WORDS = ["牛奶", "礼物", "冰箱", "提醒", "距离", "翠绿"];
const wrote = (w: string, more: Partial<Attempt> = {}): Attempt => ({ ink: [...w].map(asInk), wrong: [], skipped: false, ...more });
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
  it("gives nothing for a wrong character or a skip", () => {
    expect(wordScore([90, 100], { wrong: [], skipped: false })).toBe(95);
    expect(wordScore([90, 100], { wrong: [0], skipped: false })).toBe(50);
    expect(wordScore([90, 100], { wrong: [], skipped: true })).toBe(0);
  });
  it("makes a word right exactly when every character is ticked, however messy", () => {
    expect(isRight(wordScore([36, 40], { wrong: [], skipped: false }))).toBe(true);
    expect(isRight(wordScore([100, 100], { wrong: [1], skipped: false }))).toBe(false);
    expect(wordScore([90, 60], { wrong: [], skipped: false })).toBe(75);
  });
  it("gives nothing for ink that is hardly the character", () => {
    expect(isFar(34)).toBe(true);
    expect(isFar(35)).toBe(false);
    expect(isRight(wordScore([100, 34], { wrong: [], skipped: false }))).toBe(false);
  });
  it("opens the bonus only when all five are right", () => {
    expect(bonusOpen([90, 80, 70, 60, 51])).toBe(true);
    expect(bonusOpen([90, 80, 70, 60])).toBe(false);
    expect(bonusOpen([90, 80, 70, 60, wordScore([100, 100], { wrong: [1], skipped: false })])).toBe(false);
  });
  it("keeps the bonus out of the match", () => {
    expect(totals([94, 92, 95, 86, 88, 84])).toEqual({ words: [94, 92, 95, 86, 88], match: 91, bonus: 84, points: 539 });
    expect(totals([94, 92, 95, 86, 88]).bonus).toBeNull();
  });
  it("compares with everyone else", () => {
    const s = standingOf([{ points: 100, n: 3 }, { points: 300, n: 2 }, { points: 500, n: 1 }], 300);
    expect(s).toMatchObject({ total: 6, better: 60 });
    expect(Math.max(...s.bars)).toBe(100);
  });
  it("dares friends without giving the words away", () => {
    const r: DailyResult = { day: "2020-01-01", match: 23, points: 113, words: [71, 0, 42, 0, 0], bonus: null, standing: null };
    expect(shareText(r, "https://x.test/daily")).toBe("I reached Primary 2 in today's 听写 #1 ✍️\n🟩🟥🟥🟥🟥\nCan you beat me?\nhttps://x.test/daily");
    const all = shareText({ ...r, words: [90, 90, 90, 90, 90], bonus: 80 }, "");
    expect(all).toContain("I went beyond Primary 6 in");
    expect(all).toContain("🟩🟩🟩🟩🟩 密");
    expect(shareText({ ...r, words: [0, 0, 42, 0, 0] }, "")).toContain("I tried today's");
  });
  it("shares the time when there is one", () => {
    const r: DailyResult = { day: "2027-01-01", match: 90, points: 450, words: [90, 90, 90, 90, 90], bonus: 90, ms: 72900, standing: null };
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
  it("can be marked with the server's stroke data, which has every character (if not: node scripts/daily-medians.mjs)", () => {
    const own = medians as Record<string, string>;
    expect(Object.keys(own).length).toBe(Object.keys(DATA).length);
    for (const c of Object.keys(DATA)) if (own[c] !== JSON.stringify(DATA[c].medians)) expect.fail(c);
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
    run: async () => raw.prepare(sql).run(...args),
  });
  return { raw, prepare };
}

describe("the server's marking", () => {
  const app = makeChecker(DATA, readRelaxedModel("rsimd"));
  const inApp = (ink: Ink, ch: string) => { const { right, match } = markInk(app, ink, ch); return right ? match : 0; };
  const PAIRS = Number(process.env.PAIRS) || 60;
  it("agrees with the app's (if not: node scripts/build-rust-wasm.mjs --server)", () => {
    const chars = [...new Set(words.filter(w => w.w.length === 2).filter((_, i, all) => i % Math.ceil(all.length / PAIRS) === 0).flatMap(w => [...w.w]))];
    let wrong = 0;
    chars.forEach((c, i) => {
      const ink = asInk(c), wobbly = ink.map(s => s.map(([x, y], n): Point => [x + 25 * Math.sin(n * 5 + i), y + 25 * Math.cos(n * 3 + i)]));
      for (const [d, as] of [[ink, c], [wobbly, c], [ink.slice(0, -1), c], [ink, chars[(i + 1) % chars.length]]] as const) {
        expect(markOf(d, as), `${c} as ${as}`).toBe(inApp(d, as));
        if (!markOf(d, as)) wrong++;
      }
    });
    expect(wrong).toBeGreaterThan(chars.length);   // the cut and mistaken ones: both sides of the line are compared
  }, 600000);
});

describe("daily server", () => {
  let env: Env & { DB: ReturnType<typeof database> };
  const day = dailyKey();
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
    expect(result.points).toBe(400);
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
      expect(result.words.map(isRight)).toEqual([false, true, true, true, true]);
    }
    expect((await send([{ ink: [[], []], wrong: [0, 1], skipped: false }, ...rest])).error).toBe("bad-attempts");
  });
  it("decides what is right itself, and leaves out a bonus that wasn't earned", async () => {
    const [a, b, c, d, e, f] = WORDS;
    const { result } = await send([wrote(a, { wrong: [0, 1] }), wrote(b), wrote(c), wrote(d), { ...wrote(d), wrong: [] }, wrote(f)]);
    expect(result).toMatchObject({ words: [100, 100, 100, 100, 0], bonus: null, points: 400 });
    expect((await send([a, b, c, d, e, f].map(w => wrote(w)), "e".repeat(20))).result.bonus).toBe(100);
  });
  describe("a character at a time", () => {
    const post = async (more: object, player = me) => {
      const res = await onRequestPost({ env, request: new Request("http://x/api/daily", { method: "POST", body: JSON.stringify({ day, player, ...more }) }) });
      return { status: res.status, ...(await res.json()) as { result?: DailyResult; error?: string; missing?: number[][] } };
    };
    const char = (at: number, k: number, ink: unknown = asInk([...WORDS[at]][k]), player = me) => post({ char: { at, k, ink } }, player);
    const done = { attempts: WORDS.slice(0, 5).map(() => ({ skipped: false, ms: 1000 })) };
    it("adds up to the same result, once every character is in", async () => {
      for (let at = 0; at < 5; at++) for (const k of [0, 1]) if (at !== 3 || k) expect((await char(at, k)).status).toBe(200);
      expect(await post(done)).toMatchObject({ status: 409, missing: [[3, 0]] });
      await char(3, 0);
      const { result } = await post(done);
      expect(result).toEqual((await send(WORDS.slice(0, 5).map(w => wrote(w, { ms: 1000 })), "w".repeat(20))).result);
      expect(result!.points).toBe(500);
    });
    it("keeps the first answer, even over ink sent with the round", async () => {
      await char(0, 0, []);
      await char(0, 0);
      await char(0, 1, asInk("水"));
      expect((await send(WORDS.slice(0, 5).map(w => wrote(w)))).result.words).toEqual([0, 100, 100, 100, 100]);
      await char(0, 0, undefined, "z".repeat(20));
      const { marks } = env.DB.raw.prepare("SELECT marks FROM marks WHERE player = ?").get("z".repeat(20))!;
      expect(JSON.parse(marks as string)).toEqual({ "0-0": 100 });
    });
    it("refuses nonsense", async () => {
      for (const [at, k, ink] of [[6, 0], [0, 2], ["x", 0], [0, "length"], [-1, 0], [0, 0, [[["x"]]]], [0, 0, null]] as [never, never, unknown][]) {
        expect((await post({ char: { at, k, ink: ink === undefined ? [] : ink } })).error).toBe("bad-char");
      }
      expect((await post({ char: null })).error).toBe("bad-char");
    });
  });
  it("refuses nonsense", async () => {
    const five = WORDS.slice(0, 5).map(w => wrote(w));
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
  it("hands a guest's go to their account, unless the account has had one", async () => {
    const hand = async (player: string, was: string) => (await (await onRequestPost({ env, request: new Request("http://x/api/daily", { method: "POST", body: JSON.stringify({ day, player, was }) }) })).json()) as { result: DailyResult | null };
    const guest = "g".repeat(20), other = "h".repeat(20);
    await send(WORDS.slice(0, 5).map(w => wrote(w)), guest);
    expect((await hand(me, guest)).result?.points).toBe(500);
    expect((await send(WORDS.map(w => wrote(w)))).result.points).toBe(500);
    await send(WORDS.map(w => wrote(w)), other);
    expect((await hand(me, other)).result?.points).toBe(500);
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
    expect((await get("?player=" + me)).result?.points).toBe(500);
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

    it("sends each character as its word is handed in, and at the end only what got lost", async () => {
      const d = open(new Map()), sent: string[] = [], real = fetch;
      let down = 0;
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
        const b = init?.body ? JSON.parse(init.body as string) : null;
        if (b) sent.push(b.char ? `${b.char.at}-${b.char.k}` : b.attempts.some((a: Attempt) => a.ink) ? "round with ink" : "round");
        return down-- > 0 ? Promise.reject(new Error("offline")) : real(url, init);
      });
      await d.load();
      d.add(five[0]);
      await vi.waitFor(() => expect(sent).toEqual(["0-0", "0-1"]));
      down = 1;   // the second word's first character gets lost, and the rest of that word waits
      five.slice(1).forEach(a => d.add(a));
      d.passBonus();
      expect(await d.send()).toBe("ok");
      expect(sent.slice(2)).toEqual(["1-0", "2-0", "2-1", "3-0", "3-1", "4-0", "4-1", "round", "1-0", "1-1", "round"]);
      expect(d.saved.result?.points).toBe(500);
    });
    it("can send the whole round at once instead", async () => {
      const d = open(new Map());
      await d.load();
      const real = fetch, bodies: string[] = [];
      vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
      five.forEach(a => d.add(a)); d.passBonus();
      expect(await d.send(true)).toBe("failed");
      vi.stubGlobal("fetch", (url: string, init?: RequestInit) => { bodies.push(init?.body as string); return real(url, init); });
      expect(await d.send(true)).toBe("ok");
      expect(bodies).toHaveLength(1);
      expect(d.saved.result?.points).toBe(500);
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
  const level = (right: number[], bonus: number | null = null, score = 70) => levelName(levelOf([1, 2, 3, 4, 5].map(n => right.includes(n) ? score : 0), bonus));
  it("is how far you got when the words are right in order", () => {
    expect([[1], [1, 2], [1, 2, 3], [1, 2, 3, 4], [1, 2, 3, 4, 5]].map(r => level(r))).toEqual([2, 3, 4, 5, 6].map(n => `Primary ${n}`));
  });
  it("gives a harder word more", () => {
    expect([level([2]), level([5]), level([1, 3, 5]), level([2, 3, 4, 5])]).toEqual(["Primary 2", "Primary 3", "Primary 4", "Primary 5"]);
  });
  it("isn't lowered by messy writing, and is Primary 1 for wrong or skipped words", () => {
    expect(level([1, 2, 3, 4, 5], null, 51)).toBe("Primary 6");
    expect(levelOf([50, 50, 50, 0, 0], null)).toBe(1);
  });
  it("has a place within it that comes from the neatness of the right words", () => {
    expect([neatness([0, 0, 42, 0, 0]), neatness([75, 0, 42, 0, 0]), neatness([100, 100, 100, 100, 100])]).toEqual([0, .5, 1]);
  });
  it("goes beyond Primary 6 only with the secret word", () => {
    expect(level([1, 2, 3, 4, 5], 75)).toBe("beyond Primary 6");
    expect(level([1, 2, 3, 4, 5], 40)).toBe("Primary 6");
  });
});

describe("a result read out word by word", () => {
  it("climbs from Primary 1 to the day's level", () => {
    const at = (r: { words: number[]; bonus: number | null }) => Array.from({ length: 7 }, (_, n) => { const s = upTo(r, n); return levelOf(s.words, s.bonus); });
    expect(at({ words: [92, 88, 100, 0, 81], bonus: null })).toEqual([1, 2, 3, 4, 4, 5, 5]);
    expect(at({ words: [92, 88, 100, 90, 81], bonus: 84 })).toEqual([1, 2, 3, 4, 5, 6, TOP]);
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
