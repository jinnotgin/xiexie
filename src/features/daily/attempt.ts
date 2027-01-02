import { COUNT, isInk, type DailyResult } from "../../lib/daily";
import type { Written } from "./stores/daily";

/**
 * What was written for a word of `r`. "elsewhere" when this device doesn't have it: the round that counts can be another
 * device's, even with one begun here.
 */
export function attemptFor(r: DailyResult, attempts: Written[], at: number): Pick<Written, "ink" | "wrong"> | "skipped" | "elsewhere" {
  const scores = [...r.words, ...(r.bonus === null ? [] : [r.bonus])], a = attempts[at];
  if (attempts.length !== scores.length || attempts.some((x, i) => x.score !== scores[i]) || at > COUNT) return "elsewhere";
  if (a.skipped) return "skipped";
  return { ink: a.ink, wrong: a.wrong };
}

/** A round's writing as the account keeps it, or null if it isn't one. */
export function readWriting(json: string): Written[] | null {
  try {
    const all = JSON.parse(json) as Written[], numbers = (v: unknown) => Array.isArray(v) && v.every(Number.isFinite);
    const ok = Array.isArray(all) && all.every(a => Array.isArray(a?.ink) && a.ink.every(isInk) && numbers(a.wrong) && Number.isFinite(a.score) && (a.marks === undefined || numbers(a.marks)));
    return ok ? all : null;
  } catch { return null; }
}
