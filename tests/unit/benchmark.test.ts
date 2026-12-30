import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { expect, it } from "vitest";

it("explains how to obtain missing CASIA samples without running the synthetic suite", () => {
  const home = mkdtempSync(join(tmpdir(), "xiexie-bench-"));
  try {
    const result = spawnSync(process.execPath, ["--experimental-strip-types", "scripts/bench-relaxed.mjs", "--casia"], {
      env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("casia-test.jsonl");
    expect(result.stderr).toContain("docs/relaxed-benchmark.md");
    expect(result.stderr).not.toContain("Error:");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
