// What both freehand benchmarks use: Daily's marking, the phone samples, and the limits that fail a run.
import { readFileSync } from "node:fs";
import { runnerImport } from "vite";

/** Daily's own marking. It imports browser-only loaders, so Vite reads it instead of Node. */
export async function loadMarkWith() {
  const { module } = await runnerImport("/src/features/practice/lib/mark.ts", { root: process.cwd(), configFile: false, logLevel: "error" });
  return module.markWith;
}

const fixture = name => JSON.parse(readFileSync(`tests/fixtures/${name}.json`, "utf8"));

/** One person's finger writing: real pen data, then traces of screenshots. `written` is false for ink that isn't its target. */
export function phoneSamples() {
  const real = fixture("phone-samples").attempts.flatMap(a => [...a.word].map((target, k) => ({ target, group: "phone real", ink: a.ink[k], written: true })));
  const traced = fixture("phone-traces").traces.map(t => t.wrote === t.target
    ? { target: t.target, group: "phone traced", ink: t.ink, written: true }
    : { target: t.target, source: t.wrote ?? "", group: "phone traced, wrong", ink: t.ink, written: false });
  return [...real, ...traced].filter(r => r.ink?.length);
}

const strokeLength = s => s.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - s[i][0], p[1] - s[i][1]), 0);

/**
 * The ink without one of its earlier strokes, once for each stroke of at least average length.
 * Without a shorter one the character often still reads, so passing that isn't clearly wrong.
 */
export function withoutEarlier(ink) {
  if (ink.length < 4) return [];
  const lengths = ink.map(strokeLength), average = lengths.reduce((a, b) => a + b, 0) / ink.length;
  return ink.slice(0, -1).flatMap((_, k) => lengths[k] >= average ? [ink.filter((_, i) => i !== k)] : []);
}

/** The character the ink most resembles besides the one written, or "" when there is none. */
export const lookalikeOf = (checker, ink, written) => {
  const { best, rival } = checker.check(ink, written, { needClean: true });
  return best && best !== written ? best : rival;
};

/** The [Practice, Daily] limits these summary rows break: a floor for writing that should pass, a ceiling for the rest. */
export function brokenLimits(limits, rows) {
  return rows.flatMap(({ group, expected, acceptedPct, dailyPct }) => (limits[group] ?? []).flatMap((limit, i) => {
    const pct = [acceptedPct, dailyPct][i], floor = expected === "pass";
    if (floor ? pct >= limit : pct <= limit) return [];
    return [`${group}, ${["Practice", "Daily"][i]}: ${pct}% is ${floor ? "under" : "over"} ${limit}%`];
  }));
}
