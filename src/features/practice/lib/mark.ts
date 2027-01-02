/* =========================================================
   Marking a character once, after it's handed in: the daily's
   test. Practice checks after every stroke and lets the
   learner try again; here one reading decides, so ink that
   only just loses to another character gets the benefit of
   the doubt, and handing it in says it's finished, so the
   completeness model isn't asked either. Google is never asked: everyone is marked by the
   same checker, and the ink isn't sent to it.
   ========================================================= */
import type { Pt } from "./freehand";
import { freehandChecker } from "./checker";
import { NO_GOOGLE } from "./handwriting";
import { assessInk, type Assessment, type Checker } from "./inkCheck";

// On 4,920 samples of CASIA's real handwriting this marks 87.5% right (83.1% on the checker's own bar),
// and 1.8% of them as their closest look-alike (1.1%).
const NEARLY = 1.1;      // the target may trail the best fit by this factor...
const MAX_SCORE = 0.18;  // ...if it is this good a fit itself

/** Whether handed-in ink counts as the character it was checked against. */
export const countsAs = ({ v, fullMiss }: Assessment): boolean =>
  v.ok || v.okAsFinal || v.finished || (fullMiss && !v.incomplete && v.score <= MAX_SCORE && v.score <= v.bestScore * NEARLY);

/** Whether `checker` finds the ink right for `ch`. Joined-up ink, short of strokes by design, gets the same MAX_SCORE as the rest. */
export const markWith = (checker: Checker, ink: Pt[][], ch: string): boolean =>
  countsAs(assessInk(checker, ink, ch, NO_GOOGLE, MAX_SCORE));

/** What the checker makes of the ink, by the daily's own limits. */
export const assessMark = (ink: Pt[][], ch: string): Assessment => assessInk(freehandChecker(), ink, ch, NO_GOOGLE, MAX_SCORE);
/** Whether the ink is right for `ch`. */
export const markInk = (ink: Pt[][], ch: string): boolean => markWith(freehandChecker(), ink, ch);
