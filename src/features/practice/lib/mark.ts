/* =========================================================
   Marking a character once, after it's handed in: the daily's
   test. Practice checks after every stroke and lets the
   learner try again; here one reading decides, so ink that
   only just loses to another character gets the benefit of
   the doubt when Google can't settle it.
   ========================================================= */
import type { Pt } from "./relaxed";
import { relaxedChecker } from "./checker";
import { googleHandwriting, recognize } from "./handwriting";
import { assessInk, type Assessment } from "./inkCheck";

// On CASIA's real handwriting, without Google, this marks 89% of neat characters right (83% on the checker's own bar),
// and 12% of the ones written as their closest look-alike (9%).
const NEARLY = 1.1;      // the target may trail the best fit by this factor...
const MAX_SCORE = 0.18;  // ...if it is this good a fit itself

/** Whether handed-in ink counts as `ch`, given Google's reading (null when it wasn't asked or can't say). */
export function countsAs({ v, fullMiss }: Assessment, google: string[] | null, ch: string): boolean {
  if (v.ok) return true;
  if (google?.length) return google[0] === ch;
  return fullMiss && !v.incomplete && v.score <= MAX_SCORE && v.score <= v.bestScore * NEARLY;
}

/** Marks ink written in a `size` square. */
export async function markInk(ink: Pt[][], ch: string, size: number): Promise<boolean> {
  const a = assessInk(relaxedChecker(), ink, ch, googleHandwriting);
  return countsAs(a, a.sendAs ? await recognize(ink, size) : null, ch);
}
