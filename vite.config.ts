/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

function git(cmd: string): string {
  try {
    return execSync(`git ${cmd}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}

// Stamps the built commit into <meta name="build-commit"> so a deployed page can be traced to its source.
const commit = (git("rev-parse --short HEAD") || "unknown") + (git("status --porcelain") ? "-dirty" : "");

export default defineConfig(({ mode }) => ({
  // Absolute base: with clean URLs a page like /library must still load /assets/..., not /library/assets/...
  base: "/",
  plugins: [
    vue(),
    {
      // The server imports its model as a compiled module, the way Cloudflare gives it. Only tests need this.
      name: "wasm-module",
      apply: () => !!process.env.VITEST,
      enforce: "pre",
      load: id => id.endsWith(".wasm") ? `import { readFileSync } from "node:fs";\nexport default new WebAssembly.Module(readFileSync(${JSON.stringify(id)}));` : null,
    },
    {
      name: "build-commit-meta",
      transformIndexHtml: () => [
        { tag: "meta", attrs: { name: "build-commit", content: commit }, injectTo: "head" },
      ],
    },
    {
      // Emits dist/sw.js from src/sw.js with the list of built files to precache, so the app works offline.
      name: "service-worker",
      apply: "build",
      generateBundle(_, bundle) {
        // _headers, _redirects and the 404 pages are for the hosts, which don't always serve them as files: precaching one could fail the install.
        const skip = /\.map$|^og-image\.png$|^_(headers|redirects)$|^404\.html$|-OFL\.txt$|^assets$/;
        const publicFiles = readdirSync("public").filter(f => !skip.test(f));
        const files = [...Object.keys(bundle), ...publicFiles].filter(f => !skip.test(f) && f !== "index.html");
        const precache = ["./", ...files.sort().map(f => "./" + f)];
        // VERSION changes whenever a bundle (content-hashed name) or a public file changes, so browsers pick up the new worker.
        const hash = createHash("sha256").update(precache.join("\n"));
        for (const f of publicFiles) hash.update(readFileSync("public/" + f));
        const version = hash.digest("hex").slice(0, 12);
        this.emitFile({
          type: "asset", fileName: "sw.js",
          source: `const VERSION = ${JSON.stringify(version)};\nconst PRECACHE = ${JSON.stringify(precache)};\nconst HOST = ${JSON.stringify(loadEnv(mode, ".").VITE_CLOUDFLARE_HOST ?? "")};\n` + readFileSync("src/sw.js", "utf8"),
        });
      },
    },
  ],
  // `npm run preview:cloudflare` runs the daily's server.
  server: { proxy: { "/api": "http://localhost:8788" } },
  assetsInclude: ["**/*.gz"],
  test: {
    include: ["tests/unit/**/*.test.ts"],
  },
}));
