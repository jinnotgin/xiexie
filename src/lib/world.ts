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

/** Words needed to be some way (0 to 1) into the part after the k-th. */
const into = (k: number, f: number, total: number) => Math.round(stepAt(k, total) + f * (stepAt(k + 1, total) - stepAt(k, total)));

/** Things that come up in the view. There are only a few spots, and a later thing takes the place of the one before it. */
export const THINGS = [
  { id: "bud",      spot: "lotus",    at: (t: number) => stepAt(1, t),                             news: "A lotus bud has come up on the water." },
  { id: "seedling", spot: "tree",     at: (t: number) => Math.min(2 * ROUND, into(1, .5, t)),      news: "A seedling has come up on the shore." },
  { id: "lotus",    spot: "lotus",    at: (t: number) => Math.min(3 * ROUND, t),                   news: "The lotus has opened." },
  { id: "tree",     spot: "tree",     at: (t: number) => Math.min(4 * ROUND, stepAt(2, t)),        news: "The seedling is a tree now." },
  { id: "second",   spot: "second",   at: (t: number) => into(2, .25, t),                          news: "A second tree has grown." },
  { id: "hut",      spot: "house",    at: (t: number) => into(2, .45, t),                          news: "There is a hut on the hills." },
  { id: "pagoda",   spot: "house",    at: (t: number) => into(2, .85, t),                          news: "The hut is a pagoda now." },
  { id: "snow",     spot: "snow",     at: (t: number) => into(3, .5, t),                           news: "Snow has fallen on the mountain." },
  { id: "snowcap",  spot: "snow",     at: (t: number) => stepAt(4, t),                             news: "The mountain has a cap of snow." },
  { id: "lantern",  spot: "lanterns", at: (t: number) => into(4, .5, t),                           news: "A lantern is in the sky." },
  { id: "lanterns", spot: "lanterns", at: (t: number) => stepAt(5, t),                             news: "More lanterns have joined it." },
] as const;
export type Thing = (typeof THINGS)[number];

/** What stands in each spot now. */
export function thingsFor(g: Growth) {
  const spots: Partial<Record<Thing["spot"], Thing>> = {};
  for (const t of THINGS) if (g.written && g.written >= t.at(g.total)) spots[t.spot] = t;
  return spots;
}

/** What came up or grew between two moments, one for each spot that changed. */
export function grownSince(from: Growth, to: Growth) {
  const before = thingsFor(from);
  return Object.values(thingsFor(to)).filter(t => before[t.spot] !== t);
}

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
