// Marks a word of the daily: what each character earns out of 100, by the rules in src/lib/daily.ts.
import { charData } from "../../../../lib/chardata";
import { relaxedModel } from "../../../../lib/relaxedModel";
import { RIGHT, isFar, marksFor, matchOf, type Ink } from "../../../../lib/daily";
import { closeness } from "../closeness";
import { assessMark, countsAs } from "../mark";
import type { CharMedians } from "../relaxed";
import { neatnessOf } from "./neatness";
import { partCredit } from "./partCredit";

const strokesOf = (ch: string) => (charData()[ch] as CharMedians).medians;

/** The characters' marks as the server will take them, which of them are wrong, and how closely each matches its character. */
export function markWord(ink: Ink[], word: string[]): { marks: number[]; wrong: number[]; matches: number[] } {
  const matches = ink.map((d, k) => matchOf(closeness(d, strokesOf(word[k]))));
  const said = ink.map((d, k) => {
    if (!d.length) return { mark: 0, right: false };
    const a = assessMark(d, word[k]), ref = strokesOf(word[k]), right = countsAs(a) && !isFar(matches[k]);
    return { right, mark: right ? RIGHT + (100 - RIGHT) * neatnessOf(d, word[k], ref, relaxedModel()) : partCredit(d, word[k], a.v, strokesOf).credit };
  });
  const wrong = said.flatMap((s, k) => s.right ? [] : [k]);
  return { marks: marksFor(matches, { ink, wrong, marks: said.map(s => s.mark) }), wrong, matches };
}
