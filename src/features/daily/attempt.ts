import { COUNT, isInk, marksScore, type DailyResult } from "../../lib/daily";
import type { Written } from "./stores/daily";

/**
 * What was written for a word of `r`. "elsewhere" when this device doesn't have it: the round that counts can be another
 * device's, even with one begun here. Characters' marks are left out when they don't add up to the word's score, as in
 * rounds scored by the rules before 2 January 2027.
 */
export function attemptFor(r: DailyResult, attempts: Written[], at: number): Pick<Written, "ink" | "wrong" | "marks"> | "skipped" | "elsewhere" {
  const scores = [...r.words, ...(r.bonus === null ? [] : [r.bonus])], a = attempts[at];
  if (attempts.length !== scores.length || attempts.some((x, i) => x.score !== scores[i]) || at > COUNT) return "elsewhere";
  if (a.skipped) return "skipped";
  return { ink: a.ink, wrong: a.wrong, marks: a.marks && marksScore(a.marks, !a.wrong.length) === a.score ? a.marks : undefined };
}

/** A round's writing as the account keeps it, or null if it isn't one. */
export function readWriting(json: string): Written[] | null {
  try {
    const all = JSON.parse(json) as Written[], numbers = (v: unknown) => Array.isArray(v) && v.every(Number.isFinite);
    const ok = Array.isArray(all) && all.every(a => Array.isArray(a?.ink) && a.ink.every(isInk) && numbers(a.wrong) && Number.isFinite(a.score) && (a.marks === undefined || numbers(a.marks)));
    return ok ? all : null;
  } catch { return null; }
}
