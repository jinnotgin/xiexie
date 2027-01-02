import process from "node:process";
import { homedir } from "node:os";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { parseArgs } from "node:util";
import { makeChecker } from "../src/features/practice/lib/freehand.ts";
import { readFreehandModel } from "../tests/fixtures/freehandModel.ts";
import { loadMarkWith, lookalikeOf } from "./bench-shared.mjs";

const { values } = parseArgs({ options: {
  "synthetic-only": { type: "boolean" },
  heuristic: { type: "boolean" },
  engine: { type: "string" },
  count: { type: "string", default: "64" },
  seen: { type: "string" },
  holdout: { type: "string" },
  json: { type: "boolean" },
} });

const defaultSeenPath = join(homedir(), ".cache", "xiexie", "casia-test.jsonl");
const defaultHoldoutPath = join(homedir(), ".cache", "xiexie", "casia-holdout.jsonl");
const seenPath = values.seen ?? defaultSeenPath;
const holdoutPath = values.holdout ?? defaultHoldoutPath;

const data = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString());
const chars = Object.keys(data);
const count = Number(values.count);
if (!Number.isInteger(count) || count < 1) {
  console.error("Invalid --count: provide a positive integer.");
  process.exit(1);
}

const defaultIdx = new Set(Array.from({ length: 32 }, (_, i) => Math.floor(i * chars.length / 32)));
const disjointPool = chars.filter((_, i) => !defaultIdx.has(i));
if (count > disjointPool.length) {
  console.error(`Invalid --count: max disjoint characters is ${disjointPool.length}.`);
  process.exit(1);
}

// Heavier, independent learner-style distortions with shear and a different per-character seed.
function stressSimulate(target) {
  let seed = target.codePointAt(0) + 7919;
  const jitter = () => (seed = seed * 16807 % 2147483647) / 2147483647 - 0.5;
  const width = 1 + jitter() * 0.7;
  const shear = jitter() * 0.28;
  return data[target].medians.map(stroke => {
    const dx = jitter() * 95, dy = jitter() * 95;
    return stroke.map(([x, y]) => [x * width + (y - 450) * shear + dx + jitter() * 36, -y + dy + jitter() * 36]);
  });
}

function* disjointSynthetic() {
  for (let i = 0; i < count; i++) {
    const target = disjointPool[Math.floor(i * disjointPool.length / count)];
    const ink = stressSimulate(target);
    yield { target, group: "disjoint-usual", accept: true, ink };
    yield { target, group: "disjoint-mixed", accept: true, ink: [...ink].reverse().map((s, j) => j % 2 ? s : [...s].reverse()) };
    if (ink.length < 2) continue;
    yield { target, group: "disjoint-joined", accept: true, ink: ink.flatMap((s, j) => j % 2 ? [] : [s.concat(ink[j + 1] ?? [])]) };
    yield { target, group: "disjoint-unfinished", accept: false, ink: ink.slice(0, -1) };
  }
  // 11 confusable pairs not present in scripts/bench-freehand.mjs.
  for (const pair of ["天夫", "太犬", "千干", "刀力", "王主", "田由", "甲申", "贝见", "月用", "午干", "今令"]) {
    for (const target of pair) {
      const source = pair.replace(target, "");
      yield { target, source, group: "disjoint-wrong", accept: false, ink: stressSimulate(source) };
    }
  }
}

function readJsonl(path) {
  const raw = readFileSync(path, "utf8").trim();
  if (!raw) return [];
  return raw.split(/\r?\n/).map((line, i) => {
    const row = JSON.parse(line);
    const valid = a => Array.isArray(a) && a.length > 0;
    if (!Object.hasOwn(data, row.target) || typeof row.target !== "string" ||
        !valid(row.ink) || !row.ink.every(s => valid(s) && s.every(p => valid(p) && p.length === 2 && p.every(Number.isFinite)))) {
      throw Error(`Invalid sample on line ${i + 1} of ${path}`);
    }
    return row;
  });
}

function pct(num, den) {
  return den ? +(100 * num / den).toFixed(2) : 0;
}

const model = values.heuristic ? null : readFreehandModel(values.engine);
const checker = makeChecker(data, model);
const markWith = await loadMarkWith();
checker.warm(Infinity);

// Part 1: Disjoint synthetic stress suite.
const synGroups = new Map();
const synWrongFailures = [];
for (const { target, source, group, accept, ink } of disjointSynthetic()) {
  const expected = accept ? "pass" : "reject";
  const { ok, best, score, incomplete } = checker.check(ink, target);
  if (!synGroups.has(group)) {
    synGroups.set(group, { group, expected, total: 0, accepted: 0, errors: 0, incomplete: 0 });
  }
  const row = synGroups.get(group);
  if (accept || source) row.top1 = (row.top1 ?? 0) + Number(best === (accept ? target : source));
  row.total++;
  if (ok) row.accepted++;
  if (incomplete) row.incomplete++;
  if (ok !== accept) {
    row.errors++;
    if (group === "disjoint-wrong") synWrongFailures.push({ source, target, best, score });
  }
}
const synthetic = [...synGroups.values()].map(r => ({ ...r, acceptedPct: pct(r.accepted, r.total) }));
const byGroup = new Map(synthetic.map(r => [r.group, r]));

// Part 2: CASIA generalization audit. The holdout has other samples, but from the same 60 writers.
let casia = null;
const failures = [];
if (!values["synthetic-only"]) {
  const missingSeen = !existsSync(seenPath);
  const missingHoldout = !existsSync(holdoutPath);
  if (missingSeen || missingHoldout) {
    if (values.seen || values.holdout) {
      console.error(`Missing dataset: ${missingSeen ? seenPath : holdoutPath}`);
      process.exit(1);
    }
    console.error("Note: skipping CASIA generalization audit because a local dataset is missing.");
    if (missingHoldout) {
      console.error("Generate the holdout with: python3 scripts/import-casia.py --offset 51 --per-writer 25 --output ~/.cache/xiexie/casia-holdout.jsonl");
    }
  } else {
    const seenRows = readJsonl(seenPath);
    const holdoutRows = readJsonl(holdoutPath);
    const seenIds = new Set(seenRows.map(r => r.sample).filter(s => typeof s === "string"));
    let overlap = 0;
    for (const r of holdoutRows) {
      if (typeof r.sample === "string" && seenIds.has(r.sample)) overlap++;
    }
    if (overlap > 0) {
      console.error(`Dataset overlap detected: ${overlap} sample ID(s) appear in both ${seenPath} and ${holdoutPath}.`);
      process.exit(1);
    }

    const evalSplit = rows => {
      let accepted = 0, daily = 0, top1 = 0, incomplete = 0, alike = 0, alikeDaily = 0, alikeTotal = 0;
      let unf1Accepted = 0, unf1Total = 0, unf2Accepted = 0, unf2Total = 0;
      const times = [];
      for (const r of rows) {
        const t0 = performance.now();
        const v = checker.check(r.ink, r.target);
        times.push(performance.now() - t0);
        if (v.ok) accepted++;
        if (markWith(checker, r.ink, r.target)) daily++;
        const other = lookalikeOf(checker, r.ink, r.target);
        if (Object.hasOwn(data, other)) {
          alikeTotal++;
          if (checker.check(r.ink, other).ok) alike++;
          if (markWith(checker, r.ink, other)) alikeDaily++;
        }
        if (v.best === r.target) top1++;
        if (v.incomplete) incomplete++;
        if (r.ink.length >= 3) {
          unf1Total++;
          if (checker.check(r.ink.slice(0, -1), r.target).ok) unf1Accepted++;
        }
        if (r.ink.length >= 5) {
          unf2Total++;
          if (checker.check(r.ink.slice(0, -2), r.target).ok) unf2Accepted++;
        }
      }
      times.sort((a, b) => a - b);
      const meanMs = times.length ? +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(2) : 0;
      const p95Ms = times.length ? +times[Math.ceil(times.length * 0.95) - 1].toFixed(2) : 0;
      const unfAccepted = unf1Accepted + unf2Accepted;
      const unfTotal = unf1Total + unf2Total;
      return {
        total: rows.length,
        accepted,
        acceptedPct: pct(accepted, rows.length),
        dailyPct: pct(daily, rows.length),
        alikePct: pct(alike, alikeTotal),
        alikeDailyPct: pct(alikeDaily, alikeTotal),
        top1,
        top1Pct: pct(top1, rows.length),
        incomplete,
        meanMs,
        p95Ms,
        unfAccepted,
        unfTotal,
        unfPct: pct(unfAccepted, unfTotal),
        unf1Accepted,
        unf1Total,
        unf1Pct: pct(unf1Accepted, unf1Total),
        unf2Accepted,
        unf2Total,
        unf2Pct: pct(unf2Accepted, unf2Total),
      };
    };

    const seen = evalSplit(seenRows);
    const holdout = evalSplit(holdoutRows);
    const accGap = +(seen.acceptedPct - holdout.acceptedPct).toFixed(2);
    const top1Gap = +(seen.top1Pct - holdout.top1Pct).toFixed(2);
    const unfGap = +(holdout.unfPct - seen.unfPct).toFixed(2);
    casia = { overlap, seen, holdout, accGap, top1Gap, unfGap };
  }
}

// Guardrails.
if (byGroup.get("disjoint-wrong").accepted !== 0) {
  const detail = synWrongFailures.map(f => `${f.source}->${f.target}(best=${f.best},score=${f.score.toFixed(4)})`).join(", ");
  failures.push(`disjoint-wrong accepted ${byGroup.get("disjoint-wrong").accepted}/22 (must be 0): ${detail}`);
}
if (byGroup.get("disjoint-unfinished").acceptedPct > 10) {
  failures.push(`disjoint-unfinished ${byGroup.get("disjoint-unfinished").acceptedPct}% > 10%`);
}
if (byGroup.get("disjoint-usual").acceptedPct < 90) {
  failures.push(`disjoint-usual ${byGroup.get("disjoint-usual").acceptedPct}% < 90%`);
}
if (byGroup.get("disjoint-mixed").acceptedPct < 85) {
  failures.push(`disjoint-mixed ${byGroup.get("disjoint-mixed").acceptedPct}% < 85%`);
}
if (byGroup.get("disjoint-joined").acceptedPct < 90) {
  failures.push(`disjoint-joined ${byGroup.get("disjoint-joined").acceptedPct}% < 90%`);
}
if (casia) {
  // The gaps compare the splits with each other, so a change that hurts both alike only shows here.
  for (const [split, practice, daily] of [["seen", 80, 84], ["holdout", 82, 85]]) {
    const r = casia[split];
    if (r.acceptedPct < practice) failures.push(`CASIA ${split} accepted ${r.acceptedPct}% < ${practice}%`);
    if (r.dailyPct < daily) failures.push(`CASIA ${split} accepted in Daily ${r.dailyPct}% < ${daily}%`);
    if (r.alikePct > 2) failures.push(`CASIA ${split} accepted as look-alike ${r.alikePct}% > 2%`);
    if (r.alikeDailyPct > 2.5) failures.push(`CASIA ${split} accepted as look-alike in Daily ${r.alikeDailyPct}% > 2.5%`);
  }
  if (casia.accGap > 2.5) failures.push(`CASIA accGap ${casia.accGap}% > 2.5%`);
  if (casia.top1Gap > 2.5) failures.push(`CASIA top1Gap ${casia.top1Gap}% > 2.5%`);
  if (casia.holdout.unfPct > 5.5) failures.push(`CASIA holdout unfPct ${casia.holdout.unfPct}% > 5.5%`);
  if (casia.holdout.unf2Pct > 2.0) failures.push(`CASIA holdout unf2Pct ${casia.holdout.unf2Pct}% > 2.0%`);
}

const passed = failures.length === 0;
if (values.json) {
  console.log(JSON.stringify({ synthetic, casia, failures, passed }, null, 2));
} else {
  console.table(synthetic);
  if (casia) {
    const { seen, holdout } = casia;
    console.table([
      { split: "seen", total: seen.total, accepted: `${seen.accepted}/${seen.total}`, acceptedPct: seen.acceptedPct, dailyPct: seen.dailyPct, alikePct: seen.alikePct, alikeDailyPct: seen.alikeDailyPct, top1Pct: seen.top1Pct, incomplete: seen.incomplete, unfPct: seen.unfPct, unf1Pct: seen.unf1Pct, unf2Pct: seen.unf2Pct, meanMs: seen.meanMs, p95Ms: seen.p95Ms },
      { split: "holdout", total: holdout.total, accepted: `${holdout.accepted}/${holdout.total}`, acceptedPct: holdout.acceptedPct, dailyPct: holdout.dailyPct, alikePct: holdout.alikePct, alikeDailyPct: holdout.alikeDailyPct, top1Pct: holdout.top1Pct, incomplete: holdout.incomplete, unfPct: holdout.unfPct, unf1Pct: holdout.unf1Pct, unf2Pct: holdout.unf2Pct, meanMs: holdout.meanMs, p95Ms: holdout.p95Ms },
    ]);
    console.log(`Generalization gap (seen - holdout): acc=${casia.accGap.toFixed(2)}pp | top1=${casia.top1Gap.toFixed(2)}pp | unf(holdout - seen)=${casia.unfGap.toFixed(2)}pp | overlap=${casia.overlap}`);
  }
  if (passed) {
    console.log("Overfit check: PASS");
  } else {
    console.error("Overfit check: FAIL");
    for (const f of failures) console.error(`  - ${f}`);
  }
}

if (!passed) process.exit(1);
