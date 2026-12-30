import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { RESERVED } from "../../server/specialDays";
import { WORDS } from "../../src/data/words";

it("has every character of every word (if not: node scripts/brush-font.mjs)", () => {
  const has = new Set(readFileSync("src/assets/ma-shan-zheng.txt", "utf8"));
  const chars = new Set([...WORDS.map(w => w.w), ...RESERVED, "听写密到月日星期一二三四五六#0123456789"].join(""));
  expect([...chars].filter(c => !has.has(c))).toEqual([]);
});
