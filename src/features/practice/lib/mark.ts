/* =========================================================
   Marking a character once, after it's handed in: the daily's
   test, on the phone and again on its server. Practice checks
   after every stroke and lets the learner try again; here one
   reading decides, so ink that only just loses to another
   character gets the benefit of the doubt. Google is never
   asked: everyone is marked by the same checker, on the phone
   and on the server, and the ink isn't sent to it.
   ========================================================= */
import { isFar, matchOf } from "../../../lib/daily";
import { closeness } from "./closeness";
import { assessInk, type Assessment } from "./inkCheck";
import type { Pt, makeChecker } from "./relaxed";

// On 2,520 samples of CASIA's real handwriting this marks 84.7% right (84.5% on the checker's own bar),
// and 1.4% of them as their closest look-alike (1.2%).
const NEARLY = 1.1;      // the target may trail the best fit by this factor...
const MAX_SCORE = 0.18;  // ...if it is this good a fit itself

/** Whether handed-in ink counts as the character it was checked against. */
export const countsAs = ({ v, fullMiss }: Assessment): boolean =>
  v.ok || (fullMiss && !v.incomplete && v.score <= MAX_SCORE && v.score <= v.bestScore * NEARLY);

/** Marks one character's ink: whether it is `ch`, and how neat it is out of 100. Left blank, it's wrong. */
export function markInk(checker: ReturnType<typeof makeChecker>, ink: Pt[][], ch: string): { right: boolean; match: number } {
  if (!ink.length) return { right: false, match: 0 };
  const match = matchOf(closeness(ink, checker.medians(ch)));
  return { right: !isFar(match) && countsAs(assessInk(checker, ink, ch, false, { needClean: false })), match };
}
