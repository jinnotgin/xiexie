import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { gunzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { brokenLimits } from "../../scripts/bench-shared.mjs";

const chardata = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")).toString()) as Record<string, { medians: [number, number][][] }>;

function screenInk(char: string) {
  return chardata[char].medians.map(stroke => stroke.map(([x, y]) => [x, -y]));
}

function withTempDir(fn: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "xiexie-bench-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("explains how to obtain missing CASIA samples without running the synthetic suite", () => {
  withTempDir(home => {
    const result = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/bench-freehand.mjs", "--casia"], {
      env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("casia-test.jsonl");
    expect(result.stderr).toContain("docs/freehand-benchmark.md");
    expect(result.stderr).toContain("bench:synthetic");
    expect(result.stderr).not.toContain("Error:");
  });
});

it("defaults plain bench to synthetic with a note when CASIA is absent, while --all requires CASIA", () => {
  withTempDir(home => {
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    const plain = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/bench-freehand.mjs", "--count", "1", "--json"], {
      env, encoding: "utf8",
    });
    expect(plain.status).toBe(0);
    expect(plain.stderr).toContain("casia-test.jsonl");
    expect(plain.stderr).toContain("synthetic suite only");
    const parsed = JSON.parse(plain.stdout) as { summary: { group: string; daily: number }[]; failures: string[] };
    expect(parsed.failures).toEqual([]);
    expect(parsed.summary.find(r => r.group === "phone real")?.daily).toBeGreaterThan(0);
    expect(parsed.summary.map(r => r.group)).toContain("phone");
    expect(parsed.summary.map(r => r.group)).toContain("wrong");

    const all = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/bench-freehand.mjs", "--all", "--count", "1"], {
      env, encoding: "utf8",
    });
    expect(all.status).toBe(1);
    expect(all.stdout).toBe("");
    expect(all.stderr).toContain("casia-test.jsonl");
    expect(all.stderr).not.toContain("Error:");
  });
});

it("runs default buckets by default, treats diagnostic buckets without error counts, and supports --all and --bucket filtering", () => {
  withTempDir(dir => {
    const inputPath = join(dir, "samples.jsonl");
    const bucketsPath = join(dir, "buckets.json");
    const rows = [
      { target: "一", accept: true, group: "raw", sample: "s1", ink: screenInk("一") },
      { target: "大", accept: true, group: "raw", sample: "s2", ink: screenInk("大") },
      { target: "太", accept: true, group: "raw", sample: "s3", ink: screenInk("大") },
      { target: "木", accept: true, group: "raw", sample: "s4", ink: screenInk("木") },
    ];
    writeFileSync(inputPath, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
    writeFileSync(bucketsPath, JSON.stringify({
      version: 1,
      order: ["neat", "casual", "cursive", "messy"],
      default: ["neat", "casual", "messy"],
      diagnostic: ["messy"],
      samples: { s1: "casual", s2: "neat", s3: "messy", s4: "cursive" },
    }));

    const baseArgs = ["--experimental-strip-types", "scripts/bench-freehand.mjs", "--input", inputPath, "--buckets", bucketsPath, "--json"];
    const res = spawnSync(process.execPath, baseArgs, { encoding: "utf8" });

    expect(res.status).toBe(0);
    const out = JSON.parse(res.stdout) as {
      summary: { group: string; expected: string; total: number; accepted: number; errors: number; top1: number; incomplete: number; acceptedPct: number }[];
      results: { sample: string; group: string; expected: string; ok: boolean }[];
    };
    expect(out.summary.map(r => r.group)).toEqual(["neat", "casual", "messy"]);
    expect(out.summary[0]).toMatchObject({ group: "neat", expected: "pass", total: 1, errors: 0, incomplete: 0 });
    expect(out.summary[1]).toMatchObject({ group: "casual", expected: "pass", total: 1, errors: 0, incomplete: 0 });
    expect(out.summary[2]).toMatchObject({ group: "messy", expected: "diagnostic", total: 1, errors: 0, top1: 0, incomplete: 0 });
    expect(out.results.find(r => r.sample === "s3")).toMatchObject({ group: "messy", expected: "diagnostic", ok: false });

    const withAll = spawnSync(process.execPath, [...baseArgs, "--all"], { encoding: "utf8" });
    expect(withAll.status).toBe(0);
    const allOut = JSON.parse(withAll.stdout) as { summary: { group: string }[]; results: { sample: string }[] };
    expect(allOut.summary.map(r => r.group)).toEqual(["neat", "casual", "cursive", "messy"]);
    expect(allOut.results).toHaveLength(4);

    const bucketAll = spawnSync(process.execPath, [...baseArgs, "--bucket", "all"], { encoding: "utf8" });
    expect(bucketAll.status).toBe(0);
    const bucketAllOut = JSON.parse(bucketAll.stdout) as { summary: { group: string }[] };
    expect(bucketAllOut.summary.map(r => r.group)).toEqual(["neat", "casual", "cursive", "messy"]);

    const filtered = spawnSync(process.execPath, [...baseArgs, "--bucket", "neat,casual"], { encoding: "utf8" });
    expect(filtered.status).toBe(0);
    const filteredOut = JSON.parse(filtered.stdout) as { summary: { group: string }[]; results: { sample: string }[] };
    expect(filteredOut.summary.map(r => r.group)).toEqual(["neat", "casual"]);
    expect(filteredOut.results).toHaveLength(2);
  });
});

it("fails writing that passes too rarely and mistakes that pass too often, in Practice and Daily alike", () => {
  const row = (group: string, expected: string, acceptedPct: number, dailyPct: number) => ({ group, expected, acceptedPct, dailyPct });
  const limits = { good: [70, 80], bad: [5, 10] };
  expect(brokenLimits(limits, [row("good", "pass", 70, 80), row("bad", "reject", 5, 10), row("unlisted", "pass", 0, 0)])).toEqual([]);
  expect(brokenLimits(limits, [row("good", "pass", 69, 79), row("bad", "reject", 4, 11)])).toEqual([
    "good, Practice: 69% is under 70%", "good, Daily: 79% is under 80%", "bad, Daily: 11% is over 10%",
  ]);
});

it("exits cleanly when an explicit --buckets file is missing", () => {
  withTempDir(dir => {
    const missing = join(dir, "missing-buckets.json");
    const result = spawnSync(process.execPath, [
      "--experimental-strip-types", "scripts/bench-freehand.mjs",
      "--buckets", missing,
    ], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(missing);
    expect(result.stderr).not.toContain("Error:");
  });
});

it("cuts real writing short with --unfinished, expecting every cut to be rejected and skipping diagnostic buckets", () => {
  withTempDir(dir => {
    const inputPath = join(dir, "samples.jsonl");
    const bucketsPath = join(dir, "buckets.json");
    const rows = [
      { target: "大", accept: true, group: "raw", sample: "s1", ink: screenInk("大") },  // 3 strokes: one cut
      { target: "国", accept: true, group: "raw", sample: "s2", ink: screenInk("国") },  // 8 strokes: both cuts
      { target: "人", accept: true, group: "raw", sample: "s3", ink: screenInk("人") },  // 2 strokes: too short to cut
      { target: "国", accept: true, group: "raw", sample: "s4", ink: screenInk("国") },
    ];
    writeFileSync(inputPath, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
    writeFileSync(bucketsPath, JSON.stringify({
      order: ["neat", "casual", "messy"], diagnostic: ["messy"],
      samples: { s1: "casual", s2: "neat", s3: "neat", s4: "messy" },
    }));
    const args = ["--experimental-strip-types", "scripts/bench-freehand.mjs", "--unfinished"];
    const res = spawnSync(process.execPath, [...args, "--input", inputPath, "--buckets", bucketsPath, "--json"], { encoding: "utf8" });
    expect(res.status).toBe(0);
    const out = JSON.parse(res.stdout) as { summary: { group: string; expected: string; total: number }[] };
    expect(out.summary.map(r => [r.group, r.expected, r.total])).toEqual([
      ["neat -1 stroke", "reject", 1], ["neat -2 strokes", "reject", 1], ["neat -1 earlier", "reject", 2], ["casual -1 stroke", "reject", 1],
    ]);

    const mixed = spawnSync(process.execPath, [...args, "--synthetic"], { encoding: "utf8" });
    expect(mixed.status).toBe(1);
    expect(mixed.stderr).toContain("--unfinished");
  });
});

it("runs bench:overfit synthetic-only, rejects overlapping CASIA samples, and reports gaps on disjoint splits", () => {
  withTempDir(dir => {
    const baseArgs = ["--experimental-strip-types", "scripts/bench-overfit.mjs"];
    const syn = spawnSync(process.execPath, [...baseArgs, "--synthetic-only", "--count", "4", "--json"], { encoding: "utf8" });
    expect(syn.status).toBe(0);
    const synOut = JSON.parse(syn.stdout) as { synthetic: { group: string }[]; casia: unknown; passed: boolean };
    expect(synOut.synthetic.map(r => r.group)).toEqual([
      "disjoint-usual", "disjoint-mixed", "disjoint-joined", "disjoint-unfinished", "disjoint-wrong",
    ]);
    expect(synOut.casia).toBeNull();
    expect(synOut.passed).toBe(true);

    const seenPath = join(dir, "seen.jsonl");
    const holdoutOverlapPath = join(dir, "holdout-overlap.jsonl");
    const holdoutDisjointPath = join(dir, "holdout-disjoint.jsonl");
    const row1 = { target: "大", accept: true, group: "CASIA", sample: "s1", ink: screenInk("大") };
    const row2 = { target: "国", accept: true, group: "CASIA", sample: "s2", ink: screenInk("国") };
    writeFileSync(seenPath, JSON.stringify(row1) + "\n");
    writeFileSync(holdoutOverlapPath, JSON.stringify(row1) + "\n");
    writeFileSync(holdoutDisjointPath, JSON.stringify(row2) + "\n");

    const overlap = spawnSync(process.execPath, [
      ...baseArgs, "--count", "4", "--seen", seenPath, "--holdout", holdoutOverlapPath, "--json",
    ], { encoding: "utf8" });
    expect(overlap.status).toBe(1);
    expect(overlap.stderr.toLowerCase()).toContain("overlap");

    const disjoint = spawnSync(process.execPath, [
      ...baseArgs, "--count", "4", "--seen", seenPath, "--holdout", holdoutDisjointPath, "--json",
    ], { encoding: "utf8" });
    expect(disjoint.status).toBe(0);
    const disjointOut = JSON.parse(disjoint.stdout) as {
      casia: { overlap: number; accGap: number; top1Gap: number; unfGap: number };
      passed: boolean;
    };
    expect(disjointOut.casia.overlap).toBe(0);
    expect(typeof disjointOut.casia.accGap).toBe("number");
    expect(typeof disjointOut.casia.top1Gap).toBe("number");
    expect(typeof disjointOut.casia.unfGap).toBe("number");
    expect(disjointOut.passed).toBe(true);
  });
});
