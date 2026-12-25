// Works out the words for the daily five and prints them as SQL for D1.
//   node --env-file=.dev.vars scripts/daily-words.mjs [first day] [days] > daily.sql
//   npx wrangler d1 execute DB --remote --env production --file daily.sql
// Special days have words of their own (special-days.mjs). Any other day's follow from its date and DAILY_SEED, so running this again gives the same ones. The seed is private (in
// .dev.vars, not the repo), or anyone could work out the secret sixth word. Days already in the database keep their
// words; editing words.json can change the ones not there yet.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import { createHmac } from "node:crypto";
import { RESERVED, specialWords } from "./special-days.mjs";

const SLOTS = [["p1", "p2"], ["p3"], ["p4"], ["p5"], ["p6"], ["sec1", "sec2"]];   // easy to hard, then the bonus
const LEAVE_OUT = new Set(["萝莉"]);

const read = f => readFileSync(new URL("../src/data/" + f, import.meta.url));
const strokes = JSON.parse(gunzipSync(read("chardata.json.gz")).toString());
const all = JSON.parse(read("words.json").toString()).filter(w => [...w.w].length === 2 && !LEAVE_OUT.has(w.w) && !RESERVED.has(w.w) && [...w.w].every(c => strokes[c]));
const pools = SLOTS.map(levels => all.filter(w => levels.includes(w.l)));

const orders = new Map();
/** A slot's words in the seed's order. */
function order(seed, slot) {
  const key = seed + "|" + slot;
  if (!orders.has(key)) {
    const rank = w => createHmac("sha256", seed).update(`${slot}|${w.w}`).digest("hex");
    orders.set(key, pools[slot].map(w => [rank(w), w]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(x => x[1]));
  }
  return orders.get(key);
}

/** The six words for a day ("2026-12-25"), the bonus last. On ordinary days a word only comes back once every other in its slot has had a turn.
 *  @returns {{ w: string, p: string, e: string }[]} */
export function wordsFor(day, seed) {
  const special = specialWords(day);
  if (special) return special;
  const n = Date.parse(day + "T00:00:00Z") / 86400000;
  return pools.map((pool, slot) => {
    const { w, p, e } = order(seed, slot)[n % pool.length];
    return { w, p, e };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [first = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10), days = "400"] = process.argv.slice(2);
  const seed = process.env.DAILY_SEED || "local";
  if (seed === "local") console.error("No DAILY_SEED: using the public test words. Don't put these in the real database.");
  const q = v => "'" + JSON.stringify(v).replaceAll("'", "''") + "'";
  for (let i = 0; i < Number(days); i++) {
    const day = new Date(Date.parse(first + "T00:00:00Z") + i * 86400000).toISOString().slice(0, 10);
    const words = wordsFor(day, seed);
    const medians = Object.fromEntries(words.flatMap(w => [...w.w]).map(c => [c, strokes[c].medians]));
    console.log(`INSERT INTO daily (day, words, medians) VALUES ('${day}', ${q(words)}, ${q(medians)}) ON CONFLICT DO NOTHING;`);
  }
}
