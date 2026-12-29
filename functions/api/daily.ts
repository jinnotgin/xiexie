/* =========================================================
   The daily five's server: a Cloudflare Pages Function over D1.
     GET  /api/daily            today's words
     GET  /api/daily?player=id  the same, with that player's result so far
     POST /api/daily            one player's ink for the day; replies with their result
                                with `was` instead of ink: hands today's go from a guest to the account they signed in to
   Scores are worked out here from the ink, which is then dropped: only points are kept.
   ========================================================= */
import medians from "../../server/medians.json";
import { wordsFor } from "../../server/dailyWords";
import { closeness } from "../../src/features/practice/lib/relaxed";
import {
  COUNT, bonusOpen, dailyKey, isInk, matchOf, nameOf, standingOf, totals, wordScore,
  type Attempt, type BoardRow, type DailyResult, type DailyWord, type Ink,
} from "../../src/lib/daily";

interface Statement { bind(...v: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<unknown> }
export interface Env {
  DB: { prepare(sql: string): Statement; batch<T>(s: Statement[]): Promise<{ results: T[] }[]> };
  /** Decides each day's words. Private, or anyone could work out the secret sixth. Without it there is no daily. */
  DAILY_SEED?: string;
  /** Rounds needed before anyone is compared. */
  DAILY_MIN_PLAYERS?: string;
  /** Other sites that may use this server, separated by spaces. */
  DAILY_ORIGINS?: string;
}
interface Context { request: Request; env: Env }

const MIN_PLAYERS = 20;
const TOP = 5;
const RECENT_DAYS = 30;
const LATE_MS = 30 * 60000;     // a round begun before midnight can still be sent this long after
const MAX_BODY = 400_000;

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
export const onRequestGet = async (c: Context) => shared(c, await today(c));
export const onRequestPost = async (c: Context) => shared(c, await submit(c));

/** A day's six words. The first visitor of the day saves them, so an update to the app can't change them mid-day. */
async function wordsOf(env: Env, day: string): Promise<DailyWord[] | null> {
  const saved = () => env.DB.prepare("SELECT words FROM daily WHERE day = ?").bind(day).first<{ words: string }>();
  let row = await saved();
  if (!row && env.DAILY_SEED) {
    await env.DB.prepare("INSERT INTO daily (day, words) VALUES (?, ?) ON CONFLICT DO NOTHING")
      .bind(day, JSON.stringify(await wordsFor(day, env.DAILY_SEED))).run();
    row = await saved();
  }
  return row && JSON.parse(row.words);
}
const strokesOf = (c: string): Ink => JSON.parse((medians as Record<string, string>)[c]);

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
  let body: { day?: unknown; player?: unknown; attempts?: unknown; was?: unknown };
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
  const attempts = readAttempts(body.attempts, words);
  if (!attempts) return refuse("bad-attempts");

  const scores = attempts.map((a, i) => wordScore(a.ink.map((ink, k) => matchOf(closeness(ink, strokesOf([...words[i].w][k])))), a));
  const t = totals(scores);
  // Sending twice (a lost reply, a second tab) keeps the first score.
  await env.DB.prepare("INSERT INTO scores (day, player, points, words, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(day, player, t.points, JSON.stringify(scores), now).run();
  return json({ result: await resultFor(env, day, player) });
}

/** The attempts, if they are ones today's words could have: five, or six once the bonus is open. */
function readAttempts(v: unknown, words: DailyWord[]): Attempt[] | null {
  if (!Array.isArray(v) || (v.length !== COUNT && v.length !== COUNT + 1)) return null;
  const out: Attempt[] = [];
  for (const [i, a] of v.entries()) {
    const skipped = a?.skipped === true, shown = a?.shown === true, ink = skipped ? [] : a?.ink;
    if (!Array.isArray(ink) || (!skipped && ink.length !== [...words[i].w].length) || !ink.every(isInk)) return null;
    out.push({ ink, shown, skipped });
  }
  return v.length > COUNT && !bonusOpen(out) ? null : out;
}

async function resultFor(env: Env, day: string, player: string): Promise<DailyResult | null> {
  const mine = await env.DB.prepare("SELECT points, words FROM scores WHERE day = ? AND player = ?").bind(day, player).first<{ points: number; words: string }>();
  if (!mine) return null;
  const [tally, top] = await env.DB.batch<{ points: number; n: number; player: string; words: string }>([
    env.DB.prepare("SELECT points, n FROM tally WHERE day = ?").bind(day),
    env.DB.prepare("SELECT player, points, words FROM scores WHERE day = ? ORDER BY points DESC, at LIMIT ?").bind(day, TOP),
  ]);
  const min = Number(env.DAILY_MIN_PLAYERS) || MIN_PLAYERS;
  let all = standingOf(tally.results, mine.points);
  const recent = all.total < min;
  if (recent) {
    const since = new Date(Date.parse(day) - RECENT_DAYS * 86400000).toISOString().slice(0, 10);
    const month = await env.DB.prepare("SELECT points, SUM(n) AS n FROM tally WHERE day > ? AND day <= ? GROUP BY points").bind(since, day).all<{ points: number; n: number }>();
    all = standingOf(month.results, mine.points);
  }
  const { total, better, rank, bars } = all;
  const { words, bonus, match } = totals(JSON.parse(mine.words));
  let place = 0, last = -1;
  const rows = top.results.map((r, i): BoardRow => {
    if (r.points !== last) { place = i + 1; last = r.points; }   // the same points share a place
    return { rank: place, name: nameOf(r.player), points: r.points, bonus: JSON.parse(r.words).length > COUNT, you: r.player === player };
  });
  return { day, name: nameOf(player), match, points: mine.points, words, bonus, standing: total >= min ? { recent, better, rank, bars, top: recent ? [] : rows } : null };
}
