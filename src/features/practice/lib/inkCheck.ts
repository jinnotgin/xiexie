/* =========================================================
   Freehand mode's rules for one check of the ink so far: when
   to ask Google for a second opinion, and what the verdicts
   add up to (pass, keep writing, a miss, or a named 别字).
   Pure functions: the checker and Google's reply are passed
   in, so the rules can be unit-tested without a browser.
   ========================================================= */
import type { Pt, Verdict, makeChecker } from "./freehand";
import { agreedRival, hasLikelyRival, type GoogleUses } from "./handwriting";

export type Checker = Pick<ReturnType<typeof makeChecker>, "check" | "looksFinished" | "strokeCount">;

const OVERSHOOT = 2;     // pen strokes past the character's own count, still no match = a miss
const RIVAL_FIT = 0.09;  // a look-alike is named on its own only when the ink fits it this well

/** Why the ink is worth sending to Google, or "" when it isn't. */
export type SendAs = "" | "count" | "shape" | "rival";

export interface Assessment {
  v: Verdict;
  fullCount: boolean;  // at least the character's stroke count of ink
  rivalFull: boolean;  // the best-fitting character has at least that many strokes too, so it isn't part of this one
  overshot: boolean;   // well past it, and still no match
  fullMiss: boolean;   // a whole attempt that didn't pass: wiping it is starting over
  sendAs: SendAs;
}

/**
 * The local checker's view of the ink. Google autocorrects (it reads most characters a stroke
 * short as the character), so ink is only sent with at least the character's stroke count, or
 * when it's joined-up writing the checker judges complete, as the target or as the look-alike it
 * fits best. That look-alike must have at least the target's strokes: a smaller one may be part
 * of it (相 on the way to 想). With rescue off, only ink with a look-alike to confirm is sent.
 * `finishedLimit` is the worst score joined-up ink may have and still be judged complete, if not the checker's own.
 */
export function assessInk(checker: Checker, ink: Pt[][], ch: string, uses: GoogleUses, finishedLimit?: number): Assessment {
  const v = checker.check(ink, ch, { finishedLimit });
  const need = checker.strokeCount(ch);
  const fullCount = ink.length >= need;
  const rivalFull = checker.strokeCount(v.best) >= need;
  const overshot = !v.ok && ink.length >= need + OVERSHOOT;
  const finished = !v.ok && (fullCount || checker.looksFinished(ink, ch, v.score, finishedLimit));
  const finishedRival = (uses.lookalike || uses.rescue) && !v.ok && !finished && v.best !== ch
    && rivalFull && checker.looksFinished(ink, v.best, v.bestScore);
  const fullMiss = finished || finishedRival;
  const useful = uses.rescue || (uses.lookalike && hasLikelyRival(v, ch));
  const sendAs: SendAs = !useful || !fullMiss ? "" : fullCount ? "count" : finished ? "shape" : "rival";
  return { v, fullCount, rivalFull, overshot, fullMiss, sendAs };
}

/** Whether to ask Google once the learner pauses, if the check after the last stroke didn't. */
export function askWhenIdle(a: Assessment, ch: string, uses: GoogleUses, strokeCount: number): boolean {
  if (uses.rescue && a.fullMiss) return true;
  return uses.lookalike && (strokeCount >= 2 || a.fullCount) && hasLikelyRival(a.v, ch);
}

export type Outcome =
  | { kind: "pass"; clean: boolean }  // clean: full marks; otherwise it only just made it, or needed Google
  | { kind: "wait" }                  // not close enough yet: the learner keeps writing
  | { kind: "rival"; char: string }   // a miss that is clearly another character, named to the learner
  | { kind: "miss" };

export interface Judgement {
  outcome: Outcome;
  rescued: boolean;  // Google read the target where the checker didn't
  agreed: string;    // the look-alike both Google and the checker read, or ""
}

/**
 * What a check adds up to, given Google's reading (null when it wasn't asked or can't say).
 * With rescue on, Google reading the target passes a miss; the local checker stays the judge otherwise.
 * Only ink that has run well past the character counts as a miss, unless Google and the checker
 * both read the same other character: that 别字 is named straight away.
 */
export function judgeInk(a: Assessment, google: string[] | null, ch: string, uses: GoogleUses): Judgement {
  const { v } = a;
  const rescued = uses.rescue && google?.[0] === ch;
  if (v.ok || rescued) return { outcome: { kind: "pass", clean: v.clean }, rescued, agreed: "" };
  const agreed = uses.lookalike ? agreedRival(google, v, ch) : "";
  if (!a.overshot && !agreed) return { outcome: { kind: "wait" }, rescued, agreed };
  // Name the look-alike only when the ink really is a good fit for it, or Google reads it too.
  const named = agreed || (v.best && v.best !== ch && v.bestScore < RIVAL_FIT);
  return { outcome: named ? { kind: "rival", char: v.best } : { kind: "miss" }, rescued, agreed };
}

export type IdleOutcome =
  | { kind: "wait" }
  | { kind: "pass"; clean: boolean }
  | { kind: "rival"; char: string; clear: boolean };

/**
 * Feedback when the learner pauses after writing instead of continuing. Unlike the immediate
 * post-stroke check, this can also name a clearly written shorter look-alike (like 次 on the way
 * to 资, or 大 when missing the dot of 太) without wiping the pad, and can catch a full-length
 * wrong character locally even if Google handwriting is unavailable. The pad is wiped only when the
 * ink can't be the character half written: there are enough pen strokes, or the look-alike has too
 * many to be part of it (joined-up 犬 for 太).
 */
export function judgeIdle(
  a: Assessment,
  google: string[] | null,
  ch: string,
  rivalFinished: boolean,
  strokeCount: number,
  uses: GoogleUses,
): IdleOutcome {
  const { v } = a;
  if (v.ok) return { kind: "pass", clean: v.clean };
  if (uses.rescue && a.fullMiss && google?.[0] === ch) return { kind: "pass", clean: false };
  // Don't name a lone first stroke (一, 丨, 丿) as a wrong character on multi-stroke targets.
  if (strokeCount < 2 && !a.fullCount) return { kind: "wait" };
  const agreed = uses.lookalike ? agreedRival(google, v, ch) : "";
  const strongLocal = !!(v.best && v.best !== ch && v.bestScore < RIVAL_FIT && rivalFinished);
  const rival = agreed || (strongLocal ? v.best : "");
  if (!rival) return { kind: "wait" };
  return { kind: "rival", char: rival, clear: a.fullCount || a.rivalFull };
}
