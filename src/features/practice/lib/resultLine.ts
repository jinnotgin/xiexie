import type { CardState, Grade } from "../../../types";
import { LINES } from "../../../lib/momo";

type Went = Pick<CardState, "mistakes" | "hints" | "shaky" | "restarts">;

/** Momo's lines for a finished word, by what happened while writing it. `counts`: the round saves progress. */
export function resultLines(grade: Grade, c: Went, counts: boolean): string[] {
  if (grade === "perfect") return LINES.perfect;
  if (grade === "again") return counts ? LINES.againSaved : LINES.again;
  if (grade === "ok") return c.hints ? LINES.okHinted : LINES.ok;
  if (c.mistakes) return c.mistakes === 1 ? LINES.goodOneSlip : LINES.goodFewTries;
  if (c.restarts) return LINES.goodRestarted;
  return c.shaky ? LINES.goodJustRead : LINES.good;
}
