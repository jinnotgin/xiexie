/* =========================================================
   The daily five's server: a Cloudflare Pages Function over D1.
     GET  /api/daily            today's words
     GET  /api/daily?player=id  the same, with that player's result so far
     POST /api/daily            one player's ink for the day; replies with their result
                                with `was` instead of ink: hands today's go from a guest to the account they signed in to
   Which characters are right, and what each earns, is taken from the app and held to what the ink allows: telling
   means comparing the ink with every other character, too much work for here. Points are kept with the player. The ink
   is kept apart from them, for KEEP_INK_DAYS, to improve the marking.
   ========================================================= */
import medians from "../../server/medians.json";
import { wordsFor } from "../../server/dailyWords";
import { closeness, passesCloseness } from "../../src/features/practice/lib/closeness";
import {
  COUNT, allRight, bonusOpen, charsRight, dailyKey, isFar, isInk, levelPoints, matchOf, standingOf, timeOf, totals, scoreOf,
  type Attempt, type DailyResult, type DailyWord, type Ink,
} from "../../src/lib/daily";

interface Statement { bind(...v: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<{ meta: { changes: number } }> }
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
const KEEP_INK_DAYS = 90;
const MAX_INK_ROUNDS = 200;    // kept a day. At about 20 KB each, 90 days stay within D1's free 500 MB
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

/** A day's six words. The first visitor of the day saves them, so an update to the app can't change them mid-day. */
async function wordsOf(env: Env, day: string): Promise<DailyWord[] | null> {
  const saved = () => env.DB.prepare("SELECT words FROM daily WHERE day = ?").bind(day).first<{ words: string }>();
  let row = await saved();
  if (!row && env.DAILY_SEED) {
    await env.DB.prepare("INSERT INTO daily (day, words) VALUES (?, ?) ON CONFLICT DO NOTHING")
      .bind(day, JSON.stringify(await wordsFor(day, env.DAILY_SEED))).run();
    row = await saved();
    // Once a day is often enough to clear out old writing.
    try { await env.DB.prepare("DELETE FROM ink WHERE day < ?").bind(daysBefore(day, KEEP_INK_DAYS)).run(); } catch (e) { console.error(e); }
  }
  return row && JSON.parse(row.words);
}
const daysBefore = (day: string, n: number) => new Date(Date.parse(day) - n * 86400000).toISOString().slice(0, 10);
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

  const marked = attempts.map((a, i) => {
    // With the app's marks, all that matters is whether the ink is far from the character, which is much quicker to tell.
    const matches = a.ink.map((ink, k) => {
      const ref = strokesOf([...words[i].w][k]);
      return a.marks ? passesCloseness(ink, ref, cost => !isFar(matchOf(cost))) ? 100 : 0 : matchOf(closeness(ink, ref));
    });
    return { score: scoreOf(matches, a), right: allRight(matches, a), chars: [...words[i].w].map((_, k) => charsRight(matches, a)[k] ?? false) };
  });
  const scores = marked.map(m => m.score), right = marked.map(m => m.right), chars = marked.map(m => m.chars);
  if (scores.length > COUNT && !bonusOpen(chars)) return refuse("bad-attempts");
  const { words: five, bonus } = totals(scores), points = levelPoints({ words: five, bonus, right, chars });
  // Sending twice (a lost reply, a second tab) keeps the first score.
  const saved = await env.DB.prepare("INSERT INTO scores (day, player, points, words, at, times, correct, chars) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(day, player, points, JSON.stringify(scores), now, JSON.stringify(attempts.map(a => a.ms ?? null)), JSON.stringify(right), JSON.stringify(chars)).run();
  if (saved.meta.changes) await keepInk(env, day, attempts, scores);
  return json({ result: await resultFor(env, day, player) });
}

/** Keeps the writing without saying whose it is. The round counts even if this fails. */
async function keepInk(env: Env, day: string, attempts: Attempt[], scores: number[]) {
  const round = attempts.map((a, i) => ({ ink: a.ink, wrong: a.wrong, marks: a.marks, score: scores[i] }));
  try {
    await env.DB.prepare("INSERT INTO ink (day, round) SELECT ?, ? WHERE (SELECT COUNT(*) FROM ink WHERE day = ?) < ?")
      .bind(day, JSON.stringify(round), day, MAX_INK_ROUNDS).run();
  } catch (e) { console.error(e); }
}

/** The attempts, if they are ones today's words could have. */
function readAttempts(v: unknown, words: DailyWord[]): Attempt[] | null {
  if (!Array.isArray(v) || (v.length !== COUNT && v.length !== COUNT + 1)) return null;
  const out: Attempt[] = [];
  for (const [i, a] of v.entries()) {
    const skipped = a?.skipped === true, wrong = Array.isArray(a?.wrong) ? a.wrong.filter((n: unknown) => Number.isInteger(n)) : [], ink = skipped ? [] : a?.ink;
    if (!Array.isArray(ink) || (!skipped && ink.length !== [...words[i].w].length) || !ink.every(isInk)) return null;
    if (!skipped && !ink.some(d => d.length)) return null;   // one character can be left blank, not the whole word
    // The time is the app's word for it, and missing from copies that haven't updated yet. It scores nothing.
    const ms = !skipped && Number.isFinite(a?.ms) && a.ms >= 0 && a.ms <= MAX_MS ? Math.round(a.ms) : undefined;
    const marks = !skipped && Array.isArray(a?.marks) && a.marks.length === ink.length && a.marks.every(Number.isFinite) ? a.marks : undefined;
    out.push({ ink, wrong, skipped, marks, ms });
  }
  return out;
}

async function resultFor(env: Env, day: string, player: string): Promise<DailyResult | null> {
  const mine = await env.DB.prepare("SELECT points, words, times, correct, chars FROM scores WHERE day = ? AND player = ?").bind(day, player).first<{ points: number; words: string; times: string | null; correct: string | null; chars: string | null }>();
  if (!mine) return null;
  const tally = await env.DB.prepare("SELECT points, n FROM tally WHERE day = ?").bind(day).all<{ points: number; n: number }>();
  const min = Number(env.DAILY_MIN_PLAYERS) || MIN_PLAYERS;
  let all = standingOf(tally.results, mine.points);
  if (all.total < min) {
    const recent = await env.DB.prepare("SELECT points, SUM(n) AS n FROM tally WHERE day > ? AND day <= ? GROUP BY points").bind(daysBefore(day, RECENT_DAYS), day).all<{ points: number; n: number }>();
    all = standingOf(recent.results, mine.points);
  }
  const { total, better, bars } = all;
  const { words, bonus, match } = totals(JSON.parse(mine.words));
  return { day, match, points: mine.points, words, bonus, ...(mine.correct && { right: JSON.parse(mine.correct) }), ...(mine.chars && { chars: JSON.parse(mine.chars) }), ms: timeOf(JSON.parse(mine.times ?? "[]")), standing: total >= min ? { better, bars } : null };
}
