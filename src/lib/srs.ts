/* =========================================================
   Spaced repetition (simple Leitner boxes) and grading.
   Pure functions: progress and meta are passed in, so the
   rules can be unit-tested without a browser.
   ========================================================= */
import type { CardState, Counts, Grade, Meta, ProgressRec, Status, StrokeNote, Word } from "../types";
import { LEVEL_MIGRATION, LEVELS } from "../data/levels";

export const DAY = 86400000;
export const INTERVALS = [0, 1, 2, 4, 8, 16, 32].map(d => d * DAY);
export const MASTERED_BOX = 3;
export const DEFAULT_META: Meta = { streak: 0, lastDay: null, levels: ["p1"], freehand: true, written: 0 };

export type ProgressMap = Map<string, ProgressRec>;

export function todayKey(d = new Date()) { return d.toLocaleDateString("en-CA"); }

/** The Monday a week starts on, in local time, as a day key. */
export function weekKey(d = new Date()) {
  return todayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7));
}

/** Adds n characters to a counter (in place), starting this week's count afresh on a new week. */
export function addWritten(c: Counts, n: number, now = Date.now()) {
  const w = weekKey(new Date(now));
  if (c.week !== w) { c.week = w; c.weekWritten = 0; }
  c.weekWritten = (c.weekWritten || 0) + n;
  c.written += n;
  return c;
}

/** Characters written this week by a counter, 0 if its count is from an earlier week. */
export const writtenThisWeek = (c: Counts, now = Date.now()) =>
  c.week === weekKey(new Date(now)) ? c.weekWritten || 0 : 0;

export function statusOf(progress: ProgressMap, id: string): Status {
  const p = progress.get(id);
  if (!p || !p.seen) return "new";
  return p.box >= MASTERED_BOX ? "mastered" : "learning";
}

/** Words whose review is due. Given every level's words, so changing level doesn't hide what was already learnt. */
export function dueWords(words: Word[], progress: ProgressMap, now = Date.now()) {
  return words.filter(w => {
    const p = progress.get(w.id); return p && p.due <= now;
  });
}

export function shuffle<T>(a: T[], rand: () => number = Math.random) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/**
 * Due words in the order to review them: longest overdue first, with any just skipped at the back. The same word can
 * have separate school and business records; only the older one is kept.
 */
export function reviewQueue(words: Word[], progress: ProgressMap, now = Date.now(), skipped: ReadonlySet<string> = new Set()) {
  const due = dueWords(words, progress, now).sort((a, b) =>
    Number(skipped.has(a.id)) - Number(skipped.has(b.id)) || progress.get(a.id)!.due - progress.get(b.id)!.due);
  const seen = new Set<string>();
  return due.filter(w => !seen.has(w.w) && seen.add(w.w));
}

/** How many words are due, for showing. A long queue isn't counted out: the full number only puts people off. */
export const dueLabel = (n: number) => n > 20 ? "20+" : String(n);

/** A round of nothing but due words, from every level. */
export function buildReview(
  words: Word[], progress: ProgressMap, n = 10,
  rand: () => number = Math.random, now = Date.now(), skipped: ReadonlySet<string> = new Set(),
) {
  return shuffle(reviewQueue(words, progress, now, skipped).slice(0, n), rand);
}

/**
 * A round from the chosen levels only: their due reviews first, up to 60% of it, then new words, then whatever else is
 * in them. Reviews from other levels have a round of their own (see buildReview).
 */
export function buildSession(
  words: Word[], progress: ProgressMap, levels: string[], n = 10,
  rand: () => number = Math.random, now = Date.now(), skipped: ReadonlySet<string> = new Set(),
) {
  const pool = words.filter(w => levels.includes(w.l));
  const due = reviewQueue(pool, progress, now, skipped);
  const picked = new Map<string, Word>();
  function take(candidates: Word[], limit = n) {
    for (const w of candidates) {
      if (picked.size >= limit) break;
      if (!picked.has(w.w)) picked.set(w.w, w);
    }
  }
  take(due, Math.ceil(n * 0.6));
  const reviewCount = picked.size;
  // A word just skipped gives way to other new ones.
  take(pool.filter(w => !skipped.has(w.id) && statusOf(progress, w.id) === "new"));
  take(pool.filter(w => statusOf(progress, w.id) === "new"));
  take(due);
  if (picked.size < n) take(shuffle(pool, rand));
  const cards = [...picked.values()];
  return [...shuffle(cards.slice(0, reviewCount), rand), ...shuffle(cards.slice(reviewCount), rand)];
}

/** The progress record after writing a word with the given grade. */
export function nextProgress(prev: ProgressRec | undefined, wordId: string, grade: Grade, now = Date.now()): ProgressRec {
  const p: ProgressRec = prev ? { ...prev } : { id: wordId, box: 0, due: now, seen: 0, perfect: 0 };
  p.seen += 1;
  // Two goods are worth one perfect. Anything else clears a half step.
  const half = p.half;
  delete p.half;
  if (grade === "perfect") { p.box = Math.min(6, p.box + 1); p.perfect += 1; }
  else if (grade === "good") {
    if (p.box < 1) p.box = 1;
    else if (half) p.box = Math.min(6, p.box + 1);
    else p.half = true;
  }
  else if (grade === "ok") { p.box = 1; }
  else { p.box = 0; }
  p.due = now + INTERVALS[p.box];
  p.last = grade; p.updatedAt = now;
  return p;
}

/**
 * The record of a word got wrong in the daily. It starts its reviews again, ahead of everything else due: `due` is 0,
 * which practice never leaves. `seen` only counts practice, so a word never practised stays new to its level.
 */
export function missedProgress(prev: ProgressRec | undefined, wordId: string, now = Date.now()): ProgressRec {
  const p: ProgressRec = { ...(prev ?? { id: wordId, seen: 0, perfect: 0 }), box: 0, due: 0, last: "again", updatedAt: now };
  delete p.half;
  return p;
}

/** Whether a record's last change was practice, not a miss in the daily. */
export const fromPractice = (p: ProgressRec) => p.due > 0;

/** Updates streak and characters-written on meta (in place) after a word is written. */
export function applyWritten(meta: Meta, word: Pick<Word, "w">, now = Date.now()) {
  const t = todayKey(new Date(now));
  if (meta.lastDay !== t) {
    const y = todayKey(new Date(now - DAY));
    meta.streak = meta.lastDay === y ? meta.streak + 1 : 1;
    meta.lastDay = t;
  }
  addWritten(meta, word.w.length, now);
  return meta;
}

export function streakLive(meta: Meta, now = Date.now()) {
  return meta.lastDay === todayKey(new Date(now)) || meta.lastDay === todayKey(new Date(now - DAY));
}

/** Maps old level ids to new ones and drops unknown ones; never returns an empty list. */
export function migrateLevels(levels: string[]) {
  const valid = new Set(LEVELS.map(l => l.id));
  const out = [...new Set(levels.flatMap(id => LEVEL_MIGRATION[id] || [id]))].filter(id => valid.has(id));
  return out.length ? out : ["p1"];
}

export function gradeOf(c: Pick<CardState, "revealed" | "word" | "mistakes" | "hints" | "notes" | "shaky">): Grade {
  if (c.revealed) return "again";
  const n = c.word.w.length;
  if (c.mistakes === 0 && c.hints === 0 && !c.notes.length && !c.shaky) return "perfect";
  if (c.hints === 0 && c.mistakes <= n * 2) return "good";   // includes "correct, but order/direction differs"
  return "ok";
}

/** How a correctly written word's strokes went their own way, or null if they didn't. */
export function noteKind(notes: StrokeNote[]): "both" | "order" | "backwards" | null {
  if (!notes.length) return null;
  const order = notes.some(n => n.order), back = notes.some(n => n.backwards);
  return order && back ? "both" : order ? "order" : "backwards";
}

/** What the seal says. These describe how it went: one that reads as an instruction gets taken for one. */
export const STAMPS: Record<Grade, { ch: string; label: string }> = {
  perfect: { ch: "优", label: "Perfect" },
  good:    { ch: "好", label: "Good" },
  ok:      { ch: "进", label: "Improving" },
  again:   { ch: "学", label: "Still learning" },
};

