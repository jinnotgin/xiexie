// Picks the words for the daily five and prints them as SQL for D1. The picks are random and stay out of the repo,
// so nobody can look up the secret sixth word. Days that already have words keep them.
//   node scripts/daily-words.mjs [first day] [days] > daily.sql
//   npx wrangler d1 execute DB --remote --file daily.sql
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { randomInt } from "node:crypto";

const SLOTS = [["p1", "p2"], ["p3"], ["p4"], ["p5"], ["p6"], ["sec1", "sec2"]];   // easy to hard, then the bonus
const LEAVE_OUT = new Set(["萝莉"]);
const [first = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10), days = "400"] = process.argv.slice(2);

const read = f => readFileSync(new URL("../src/data/" + f, import.meta.url));
const strokes = JSON.parse(gunzipSync(read("chardata.json.gz")).toString());
const all = JSON.parse(read("words.json").toString()).filter(w => [...w.w].length === 2 && !LEAVE_OUT.has(w.w) && [...w.w].every(c => strokes[c]));
const shuffled = levels => {
  const a = all.filter(w => levels.includes(w.l));
  for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const decks = SLOTS.map(() => []);
const q = v => "'" + JSON.stringify(v).replaceAll("'", "''") + "'";
for (let i = 0; i < Number(days); i++) {
  const day = new Date(Date.parse(first + "T00:00:00Z") + i * 86400000).toISOString().slice(0, 10);
  const words = decks.map((deck, k) => {
    if (!deck.length) deck.push(...shuffled(SLOTS[k]));   // every word gets a turn before any comes round again
    const { w, p, e } = deck.pop();
    return { w, p, e };
  });
  const medians = Object.fromEntries(words.flatMap(w => [...w.w]).map(c => [c, strokes[c].medians]));
  console.log(`INSERT INTO daily (day, words, medians) VALUES ('${day}', ${q(words)}, ${q(medians)}) ON CONFLICT DO NOTHING;`);
}
