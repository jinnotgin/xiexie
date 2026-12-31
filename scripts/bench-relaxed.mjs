import process from "node:process";
import { homedir } from "node:os";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { parseArgs } from "node:util";
import { makeChecker } from "../src/features/practice/lib/relaxed.ts";
import { parseRelaxedModel } from "../src/lib/relaxedCnn.ts";
import { CURSIVE_ZI, XI, TA, dense } from "../tests/fixtures/relaxed.ts";

const { values } = parseArgs({ options: {
  all: { type: "boolean" },
  synthetic: { type: "boolean" },
  casia: { type: "boolean" },
  unfinished: { type: "boolean" },
  heuristic: { type: "boolean" },
  buckets: { type: "string" },
  bucket: { type: "string" },
  count: { type: "string", default: "32" },
  input: { type: "string" },
  json: { type: "boolean" },
} });

if (values.input && (values.synthetic || values.casia)) {
  console.error("Cannot combine --input with --synthetic or --casia.");
  process.exit(1);
}

if (values.unfinished && values.synthetic) {
  console.error("Cannot combine --unfinished with --synthetic: it cuts real handwriting short.");
  process.exit(1);
}

const casiaPath = join(homedir(), ".cache", "xiexie", "casia-test.jsonl");
const defaultBucketsPath = join(homedir(), ".cache", "xiexie", "casia-buckets.json");

let runSynthetic = false;
let runCasia = false;

if (values.input) {
  if (!existsSync(values.input)) {
    console.error(`Handwriting dataset not found at ${values.input}`);
    process.exit(1);
  }
} else {
  const explicitSuite = Boolean(values.synthetic || values.casia || values.unfinished);
  runSynthetic = explicitSuite ? Boolean(values.synthetic) : true;
  const wantCasia = explicitSuite ? Boolean(values.casia || values.unfinished) : true;
  const requireCasia = Boolean(values.casia || values.unfinished || (!explicitSuite && values.all));
  if (wantCasia && !existsSync(casiaPath)) {
    if (requireCasia) {
      console.error(`Handwriting dataset not found at ${casiaPath}`);
      console.error("See docs/freehand-benchmark.md for CASIA download and import instructions. Run npm run bench:synthetic without CASIA.");
      process.exit(1);
    }
    runCasia = false;
    console.error(`Note: local CASIA dataset not found at ${casiaPath}; running synthetic suite only. See docs/freehand-benchmark.md to add CASIA.`);
  } else {
    runCasia = wantCasia;
  }
}

if (values.buckets && !existsSync(values.buckets)) {
  console.error(`Bucket file not found at ${values.buckets}`);
  process.exit(1);
}
const bucketsPath = values.buckets ?? (runCasia && existsSync(defaultBucketsPath) ? defaultBucketsPath : undefined);

let bucketMap = null;
if (bucketsPath) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(bucketsPath, "utf8"));
  } catch (err) {
    console.error(`Failed to parse bucket file at ${bucketsPath}: ${err.message}`);
    process.exit(1);
  }
  if (!parsed || typeof parsed !== "object" || !parsed.samples || typeof parsed.samples !== "object" || Array.isArray(parsed.samples)) {
    console.error(`Invalid bucket file at ${bucketsPath}: expected a JSON object with a samples map.`);
    process.exit(1);
  }
  bucketMap = {
    samples: parsed.samples,
    order: Array.isArray(parsed.order) ? parsed.order.filter(g => typeof g === "string") : [],
    diagnostic: new Set(Array.isArray(parsed.diagnostic) ? parsed.diagnostic.filter(g => typeof g === "string") : []),
    default: new Set(Array.isArray(parsed.default) ? parsed.default.filter(g => typeof g === "string") : []),
  };
}

let includeAllBuckets = Boolean(values.all);
let bucketFilter = null;
if (values.bucket !== undefined) {
  const tokens = values.bucket.split(",").map(s => s.trim()).filter(Boolean);
  if (tokens.length === 0) {
    console.error("Invalid --bucket filter: provide one or more comma-separated bucket names.");
    process.exit(1);
  }
  if (tokens.includes("all")) {
    includeAllBuckets = true;
  } else {
    bucketFilter = new Set(tokens);
  }
}

const data = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const chars = Object.keys(data);
const model = values.heuristic ? null : (() => {
  const raw = gunzipSync(readFileSync("src/data/relaxed-cnn.bin.gz"));
  return parseRelaxedModel(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
})();
const checker = makeChecker(data, model);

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

function* suite() {
  if (values.input) {
    yield* external(values.input);
    return;
  }
  if (runSynthetic) yield* builtIn();
  if (runCasia) yield* external(casiaPath);
}

// Real writing with its last pen strokes still to come: a pass here is a character accepted too early.
// Very short ink is skipped, as what's left of it says little.
function* cutShort(ink) {
  if (ink.length >= 3) yield { suffix: " -1 stroke", ink: ink.slice(0, -1) };
  if (ink.length >= 5) yield { suffix: " -2 strokes", ink: ink.slice(0, -2) };
}

checker.warm(Infinity);
const results = [], groups = new Map(), errors = new Map(), seenGroups = new Set(), skippedDefaultBuckets = new Set();
function run({ target, source, sample, group, bucket, accept, ink, diagnostic, hasBucket }) {
  const expected = diagnostic ? "diagnostic" : (accept ? "pass" : "reject");
  const start = performance.now();
  const { ok, best, score, incomplete } = checker.check(ink, target);
  const ms = performance.now() - start;
  results.push({ target, source, sample, group, expected, accept, ok, best, score, incomplete, ms });
  const key = JSON.stringify([group, expected, hasBucket]);
  if (!groups.has(key)) groups.set(key, { group, expected, total: 0, accepted: 0, errors: 0, incomplete: 0, bucketed: hasBucket, bucket });
  const row = groups.get(key);
  if (accept || source) {
    row.top1 = (row.top1 ?? 0) + Number(best === (accept ? target : source));
  }
  row.total++;
  if (ok) row.accepted++;
  if (incomplete) row.incomplete++;
  if (!diagnostic && ok !== accept) {
    row.errors++;
    errors.set(target, (errors.get(target) ?? 0) + 1);
  }
}

for (const { target, source, sample, group: rawGroup, accept, ink } of suite()) {
  const hasBucket = Boolean(bucketMap && typeof sample === "string" && Object.hasOwn(bucketMap.samples, sample));
  const group = hasBucket ? bucketMap.samples[sample] : rawGroup;
  seenGroups.add(group);
  if (bucketFilter) {
    if (!bucketFilter.has(group)) continue;
  } else if (hasBucket && !includeAllBuckets && bucketMap.default.size > 0 && !bucketMap.default.has(group)) {
    skippedDefaultBuckets.add(group);
    continue;
  }
  const diagnostic = Boolean(bucketMap?.diagnostic.has(group));
  if (!values.unfinished) run({ target, source, sample, group, bucket: group, accept, ink, diagnostic, hasBucket });
  else if (accept && !diagnostic) {
    for (const cut of cutShort(ink)) run({ target, sample, group: group + cut.suffix, bucket: group, accept: false, ink: cut.ink, diagnostic, hasBucket });
  }
}

if (results.length === 0) {
  console.error(`No samples matched${values.bucket === undefined ? "" : ` --bucket ${values.bucket}`}. Available groups: ${[...seenGroups].sort().join(", ")}`);
  process.exit(1);
}

const bucketOrder = bucketMap?.order ?? [];
const orderIndex = g => {
  const idx = bucketOrder.indexOf(g);
  return idx === -1 ? bucketOrder.length : idx;
};
const orderedGroups = [...groups.values()].map((r, i) => ({ r, i }))
  .sort((a, b) => Number(a.r.bucketed) - Number(b.r.bucketed) || (a.r.bucketed ? orderIndex(a.r.bucket) - orderIndex(b.r.bucket) : 0) || a.i - b.i)
  .map(({ r }) => r);

const summary = orderedGroups.map(r => {
  const row = { ...r, acceptedPct: +(100 * r.accepted / r.total).toFixed(2) };
  delete row.bucketed;
  delete row.bucket;
  return row;
});
const times = results.map(r => r.ms).sort((a, b) => a - b);
const meanMs = times.reduce((a, b) => a + b, 0) / times.length;
const p95Ms = times[Math.ceil(times.length * 0.95) - 1];

if (values.json) {
  console.log(JSON.stringify({ summary, meanMs, p95Ms, results }, null, 2));
} else {
  console.table(summary);
  console.log(times.length, "checks, mean", meanMs.toFixed(1), "ms, p95", p95Ms.toFixed(1), "ms");
  const bucketedGroups = orderedGroups.filter(r => r.bucketed);
  if (bucketedGroups.length > 0) {
    const passGroups = bucketedGroups.filter(r => r.expected === "pass");
    const diagGroups = bucketedGroups.filter(r => r.expected === "diagnostic");
    const parts = [];
    if (passGroups.length > 0) {
      const acc = passGroups.reduce((s, r) => s + r.accepted, 0);
      const tot = passGroups.reduce((s, r) => s + r.total, 0);
      parts.push(`CASIA pass buckets (${passGroups.map(r => r.group).join(", ")}): ${acc}/${tot} = ${(100 * acc / tot).toFixed(2)}% accepted`);
    }
    if (diagGroups.length > 0) {
      const acc = diagGroups.reduce((s, r) => s + r.accepted, 0);
      const tot = diagGroups.reduce((s, r) => s + r.total, 0);
      parts.push(`diagnostic (${diagGroups.map(r => r.group).join(", ")}): ${acc}/${tot} = ${(100 * acc / tot).toFixed(2)}% accepted`);
    }
    if (parts.length > 0) console.log(parts.join(" | "));
  }
  if (values.unfinished) {
    const early = results.filter(r => r.ok).length;
    console.log(`Accepted too early: ${early}/${results.length} = ${(100 * early / results.length).toFixed(2)}% (lower is better)`);
  }
  if (skippedDefaultBuckets.size > 0) {
    console.log(`Skipped non-default bucket(s): ${[...skippedDefaultBuckets].join(", ")} (use --all, npm run bench:casia:all, or npm run bench:all to include)`);
  }
  console.log("Most errors by target", [...errors].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c, n]) => c + " " + n).join(", "));
}
