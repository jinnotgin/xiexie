/* =========================================================
   The daily five: rules shared by the app and its server
   (functions/api/daily.ts). Five words a day, the same for
   everyone, and a sixth for whoever writes all five from
   memory. Pure functions, so they can be unit-tested.
   ========================================================= */
export type Point = [number, number];
/** One character's pen strokes. */
export type Ink = Point[][];
export interface DailyWord { w: string; p: string; e: string }
/** One word as written: ink for each character (none if skipped), and whether Show me was used. */
export interface Attempt { ink: Ink[]; shown: boolean; skipped: boolean }

export interface Daily { day: string; words: DailyWord[]; bonus: DailyWord }
export interface BoardRow { rank: number; name: string; points: number; bonus: boolean; you: boolean }
export interface DailyResult {
  day: string;
  name: string;
  match: number;         // average of the five, 0 to 100
  points: number;        // the five words and the bonus added up, 0 to 600
  words: number[];
  bonus: number | null;  // null when the sixth word wasn't written
  // Against everyone today or, while they're few, everyone in the past month (`recent`). Null until there are enough
  // real rounds to compare with. How many there are is never sent.
  standing: { recent: boolean; better: number; rank: number; bars: number[]; top: BoardRow[] } | null;
}

export const COUNT = 5;
export const MAX_POINTS = (COUNT + 1) * 100;
export const BARS = 15;
const SHOWN_CAP = 50;   // the most a word can score after Show me
const DAY = 86400000, SGT = 8 * 3600000;

/** The day in Singapore, wherever the player is: everyone's words change at the same moment. */
export const dailyKey = (now = Date.now()) => new Date(now + SGT).toISOString().slice(0, 10);
export const endOfDaily = (day: string) => Date.parse(day + "T00:00:00Z") - SGT + DAY;

/**
 * A shape's cost (see `closeness` in features/practice/lib/relaxed.ts) as a percentage. On simulated writing neat
 * ink costs 0.03 to 0.05 and comes to 90 or more; real joined-up writing costs about 0.08 and comes to about 80.
 */
export function matchOf(cost: number): number {
  if (!(cost < Infinity)) return 0;
  return Math.max(0, Math.round(100 * (1 - (Math.max(0, cost - 0.02) / 0.2) ** 1.3)));
}

/** A word's score: its characters' average, capped after Show me, and nothing for a skip. */
export function wordScore(matches: number[], a: Pick<Attempt, "shown" | "skipped">): number {
  if (a.skipped || !matches.length) return 0;
  const mean = Math.round(matches.reduce((x, y) => x + y, 0) / matches.length);
  return a.shown ? Math.min(SHOWN_CAP, mean) : mean;
}

/** The sixth word opens once all five are written without Show me or Skip. */
export const bonusOpen = (attempts: Pick<Attempt, "shown" | "skipped">[]) =>
  attempts.length >= COUNT && attempts.slice(0, COUNT).every(a => !a.shown && !a.skipped);

export function totals(scores: number[]) {
  const words = scores.slice(0, COUNT);
  const sum = words.reduce((a, b) => a + b, 0);
  return { words, match: Math.round(sum / COUNT), bonus: scores[COUNT] ?? null, points: sum + (scores[COUNT] ?? 0) };
}

const WORTH = [2, 1, 1, 1, 1];   // school years each of the five stands for: P1 and P2 share the first
/** The level for finding the secret word: past the end of primary school. */
export const BEYOND = 6;
/**
 * One day's level, as primary school years from 0 to 6, from that day's words alone. A word adds its years by how
 * well it matched, and nothing if it was skipped or shown.
 */
export function levelOf(words: number[], bonus: number | null): number {
  if (bonus !== null && bonus > SHOWN_CAP) return BEYOND;
  return Math.min(BEYOND - .01, words.reduce((sum, n, i) => sum + (n > SHOWN_CAP ? WORTH[i] * n / 100 : 0), 0));
}
export const levelName = (level: number) => level === BEYOND ? "Beyond P6" : `Primary ${Math.floor(level) + 1}`;

const BOX = 1000, STEP = 10, MAX_POINTS_PER_STROKE = 200;
/** Ink as it is sent and scored: whole numbers in a 1000-wide box, without points that barely move. */
export function packInk(ink: Ink, size: number): Ink {
  return ink.filter(s => s.length).map(s => {
    const pts = s.map(([x, y]): Point => [Math.round(x * BOX / size), Math.round(y * BOX / size)]);
    const out = [pts[0]];
    for (const p of pts) {
      const last = out[out.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= STEP) out.push(p);
    }
    const end = pts[pts.length - 1], last = out[out.length - 1];
    if (end[0] !== last[0] || end[1] !== last[1]) out.push(end);
    const skip = Math.ceil(out.length / MAX_POINTS_PER_STROKE);
    return skip > 1 ? out.filter((_, i) => i % skip === 0 || i === out.length - 1) : out;
  });
}

/** Whether something sent to the server is ink of a believable size. */
export const isInk = (v: unknown): v is Ink =>
  Array.isArray(v) && v.length > 0 && v.length <= 60 && v.every(s =>
    Array.isArray(s) && s.length > 0 && s.length <= MAX_POINTS_PER_STROKE + 1 && s.every(p =>
      Array.isArray(p) && p.length === 2 && p.every(n => Number.isFinite(n) && Math.abs(n) <= 5 * BOX)));

/** Where `points` stands among everyone's, given how many people got each score (the player included). */
export function standingOf(tally: { points: number; n: number }[], points: number) {
  let total = 0, below = 0, above = 0;
  const bars = Array<number>(BARS).fill(0);
  for (const t of tally) {
    total += t.n;
    if (t.points < points) below += t.n;
    if (t.points > points) above += t.n;
    bars[barOf(t.points)] += t.n;
  }
  const most = Math.max(1, ...bars);
  return { total, rank: above + 1, better: total > 1 ? Math.floor(100 * below / (total - 1)) : 0, bars: bars.map(n => Math.round(100 * n / most)) };
}
/** The line under a result. A low standing isn't rubbed in: finishing is what counts then. */
export function standingLine(s: DailyResult["standing"]): string | null {
  if (!s) return null;
  if (s.rank === 1) return s.recent ? "Best of the past month" : "Top of the board right now";
  return s.better >= 20 ? `Better than ${s.better}% ${s.recent ? "this past month" : "today"}` : "All five done, and that counts";
}
export const barOf = (points: number) => Math.min(BARS - 1, Math.floor(points * BARS / MAX_POINTS));

const MOODS: [string, string][] = [["Quiet", "静"], ["Lucky", "福"], ["Early", "晨"], ["Misty", "雾"], ["Gentle", "柔"], ["Bright", "明"], ["Swift", "迅"], ["Merry", "乐"], ["Snowy", "雪"], ["Sunny", "晴"], ["Golden", "金"], ["Jade", "玉"], ["Brave", "勇"], ["Clever", "慧"], ["Sleepy", "眠"], ["Starry", "星"]];
const ANIMALS: [string, string][] = [["Heron", "鹭"], ["Carp", "鲤"], ["Crane", "鹤"], ["Otter", "獭"], ["Swallow", "燕"], ["Deer", "鹿"], ["Tiger", "虎"], ["Rabbit", "兔"], ["Horse", "马"], ["Turtle", "龟"], ["Magpie", "鹊"], ["Panda", "熊猫"], ["Goose", "鹅"], ["Whale", "鲸"], ["Fox", "狐"], ["Owl", "鸮"]];
/** An anonymous name that always comes out the same for the same player. */
export function nameOf(player: string): string {
  let h = 2166136261;
  for (const c of player) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  h ^= h >>> 15;
  const [m, mz] = MOODS[h & 15], [a, az] = ANIMALS[(h >>> 4) & 15];
  return `${m} ${a} ${mz}${az}`;
}
