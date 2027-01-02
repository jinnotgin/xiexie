/* =========================================================
   The daily five: rules shared by the app and its server
   (functions/api/daily.ts). Five words a day, the same for
   everyone, and a sixth for whoever gets part of all five.
   Pure functions, so they can be unit-tested.
   ========================================================= */
export type Point = [number, number];
/** One character's pen strokes. */
export type Ink = Point[][];
export interface DailyWord { w: string; p: string; e: string }
/** One word as written: ink for each character (empty for one left blank, none at all if skipped), the places of the ones marked wrong, what each character earned out of 100 (missing from copies of the app from before 2 January 2027), and the time spent writing. */
export interface Attempt { ink: Ink[]; wrong: number[]; skipped: boolean; marks?: number[]; ms?: number }

export interface Daily { day: string; words: DailyWord[]; bonus: DailyWord }
export interface DailyResult {
  day: string;
  match: number;         // average of the five scores, 0 to 100. Never shown
  points: number;        // where the player stands: the level's points (`levelPoints`), stretched to 0 to 600
  words: number[];
  bonus: number | null;  // null when the sixth word wasn't written
  right?: boolean[];     // which words were right, the sixth included. Missing from older results, where the score tells
  chars?: boolean[][];   // the same for each character of each word. Missing from older results
  ms?: number | null;    // time spent writing the five. Only shown: it scores nothing
  // Against everyone today or, while they're few, everyone in the past month. Null until there are enough
  // real rounds to compare with. How many there are is never sent.
  standing: { better: number; bars: number[] } | null;
}

export const COUNT = 5;
export const MAX_POINTS = (COUNT + 1) * 100;
export const BARS = 15;
const RIGHT = 80;          // a word with only a score is right from here. Copies of the app that haven't updated still go by it
const MOST_WRONG = 60;     // the most a wrong character can earn
const MOST_FAR = 40;       // the same when the ink is hardly the character at all, such as one side of it
const HALF = 50;   // the middle of the match scale, and the least a right character matches
const NEAT = 85;   // as neat as handwriting gets without tracing: full marks
const LIFT = 0.85; // below 1 lifts the marks between HALF and NEAT, leaving both ends where they are
const FAR = 35;    // below this the ink is hardly the character at all. On real handwriting, 0.6% of what the checker passes is
const SOME = 20;   // a word with no right character is still partly right from here: one of its two nearly was
const THIRDS = 3;  // a word partly right is worth a third of its points, so the level's points are counted in thirds
const DAY = 86400000, SGT = 8 * 3600000;

/** The day in Singapore, wherever the player is: everyone's words change at the same moment. */
export const dailyKey = (now = Date.now()) => new Date(now + SGT).toISOString().slice(0, 10);
export const endOfDaily = (day: string) => Date.parse(day + "T00:00:00Z") - SGT + DAY;

/** How long until the next day's words: 5h 12m, or 48m. */
export function timeLeft(day: string, now = Date.now()): string {
  const mins = Math.max(0, Math.ceil((endOfDaily(day) - now) / 60000));
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
}

/** The day of 听写 #1. Set this to the launch day: every number counts from it. */
const FIRST_DAY = "2026-12-31";
/** Which 听写 a day is. It comes from the date alone, so everyone has the same number. */
export const dailyNumber = (day: string) => Math.max(1, Math.round((Date.parse(day) - Date.parse(FIRST_DAY)) / DAY) + 1);

/** The day as a class would write it: 12月30日, 星期三. A thin space keeps the brush font's 月 off the number. */
export function dateInChinese(day: string): [string, string] {
  const d = new Date(day + "T00:00:00Z");
  return [`${d.getUTCMonth() + 1}月\u2009${d.getUTCDate()}日`, "星期" + "日一二三四五六"[d.getUTCDay()]];
}

/**
 * A shape's cost (see `closeness` in features/practice/lib/closeness.ts) as a percentage. On simulated writing neat
 * ink costs 0.03 to 0.05, and real joined-up writing about 0.08. Of real characters that pass, 1 in 20 gets past NEAT
 * before stretching, mostly by going slowly, so that already counts as perfect. The rest above HALF moves up with it,
 * and LIFT adds a few points more in between: plain, readable writing gets about 73.
 */
export function matchOf(cost: number): number {
  if (!(cost < Infinity)) return 0;
  const m = Math.max(0, 100 * (1 - (Math.max(0, cost - 0.02) / 0.2) ** 1.3));
  return Math.round(m <= HALF ? m : HALF + (100 - HALF) * Math.min(1, (m - HALF) / (NEAT - HALF)) ** LIFT);
}

/** Too far from the character to be right, whatever the checker says. */
export const isFar = (match: number) => match < FAR;
/** How closely a right character matches, for an app that doesn't send marks. */
const worth = (match: number) => isFar(match) ? 0 : Math.max(HALF + 1, match);

/** Which of a word's characters are right, however messy. None of a skipped one. */
export const charsRight = (matches: number[], a: Pick<Attempt, "wrong" | "skipped">): boolean[] =>
  a.skipped ? [] : matches.map((n, i) => !a.wrong.includes(i) && !isFar(n));
/** Whether a word is right: every character is. */
export const allRight = (matches: number[], a: Pick<Attempt, "wrong" | "skipped">): boolean =>
  matches.length > 0 && !a.skipped && charsRight(matches, a).every(Boolean);

/**
 * What the app says each character earned, held to what the ink allows. Which ones are right is the app's word: telling
 * means comparing the ink with every other character. An older app doesn't send marks, so its neatness comes from `matches`.
 */
export function marksFor(matches: number[], a: Pick<Attempt, "ink" | "wrong" | "marks">): number[] {
  return matches.map((match, i) => {
    if (!a.ink[i]?.length) return 0;
    const said = a.marks?.[i], wrong = a.wrong.includes(i) || isFar(match);
    if (said === undefined) return wrong ? 0 : Math.round(RIGHT + (100 - RIGHT) * (worth(match) - HALF) / (100 - HALF));
    const [least, most] = isFar(match) ? [0, MOST_FAR] : wrong ? [0, MOST_WRONG] : [0, 100];
    return Math.round(100 * Math.min(most, Math.max(least, said))) / 100;
  });
}
/** A word's score from its characters' marks. One that isn't right stays below RIGHT, or a copy of the app that hasn't updated would show it as right. */
export function marksScore(marks: number[], right: boolean): number {
  if (!marks.length) return 0;
  const score = Math.round(marks.reduce((a, b) => a + b, 0) / marks.length);
  return right ? score : Math.min(RIGHT - 1, score);
}
/** What a word as sent is worth. */
export const scoreOf = (matches: number[], a: Pick<Attempt, "ink" | "wrong" | "skipped" | "marks">): number =>
  a.skipped ? 0 : marksScore(marksFor(matches, a), allRight(matches, a));

type Words = Pick<DailyResult, "words" | "bonus" | "right" | "chars">;
/** Which of a result's words were right, the sixth included if it was written. */
export const rightOf = (r: Words): boolean[] =>
  [...r.words, ...(r.bonus === null ? [] : [r.bonus])].map((score, i) => r.right?.[i] ?? score >= RIGHT);
/** How many of the five were right. */
export const rightCount = (r: Words) => rightOf(r).slice(0, COUNT).filter(Boolean).length;

/** What a word gets, and all anyone sees of its score: a tick, a half tick or a cross. */
export type WordMark = "right" | "partly" | "wrong";
/** Partly right is any character right, or nearly. However neat it is makes no difference. */
export const markOf = (score: number, right: boolean, chars: boolean[] = []): WordMark =>
  right ? "right" : chars.some(Boolean) || score >= SOME ? "partly" : "wrong";
/** The mark of each of a result's words, the sixth included if it was written. */
export const marksOf = (r: Words): WordMark[] =>
  rightOf(r).map((right, i) => markOf(r.words[i] ?? r.bonus ?? 0, right, r.chars?.[i]));

/** "5 of 10 characters right" over the five words, or "1 of 5 right" for an older result, which only knows whole words. */
export function rightLine(r: Words): string {
  const chars = r.chars?.slice(0, COUNT).flat();
  return chars ? `${chars.filter(Boolean).length} of ${chars.length} characters right` : `${rightCount(r)} of ${COUNT} right`;
}

/** The sixth word opens once each of the five has a right character. Takes which characters of each word are right. */
export const bonusOpen = (chars: boolean[][]) => chars.length >= COUNT && chars.slice(0, COUNT).every(word => word.some(Boolean));

export function totals(scores: number[]) {
  const words = scores.slice(0, COUNT);
  const sum = words.reduce((a, b) => a + b, 0);
  return { words, match: Math.round(sum / COUNT), bonus: scores[COUNT] ?? null };
}

/** The level all six words give, one past Primary 6. */
export const TOP = 7;
/** The level's points, in thirds: 1 to 5 for the five words, easiest first, and 6 for the secret one. All of them for a right word, one third for one partly right. */
const levelThirds = (r: Words) => marksOf(r).reduce((sum, mark, i) => sum + (i + 1) * (mark === "right" ? THIRDS : mark === "partly" ? 1 : 0), 0);
const MOST_THIRDS = THIRDS * 21;
/** The same out of MAX_POINTS, to compare players by. Whole words alone decide it, so neatness can't put anyone behind. */
export const levelPoints = (r: Words) => Math.round(MAX_POINTS * levelThirds(r) / MOST_THIRDS);
/**
 * One day's level from that day's words alone. Everyone starts at Primary 1. The five words come from Primary 2 to 6.
 * 1, 3, 6, 10 and 15 points reach Primary 2 to 6, and 21 goes beyond: right up to the P3 word is P3, and a harder word
 * counts for more.
 */
export function levelOf(r: Words): number {
  let thirds = levelThirds(r), level = 0;
  while (thirds >= (level + 1) * THIRDS) thirds -= ++level * THIRDS;
  return level + 1;
}
/** A result as it stood after its first `n` words. */
export const upTo = (r: Words, n: number): Words =>
  ({ words: r.words.map((score, i) => i < n ? score : 0), bonus: n > COUNT ? r.bonus : null, right: rightOf(r).map((yes, i) => yes && i < n), ...(r.chars && { chars: r.chars.map((word, i) => word.map(yes => yes && i < n)) }) });
/** Rounds saved under earlier rules can have a fraction, which isn't shown, or be 0. */
export const levelNumber = (level: number) => Math.max(1, Math.floor(level));
/** As it reads within a sentence. */
export const levelName = (level: number) => level >= TOP ? `beyond Primary ${TOP - 1}` : `Primary ${levelNumber(level)}`;

/** Time as a stopwatch shows it: 0:09, 1:12. */
export const clockTime = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
/** The time spent writing the five words, whichever were written. Null when none was timed. */
export function timeOf(times: (number | null | undefined)[]): number | null {
  const timed = times.slice(0, COUNT).filter(t => typeof t === "number");
  return timed.length ? timed.reduce((a, b) => a + b, 0) : null;
}

const SQUARES: Record<WordMark, string> = { right: "🟩", partly: "🟨", wrong: "🟥" };
/** What is sent to friends: the level, the time, how each word went without giving any away, and a dare. */
export function shareText(r: DailyResult, link: string): string {
  const level = levelOf(r);
  const marks = marksOf(r).slice(0, COUNT).map(mark => SQUARES[mark]).join("") + (r.bonus === null ? "" : " 密") + (r.ms ? ` ⏱️ ${clockTime(r.ms)}` : "");
  const did = level === TOP ? `went ${levelName(level)} in` : level > 1 ? `reached ${levelName(level)} in` : "tried";
  return `I ${did} today's 听写 #${dailyNumber(r.day)} ✍️\n${marks}\nCan you beat me?\n${link}`;
}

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

/** Whether something sent to the server is ink of a believable size, or a blank. */
export const isInk = (v: unknown): v is Ink =>
  Array.isArray(v) && v.length <= 60 && v.every(s =>
    Array.isArray(s) && s.length > 0 && s.length <= MAX_POINTS_PER_STROKE + 1 && s.every(p =>
      Array.isArray(p) && p.length === 2 && p.every(n => Number.isFinite(n) && Math.abs(n) <= 5 * BOX)));

/** Where `points` stands among everyone's, given how many people got each score (the player included). */
export function standingOf(tally: { points: number; n: number }[], points: number) {
  let total = 0, below = 0;
  const bars = Array<number>(BARS).fill(0);
  for (const t of tally) {
    total += t.n;
    if (t.points < points) below += t.n;
    bars[barOf(t.points)] += t.n;
  }
  const most = Math.max(1, ...bars);
  return { total, better: total > 1 ? Math.floor(100 * below / (total - 1)) : 0, bars: bars.map(n => Math.round(100 * n / most)) };
}
/** The line above the curve. */
export function standingLine(s: NonNullable<DailyResult["standing"]>): string {
  return s.better === 100 ? "Better than everyone so far" : `Better than ${s.better}% of players`;
}
export const barOf = (points: number) => Math.min(BARS - 1, Math.floor(points * BARS / MAX_POINTS));
