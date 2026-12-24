/* =========================================================
   The landscape: misty ink hills over still water. Every new
   word lifts the sun a little and spreads colour a bit further
   through the next part of the view. Worked out from saved
   progress, so nothing extra is stored. Drawn by Landscape.vue.
   ========================================================= */

/** How far along one level is. */
export interface Growth { level: string; total: number; written: number; mastered: number }

/** The parts in the order they gain colour. */
export const PARTS = [
  { id: "water", name: "the water",     back: "The water has its colour back." },
  { id: "near",  name: "the shore",     back: "The shore has its colour back." },
  { id: "hills", name: "the hills",     back: "The hills have their colour back." },
  { id: "peaks", name: "the mountains", back: "The mountains have their colour back." },
  { id: "sky",   name: "the sky",       back: "The whole view is in colour." },
] as const;

const ROUND = 10;

/** Words needed for all of the k-th part (k from 1): one round colours the first, the last takes the whole level. */
export const stepAt = (k: number, total: number) =>
  k <= 0 ? 0 : k === 1 ? Math.min(total, ROUND) : Math.min(total, Math.round(total * (k / PARTS.length) ** 2));

/** How much of each part is in colour, 0 to 1. The next part fills word by word, so every new word shows. */
export const sharesFor = (g: Growth) => PARTS.map((_, i) => {
  const from = stepAt(i, g.total), to = stepAt(i + 1, g.total);
  return Math.min(1, Math.max(0, (g.written - from) / Math.max(1, to - from)));
});

export function partsFor(g: Growth) {
  let k = 0;
  while (k < PARTS.length && g.written && g.written >= stepAt(k + 1, g.total)) k++;
  return k;
}

/** How high the sun is, 0 (rising) to 1 (up). Fast at first, so one round visibly moves it. */
export const sunFor = (g: Growth) => g.total ? Math.sqrt(g.written / g.total) : 0;

/** The next part to gain colour and how many more new words it takes. Null once the view is finished. */
export function nextPart(g: Growth) {
  const k = partsFor(g);
  return k < PARTS.length ? { ...PARTS[k], words: stepAt(k + 1, g.total) - g.written } : null;
}
