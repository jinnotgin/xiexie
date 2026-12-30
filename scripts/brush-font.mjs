// Writes src/assets/ma-shan-zheng.woff2: the brush font, cut down to the characters the app shows, and the list of them.
// Run it after adding words with new characters (a test says when it's out of date). Needs `pip install fonttools brotli`:
//   node scripts/brush-font.mjs
import { execFileSync } from "node:child_process";
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SOURCE = "https://github.com/google/fonts/raw/main/ofl/mashanzheng/MaShanZheng-Regular.ttf";
const list = "src/assets/ma-shan-zheng.txt";
const text = ["src/data/words.json", ...globSync("src/**/*.{vue,ts}"), ...globSync("server/*.ts")].map(f => readFileSync(f, "utf8")).join("");
const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
writeFileSync(list, [...new Set([...ascii, ...text.match(/[\u3000-\u9fff]/g)])].sort().join(""));

const dir = mkdtempSync(join(tmpdir(), "brush-"));
const res = await fetch(SOURCE);
if (!res.ok) throw new Error("Could not fetch the font: " + res.status);
writeFileSync(join(dir, "font.ttf"), Buffer.from(await res.arrayBuffer()));
execFileSync("pyftsubset", [join(dir, "font.ttf"), `--text-file=${list}`, "--flavor=woff2", "--output-file=src/assets/ma-shan-zheng.woff2"], { stdio: "inherit" });
rmSync(dir, { recursive: true });
