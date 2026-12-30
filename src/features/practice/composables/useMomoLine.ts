import { reactive } from "vue";
import type { Mood } from "../../../types";

/**
 * What Momo is saying under the practice card. Most lines are ambient and fade over; a "nudge" (you
 * need to change what you're doing, or the word is finished) pops in. `glyph` is highlighted wherever
 * it appears in the text; `mark` is a phrase highlighted the same way. `seq` counts lines, so the same nudge twice pops twice.
 */
export interface MomoLineState { mood: Mood; text: string; tone: "" | "nudge"; glyph: string; mark: string; seq: number }
export type Say = (mood: Mood, text: string, opts?: { tone?: "nudge"; glyph?: string; mark?: string }) => void;

export function useMomoLine() {
  const line = reactive<MomoLineState>({ mood: "happy", text: "", tone: "", glyph: "", mark: "", seq: 0 });
  const say: Say = (mood, text, { tone, glyph = "", mark = "" } = {}) => {
    line.mood = mood; line.text = text; line.tone = tone ?? ""; line.glyph = glyph; line.mark = mark; line.seq++;
  };
  return { line, say };
}
