/* The daily five's words, worked out from the date and a private seed. Festivals and holidays have words of their own. */
import words from "../src/data/words.json";
import type { DailyWord } from "../src/lib/daily";
import medians from "./medians.json";
import { RESERVED, specialWords } from "./specialDays";

const SLOTS = [["p1", "p2"], ["p3"], ["p4"], ["p5"], ["p6"], ["sec1", "sec2"]];   // easy to hard, then the bonus
const LEAVE_OUT = new Set(["萝莉"]);

const usable = words.filter(({ w }) => [...w].length === 2 && !LEAVE_OUT.has(w) && !RESERVED.has(w) && [...w].every(c => c in medians));
const pools = SLOTS.map(levels => usable.filter(w => levels.includes(w.l)));

/** A copy of `list` in an order set by `key`. One hash and a small generator, as a hash per word would use up the server's time limit. */
async function shuffled<T>(list: T[], key: string): Promise<T[]> {
  let [a, b, c, d] = new Uint32Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  const next = () => {   // sfc32
    const t = (a + b + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = ((c << 21) | (c >>> 11)) + t | 0;
    return (t >>> 0) / 2 ** 32;
  };
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The six words for a day ("2026-12-25"), the bonus last. On ordinary days a word only comes back once every other in
 *  its slot has had a turn. Editing words.json changes the days that nobody has opened yet. */
export async function wordsFor(day: string, seed: string): Promise<DailyWord[]> {
  const special = specialWords(day);
  if (special) return special;
  const n = Date.parse(day + "T00:00:00Z") / 86400000;
  return Promise.all(pools.map(async (pool, slot) => {
    const { w, p, e } = (await shuffled(pool, `${seed}|${slot}`))[n % pool.length];
    return { w, p, e };
  }));
}
