// Random play-throughs of the built app with Bombadil (rules in bombadil/spec.ts, how-to in TESTING.md).
//   npm run fuzz             one minute, on two phone sizes at once
//   npm run fuzz -- 10m      longer
//   npm run fuzz -- serve    only build and serve, to replay a run
// Everything stays on this machine: the build leaves out .env.local, so there are no analytics, sign-in or
// Google handwriting, and the daily runs on a new local database each time.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { build, loadEnv } from "vite";

const PORT = 8798, ORIGIN = `http://localhost:${PORT}/`;
const SIZES = { phone: [375, 629], small: [320, 568] };
const OUT = ".bombadil", DIST = join(OUT, "dist");
const arg = process.argv[2] ?? "1m";
if (arg !== "serve" && !/^\d+[smh]$/.test(arg)) {
  console.error("Usage: npm run fuzz [-- <time, like 90s or 10m> | serve]");
  process.exit(1);
}

const fail = message => { console.error(message); process.exit(1); };
// A server left over from before would be tested instead of this build.
await new Promise(res => {
  const probe = createServer().once("error", () => fail(`Port ${PORT} is in use. Is another fuzz run still going?`));
  probe.listen(PORT, () => probe.close(res));
});

const secrets = Object.entries(loadEnv("production", ".")).filter(([k, v]) => /KEY|TOKEN/.test(k) && v);
for (const k of Object.keys(process.env)) if (k.startsWith("VITE_")) delete process.env[k];
process.env.VITE_CLOUDFLARE_HOST = "";   // vite.config.ts reads .env files for this one itself
// Runs are silent. Muting the browser may not be enough, as macOS can speak the words itself.
const mute = { name: "mute", transformIndexHtml: () => [{ tag: "script", children: "if (window.speechSynthesis) speechSynthesis.speak = () => {};", injectTo: "head-prepend" }] };
const { output } = await build({ envDir: false, plugins: [mute], logLevel: "warn", build: { outDir: DIST, emptyOutDir: true } });
const code = output.map(f => f.code ?? "").join("\n");
for (const [k, v] of secrets) if (code.includes(v)) fail(`${k} ended up in the fuzz build, so it could send real data. Not running.`);

const chardata = JSON.parse(gunzipSync(readFileSync("src/data/chardata.json.gz")));
const words = JSON.parse(readFileSync("src/data/words.json", "utf8"));
writeFileSync(join(DIST, "fuzz-strokes.json"), JSON.stringify({
  words: Object.fromEntries(words.map(w => [`${w.p}|${w.e}`, w.w])),
  medians: Object.fromEntries([...new Set(words.flatMap(w => [...w.w]))].map(c => [c, chardata[c].medians])),
}));

const state = mkdtempSync(join(tmpdir(), "xiexie-fuzz-"));
const env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
const migrated = spawnSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--local", "--persist-to", state], { env, encoding: "utf8" });
if (migrated.status) fail(migrated.stdout + migrated.stderr);
// In its own process group, so stopping it also stops what npx and wrangler started.
const server = spawn("npx", ["wrangler", "pages", "dev", DIST, "--port", String(PORT), "--persist-to", state, "--binding", "DAILY_SEED=fuzz"],
  { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
for (const s of [server.stdout, server.stderr]) s.on("data", d => { log = (log + d).slice(-20000); });
process.on("exit", () => {
  try { process.kill(-server.pid); } catch { /* already gone */ }
  rmSync(state, { recursive: true, force: true });
});
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(130));

for (let i = 0; ; i++) {
  if (await fetch(ORIGIN + "api/daily").then(r => r.ok, () => false)) break;
  if (i > 60 || server.exitCode !== null) fail("The local server didn't start.\n" + log);
  await new Promise(res => setTimeout(res, 500));
}
if (arg === "serve") {
  console.log(`Serving the fuzz build at ${ORIGIN}. Ctrl+C stops it.`);
  await new Promise(() => {});
}

mkdirSync(join(OUT, "runs"), { recursive: true });
console.log(`Playing for ${arg} at ${Object.values(SIZES).map(s => s.join("×")).join(" and ")}…`);
const codes = await Promise.all(Object.entries(SIZES).map(([name, [width, height]]) => new Promise(res => {
  const trace = join(OUT, "runs", name);
  const run = spawn("npx", ["bombadil", "browser", "test", "--headless", "--time-limit", arg, "--width", String(width), "--height", String(height),
    "--output-path", trace, "--output-path-overwrite", ORIGIN, "bombadil/spec.ts"], { env });
  let text = "";
  for (const s of [run.stdout, run.stderr]) s.on("data", d => { text += d; });
  run.on("close", status => {
    writeFileSync(trace + ".log", text);
    const broken = {};
    for (const [, rule] of text.matchAll(/^(\w+) was violated/gm)) broken[rule] = (broken[rule] ?? 0) + 1;
    console.log(`\n${name}: ${status === 0 ? "every rule held" : Object.entries(broken).map(([r, n]) => `${r} broken ${n}×`).join(", ") || "the run failed, see the log"}`);
    if (status !== 0) console.log(`  npx bombadil browser inspect ${trace}\n  log: ${trace}.log`);
    res(status ?? 1);
  });
})));
process.exit(codes.every(c => c === 0) ? 0 : 1);
