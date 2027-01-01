import { expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (f: string) => readFileSync(f, "utf8");
const pages = [...read("src/app/router.ts").matchAll(/path: "(\/[a-z]+)"/g)].map(m => m[1]);

// Both hosts answer 404 for a page they haven't been told about, so a new one has to be in all three lists.
it("has every page of the app on both hosts, and nothing else", () => {
  expect(pages).toContain("/daily");
  const rewrites: { regex: string; destination: string }[] = JSON.parse(read("firebase.json")).hosting.rewrites;
  const onFirebase = (path: string) => rewrites.some(r => new RegExp(r.regex).test(path));
  const onCloudflare = read("public/_redirects").split("\n").filter(l => l.startsWith("/")).map(l => l.split(" "));
  for (const page of pages) for (const path of [page, page + "/"]) {
    expect(onFirebase(path), path).toBe(true);
    expect(onCloudflare).toContainEqual([path, "/", "200"]);
  }
  expect(onCloudflare).toHaveLength(pages.length * 2);
  for (const path of ["/nope", "/daily/nope", "/assets/index-old.js", "/sw.js"]) expect(onFirebase(path), path).toBe(false);
});

it("never lets a browser keep Firebase's answers for long, as its 404s get the same headers", () => {
  const { headers }: { headers: { headers: { key: string; value: string }[] }[] } = JSON.parse(read("firebase.json")).hosting;
  for (const { key, value } of headers.flatMap(r => r.headers)) if (key === "Cache-Control") expect(value).toMatch(/^(no-cache|public, max-age=60)$/);
});
