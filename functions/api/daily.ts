/* =========================================================
   The daily five's server: a Cloudflare Pages Function over D1.
     GET  /api/daily            today's words
     GET  /api/daily?player=id  the same, with that player's result so far
     POST /api/daily            by what it carries:
       char       one character's ink, marked and kept until the round is finished
       attempts   the finished round; replies with the player's result, or with the characters still `missing`
       was        hands today's go from a guest to the account they signed in to
   Everything is marked here from the ink, which is then dropped: only points are kept. A round can carry its ink too,
   for any character not sent before. Marking all of a round at once takes about 45 ms of CPU, past the free plan's 10,
   so the app sends characters one at a time (WHOLE_ROUND in src/features/daily/stores/daily.ts).
   ========================================================= */
import { wordsFor } from "../../server/dailyWords";
import { markOf } from "../../server/marking";
import {
  COUNT, bonusOpen, dailyKey, isInk, standingOf, timeOf, totals, wordScore,
  type DailyResult, type DailyWord, type Ink,
} from "../../src/lib/daily";

interface Statement { bind(...v: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<unknown> }
export interface Env {
  DB: { prepare(sql: string): Statement };
  /** Decides each day's words. Private, or anyone could work out the secret sixth. Without it there is no daily. */
  DAILY_SEED?: string;
  /** Rounds needed before anyone is compared. */
  DAILY_MIN_PLAYERS?: string;
  /** Other sites that may use this server, separated by spaces. */
  DAILY_ORIGINS?: string;
}
interface Context { request: Request; env: Env }

const MIN_PLAYERS = 20;
const RECENT_DAYS = 30;
const LATE_MS = 30 * 60000;     // a round begun before midnight can still be sent this long after
const MAX_BODY = 400_000;
const MAX_MS = 3_600_000;       // longest believable time on one word

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (error: string, status = 400) => json({ error }, status);

const isPlayer = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{16,40}$/.test(v);

/** Lets the app's other addresses read the reply. Their requests are kept simple, so browsers don't ask first. */
function shared({ request, env }: Context, res: Response): Response {
  const origin = request.headers.get("Origin");
  if (origin && env.DAILY_ORIGINS?.split(" ").includes(origin)) res.headers.set("Access-Control-Allow-Origin", origin);
  res.headers.set("Vary", "Origin");
  return res;
}
/** Answers even when something breaks, so the app can tell, and report it, instead of getting a page it can't read. */
async function answer(c: Context, how: (c: Context) => Promise<Response>): Promise<Response> {
  try { return shared(c, await how(c)); }
  catch (e) { console.error(e); return shared(c, refuse("server-error", 500)); }
}
export const onRequestGet = (c: Context) => answer(c, today);
export const onRequestPost = (c: Context) => answer(c, submit);

/** The last day read. Its words can't change, and every character sent needs them. */
let known: { db: Env["DB"]; day: string; words: DailyWord[] } | null = null;

/** A day's six words. The first visitor of the day saves them, so an update to the app can't change them mid-day. */
async function wordsOf(env: Env, day: string): Promise<DailyWord[] | null> {
  if (known?.db === env.DB && known.day === day) return known.words;
  const saved = () => env.DB.prepare("SELECT words FROM daily WHERE day = ?").bind(day).first<{ words: string }>();
  let row = await saved();
  if (!row && env.DAILY_SEED) {
    await env.DB.prepare("INSERT INTO daily (day, words) VALUES (?, ?) ON CONFLICT DO NOTHING")
      .bind(day, JSON.stringify(await wordsFor(day, env.DAILY_SEED))).run();
    row = await saved();
  }
  if (!row) return null;
  known = { db: env.DB, day, words: JSON.parse(row.words) };
  return known.words;
}

async function today({ request, env }: Context): Promise<Response> {
  const day = dailyKey();
  const all = await wordsOf(env, day);
  if (!all) return refuse("no-daily", 404);
  const player = new URL(request.url).searchParams.get("player");
  return reply(env, day, all, player);
}
async function reply(env: Env, day: string, all: DailyWord[], player: unknown) {
  return json({
    daily: { day, words: all.slice(0, COUNT), bonus: all[COUNT] },
    result: isPlayer(player) ? await resultFor(env, day, player) : null,
  });
}

async function submit({ request, env }: Context): Promise<Response> {
  const text = await request.text();
  if (text.length > MAX_BODY) return refuse("too-big", 413);
  let body: { day?: unknown; player?: unknown; attempts?: unknown; char?: unknown; was?: unknown };
  try { body = JSON.parse(text) ?? {}; } catch { return refuse("bad-json"); }
  const { day, player } = body;
  if (!isPlayer(player)) return refuse("bad-player");
  const now = Date.now();
  if (typeof day !== "string" || (day !== dailyKey(now) && day !== dailyKey(now - LATE_MS))) return refuse("day-over", 410);

  const words = await wordsOf(env, day);
  if (!words) return refuse("no-daily", 404);
  if (body.was !== undefined) {
    if (!isPlayer(body.was)) return refuse("bad-player");
    // Ignored if the account has already had its go on another device: the first one counts.
    await env.DB.prepare("UPDATE OR IGNORE scores SET player = ? WHERE day = ? AND player = ?").bind(player, day, body.was).run();
    return reply(env, day, words, player);
  }
  if (body.char !== undefined) return markChar(env, day, player, words, body.char);

  const attempts = readAttempts(body.attempts, words);
  if (!attempts) return refuse("bad-attempts");
  const row = await env.DB.prepare("SELECT marks FROM marks WHERE day = ? AND player = ?").bind(day, player).first<{ marks: string }>();
  const kept: Record<string, number> = row ? JSON.parse(row.marks) : {};
  const missing: [number, number][] = [];
  const all = attempts.map((a, i) => wordScore([...words[i].w].map((ch, k) => {
    const mark = kept[`${i}-${k}`] ?? (a.skipped ? 0 : a.ink && markOf(a.ink[k], ch));   // the first answer counts
    if (mark === undefined) missing.push([i, k]);
    return mark ?? 0;
  })));
  if (missing.length) return json({ error: "missing", missing }, 409);
  // A sixth word the app opened but these marks don't is left out, rather than losing the player their round.
  const scores = bonusOpen(all) ? all : all.slice(0, COUNT);
  const t = totals(scores);
  // Sending twice (a lost reply, a second tab) keeps the first score.
  await env.DB.prepare("INSERT INTO scores (day, player, points, words, at, times) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(day, player, t.points, JSON.stringify(scores), now, JSON.stringify(scores.map((_, i) => attempts[i].ms ?? null))).run();
  return json({ result: await resultFor(env, day, player) });
}

/** Marks one character. The first answer stays: sending it again, from any device, changes nothing. */
async function markChar(env: Env, day: string, player: string, words: DailyWord[], v: unknown): Promise<Response> {
  const { at, k, ink } = (v ?? {}) as { at?: unknown; k?: unknown; ink?: unknown };
  const ch = Number.isInteger(at) && Number.isInteger(k) && [...words[at as number]?.w ?? ""][k as number];
  if (!ch || !isInk(ink)) return refuse("bad-char");
  const key = `${at}-${k}`, mark = markOf(ink, ch);
  await env.DB.prepare("INSERT INTO marks (day, player, marks) VALUES (?1, ?2, json_object(?3, ?4)) ON CONFLICT DO UPDATE SET marks = json_insert(marks, '$.\"' || ?3 || '\"', ?4)")
    .bind(day, player, key, mark).run();
  return json({ ok: true });
}

/** A finished word: with its ink, or without when its characters were sent as they were written. */
interface Finished { ink?: Ink[]; skipped: boolean; ms?: number }

/** The attempts, if they are ones today's words could have. */
function readAttempts(v: unknown, words: DailyWord[]): Finished[] | null {
  if (!Array.isArray(v) || (v.length !== COUNT && v.length !== COUNT + 1)) return null;
  const out: Finished[] = [];
  for (const [i, a] of v.entries()) {
    const skipped = a?.skipped === true, ink = skipped ? undefined : a?.ink;
    if (!a || typeof a !== "object") return null;
    if (ink !== undefined) {
      if (!Array.isArray(ink) || ink.length !== [...words[i].w].length || !ink.every(isInk)) return null;
      if (!ink.some(d => d.length)) return null;   // one character can be left blank, not the whole word
    }
    // The time is the app's word for it, and missing from copies that haven't updated yet. It scores nothing.
    const ms = !skipped && Number.isFinite(a?.ms) && a.ms >= 0 && a.ms <= MAX_MS ? Math.round(a.ms) : undefined;
    out.push({ ink, skipped, ms });
  }
  return out;
}

async function resultFor(env: Env, day: string, player: string): Promise<DailyResult | null> {
  const mine = await env.DB.prepare("SELECT points, words, times FROM scores WHERE day = ? AND player = ?").bind(day, player).first<{ points: number; words: string; times: string | null }>();
  if (!mine) return null;
  const tally = await env.DB.prepare("SELECT points, n FROM tally WHERE day = ?").bind(day).all<{ points: number; n: number }>();
  const min = Number(env.DAILY_MIN_PLAYERS) || MIN_PLAYERS;
  let all = standingOf(tally.results, mine.points);
  if (all.total < min) {
    const since = new Date(Date.parse(day) - RECENT_DAYS * 86400000).toISOString().slice(0, 10);
    const month = await env.DB.prepare("SELECT points, SUM(n) AS n FROM tally WHERE day > ? AND day <= ? GROUP BY points").bind(since, day).all<{ points: number; n: number }>();
    all = standingOf(month.results, mine.points);
  }
  const { total, better, bars } = all;
  const { words, bonus, match } = totals(JSON.parse(mine.words));
  return { day, match, points: mine.points, words, bonus, ms: timeOf(JSON.parse(mine.times ?? "[]")), standing: total >= min ? { better, bars } : null };
}
