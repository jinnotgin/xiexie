/* =========================================================
   The daily's marking, as the server does it: the same code
   and handwriting model as the app. Loaded with the first
   character a server marks, which takes 20 to 30 ms of CPU.
   The next few take about 10 and after that about 6.
   ========================================================= */
import { loadEmbeddedRelaxedModel, type EmbeddedRelaxedManifest } from "../src/lib/relaxedCnn";
import { markInk } from "../src/features/practice/lib/mark";
import { makeChecker, type CharMedians } from "../src/features/practice/lib/relaxed";
import type { Ink } from "../src/lib/daily";
import medians from "./medians.json";
import manifest from "./relaxed-model.json";
import model from "./relaxed-model.wasm";

/** The stroke data, read a character at a time: reading all of it would take longer than a request may. */
const strokes = new Proxy({} as Record<string, CharMedians>, {
  get(read, c: string) {
    const text = (medians as Record<string, string>)[c];
    return read[c] ?? (text && (read[c] = { medians: JSON.parse(text) }));
  },
});

let checker: ReturnType<typeof makeChecker> | null = null;

/** What a character is worth: how neat it is out of 100, or 0 when it's wrong or blank. */
export function markOf(ink: Ink, ch: string): number {
  if (!ink.length) return 0;
  checker ??= makeChecker(strokes, loadEmbeddedRelaxedModel(model, manifest as EmbeddedRelaxedManifest));
  const { right, match } = markInk(checker, ink, ch);
  return right ? match : 0;
}
