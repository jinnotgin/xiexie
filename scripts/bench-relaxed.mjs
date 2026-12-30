import process from "node:process";
import { homedir } from "node:os";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { parseArgs } from "node:util";
import { makeChecker } from "../src/features/practice/lib/relaxed.ts";
import { CURSIVE_ZI, XI, TA, dense } from "../tests/fixtures/relaxed.ts";

const { values } = parseArgs({ options: {
  casia: { type: "boolean" },
  count: { type: "string", default: "32" }, input: { type: "string" }, json: { type: "boolean" },
} });
const input = values.input ?? (values.casia ? join(homedir(), ".cache", "xiexie", "casia-test.jsonl") : undefined);
if (input && !existsSync(input)) {
  console.error(`Handwriting dataset not found at ${input}`);
  if (values.casia) console.error("See docs/relaxed-benchmark.md for CASIA download and import instructions. Run npm run bench:relaxed without CASIA.");
  process.exit(1);
}
const data = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const chars = Object.keys(data);
const checker = makeChecker(data);

// Per-character seed keeps the same distortions across sample sizes.
function simulate(target) {
  let seed = target.codePointAt(0);
  const jitter = () => (seed = seed * 16807 % 2147483647) / 2147483647 - 0.5;
  const width = 1 + jitter() * 0.6;
  return data[target].medians.map(stroke => {
    const dx = jitter() * 80, dy = jitter() * 80;
    return stroke.map(([x, y]) => [x * width + dx + jitter() * 14, -y + dy + jitter() * 14]);
  });
}

function* builtIn() {
  const count = Number(values.count);
  if (!Number.isInteger(count) || count < 1 || count > chars.length) throw Error("Invalid character count");
  yield { target: "字", group: "phone", accept: true, ink: CURSIVE_ZI };
  yield { target: "西", group: "phone", accept: true, ink: [XI.top, XI.leftBottom, XI.hengZhe, XI.pie, XI.inR] };
  yield { target: "她", group: "phone", accept: true, ink: Object.values(TA).map(dense) };
  for (let i = 0; i < count; i++) {
    const target = chars[Math.floor(i * chars.length / count)];
    const ink = simulate(target);
    yield { target, group: "usual", accept: true, ink };
    yield { target, group: "mixed", accept: true, ink: [...ink].reverse().map((s, j) => j % 2 ? s : [...s].reverse()) };
    if (ink.length < 2) continue;
    yield { target, group: "joined", accept: true, ink: ink.flatMap((s, j) => j % 2 ? [] : [s.concat(ink[j + 1] ?? [])]) };
    yield { target, group: "unfinished", accept: false, ink: ink.slice(0, -1) };
  }
  for (const pair of ["未末", "土士", "日目", "大小", "人入", "牛午", "白自", "她他", "木本", "王玉", "鸟乌"]) {
    for (const target of pair) {
      const source = pair.replace(target, "");
      yield { target, source, group: "wrong", accept: false, ink: simulate(source) };
    }
  }
}

function* external(path) {
  const lines = readFileSync(path, "utf8").trim().split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    const row = JSON.parse(line);
    const valid = a => Array.isArray(a) && a.length > 0;
    if (!Object.hasOwn(data, row.target) || typeof row.target !== "string" ||
        typeof row.accept !== "boolean" || typeof row.group !== "string" || !row.group ||
        !valid(row.ink) || !row.ink.every(s => valid(s) && s.every(p => valid(p) && p.length === 2 && p.every(Number.isFinite)))) {
      throw Error("Invalid sample on line " + (i + 1));
    }
    yield row;
  }
}

checker.warm(Infinity);
const results = [], groups = new Map(), errors = new Map();
for (const { target, source, sample, group, accept, ink } of input ? external(input) : builtIn()) {
  const start = performance.now();
  const { ok, best, score, incomplete } = checker.check(ink, target);
  const ms = performance.now() - start;
  results.push({ target, source, sample, group, accept, ok, best, score, incomplete, ms });
  const key = JSON.stringify([group, accept]);
  if (!groups.has(key)) groups.set(key, { group, expected: accept ? "pass" : "reject", total: 0, accepted: 0, errors: 0 });
  const row = groups.get(key);
  if (accept || source) {
    row.top1 = (row.top1 ?? 0) + Number(best === (accept ? target : source));
  }
  row.total++;
  if (ok) row.accepted++;
  if (ok !== accept) {
    row.errors++;
    errors.set(target, (errors.get(target) ?? 0) + 1);
  }
}
const summary = [...groups.values()].map(r => ({ ...r, acceptedPct: +(100 * r.accepted / r.total).toFixed(2) }));
const times = results.map(r => r.ms).sort((a, b) => a - b);
const meanMs = times.reduce((a, b) => a + b, 0) / times.length;
const p95Ms = times[Math.ceil(times.length * 0.95) - 1];
if (values.json) console.log(JSON.stringify({ summary, meanMs, p95Ms, results }, null, 2));
else {
  console.table(summary);
  console.log(times.length, "checks, mean", meanMs.toFixed(1), "ms, p95", p95Ms.toFixed(1), "ms");
  console.log("Most errors by target", [...errors].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c, n]) => c + " " + n).join(", "));
}
