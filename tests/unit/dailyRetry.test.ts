import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { dailyKey } from "../../src/lib/daily";
import { useDailyStore } from "../../src/features/daily/stores/daily";
import { onRequestGet } from "../../functions/api/daily";

const { track, trackError } = vi.hoisted(() => ({ track: vi.fn(), trackError: vi.fn() }));
vi.mock("../../src/lib/analytics", () => ({ track, trackError }));

const day = dailyKey(), word = { w: "牛奶", p: "niú nǎi", e: "milk" };
const json = (body: unknown, status = 200) => () => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
const WORDS = json({ daily: { day, words: Array(5).fill(word), bonus: word }, result: null });
const DONE = json({ result: { day, match: 0, points: 0, words: [0, 0, 0, 0, 0], bonus: null, standing: null } });
/** Cloudflare's page when a request takes too much CPU. */
const STOPPED = () => Promise.resolve(new Response('<span class="cf-error-code">1102</span>', { status: 503, headers: { "Content-Type": "text/html" } }));
const UNREADABLE = () => Promise.reject(new TypeError("Failed to fetch"));

describe("reaching the daily's server", () => {
  let answers: (() => Promise<Response>)[], asked: number;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal("navigator", { onLine: true });
    asked = 0;
    vi.stubGlobal("fetch", () => { asked++; return answers.shift()!(); });
    setActivePinia(createPinia());
    track.mockClear(); trackError.mockClear();
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const run = async <T>(p: Promise<T>) => { await vi.runAllTimersAsync(); return p; };
  async function played(...then: typeof answers) {
    answers = [WORDS, ...then];
    const d = useDailyStore();
    await run(d.load());
    asked = 0;
    return d;
  }
  const failures = () => track.mock.calls.filter(([e]) => e === "daily_request_failed").map(([, p]) => p);

  it("sends again by itself when the server is stopped, and reports it", async () => {
    const d = await played(STOPPED, UNREADABLE, DONE);
    expect(await run(d.send())).toBe("ok");
    expect(failures()).toMatchObject([
      { request: "send", try: 1, will_retry: true, reason: "refused", status: 503, code: "1102" },
      { request: "send", try: 2, will_retry: true, reason: "blocked", status: 0, code: "" },
    ]);
    expect(track).toHaveBeenCalledWith("daily_sent", expect.objectContaining({ tries: 3 }));
    expect(trackError).not.toHaveBeenCalled();
  });
  it("tries a character once while the player writes, and again with reports only when the round needs it", async () => {
    const OK = json({ ok: true }), MISSING = json({ error: "missing", missing: [[0, 0], [0, 1]] }, 409);
    const d = await played(STOPPED, MISSING, OK, STOPPED, OK, DONE);
    d.add({ ink: [[[[1, 1]]], [[[2, 2]]]], wrong: [], skipped: false, score: 100 });
    await vi.runAllTimersAsync();
    expect([asked, track.mock.calls.length]).toEqual([1, 0]);
    expect(await run(d.send())).toBe("ok");
    expect(asked).toBe(6);
    expect(failures()).toMatchObject([{ request: "mark", try: 1, will_retry: true, code: "1102" }]);   // not the 409, nor the ones that worked
    expect(trackError).not.toHaveBeenCalled();
  });
  it("gives up after three, with one error", async () => {
    const d = await played(STOPPED, STOPPED, STOPPED);
    expect(await run(d.send())).toBe("failed");
    expect(asked).toBe(3);
    expect(trackError.mock.calls.map(([e]) => e.message)).toEqual(["Daily send failed: refused 503 1102"]);
  });
  it("doesn't repeat what the server turned down, or a day that is over", async () => {
    const d = await played(json({ error: "bad-attempts" }, 400), json({ error: "day-over" }, 410));
    expect(await run(d.send())).toBe("failed");
    expect(trackError.mock.calls.map(([e]) => e.message)).toEqual(["Daily send failed: refused 400 bad-attempts"]);
    expect(await run(d.send())).toBe("late");
    expect(asked).toBe(2);
    expect(trackError).toHaveBeenCalledTimes(1);
  });
  it("doesn't keep a player waiting without a connection, or call it an error", async () => {
    const d = await played(UNREADABLE);
    vi.stubGlobal("navigator", { onLine: false });
    expect(await run(d.send())).toBe("failed");
    expect(asked).toBe(1);
    expect(failures()).toMatchObject([{ reason: "offline", will_retry: false }]);
    expect(trackError).not.toHaveBeenCalled();
  });
  it("tries again for the day's words too, instead of hiding the daily", async () => {
    answers = [STOPPED, WORDS];
    const d = useDailyStore();
    await run(d.load());
    expect(d.status).toBe("ready");
    answers = [STOPPED, STOPPED, STOPPED];
    setActivePinia(createPinia());
    const other = useDailyStore();
    await run(other.load());
    expect([other.status, other.unplugged]).toEqual(["offline", false]);
    track.mockClear(); trackError.mockClear();
    answers = [STOPPED];   // home keeps checking while it's open: once each time, without reporting the same trouble again
    await run(other.load());
    expect([track.mock.calls.length, trackError.mock.calls.length]).toEqual([0, 0]);
    answers = [STOPPED, WORDS];
    const again = other.reload();
    expect(other.status).toBe("loading");
    await run(again);
    expect(other.status).toBe("ready");
  });
  it("gets an answer it can read when the server breaks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const env = { DB: { prepare: () => { throw new Error("no database"); } }, DAILY_ORIGINS: "https://a.example" };
    const res = await onRequestGet({ env, request: { url: "http://x/api/daily", headers: new Headers({ Origin: "https://a.example" }) } as Request });
    expect([res.status, await res.json(), res.headers.get("Access-Control-Allow-Origin")]).toEqual([500, { error: "server-error" }, "https://a.example"]);
  });
});
