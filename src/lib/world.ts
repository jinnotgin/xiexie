/* =========================================================
   The landscape: misty ink hills over still water. Every new
   word lifts the sun a little, and now and then another part
   of the view turns from ink to colour. Worked out from saved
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

/** Words needed for the k-th part (k from 1): the very first word colours one, the last takes the whole level. */
export const stepAt = (k: number, total: number) =>
  k <= 1 ? 1 : Math.min(total, Math.max(k, Math.round(total * (k / PARTS.length) ** 2)));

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
