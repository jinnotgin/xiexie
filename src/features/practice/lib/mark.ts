/* =========================================================
   Marking a character once, after it's handed in: the daily's
   test. Practice checks after every stroke and lets the
   learner try again; here one reading decides, so ink that
   only just loses to another character gets the benefit of
   the doubt. Google is never asked: everyone is marked by the
   same checker, and the ink isn't sent to it.
   ========================================================= */
import type { Pt } from "./relaxed";
import { relaxedChecker } from "./checker";
import { NO_GOOGLE } from "./handwriting";
import { assessInk, type Assessment } from "./inkCheck";

// On 2,520 samples of CASIA's real handwriting this marks 84.7% right (84.5% on the checker's own bar),
// and 1.4% of them as their closest look-alike (1.2%).
const NEARLY = 1.1;      // the target may trail the best fit by this factor...
const MAX_SCORE = 0.18;  // ...if it is this good a fit itself

/** Whether handed-in ink counts as the character it was checked against. */
export const countsAs = ({ v, fullMiss }: Assessment): boolean =>
  v.ok || (fullMiss && !v.incomplete && v.score <= MAX_SCORE && v.score <= v.bestScore * NEARLY);

/** Whether the ink is right for `ch`. */
export const markInk = (ink: Pt[][], ch: string): boolean => countsAs(assessInk(relaxedChecker(), ink, ch, NO_GOOGLE));
