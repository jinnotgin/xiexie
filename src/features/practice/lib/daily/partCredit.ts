// What a wrong character is worth when it is nearly, or part of, the right one.
import { closeness } from "../closeness";
import { isFar, matchOf, type Ink } from "../../../../lib/daily";
import type { Verdict } from "../relaxed";

// Out of 100. A right character is worth RIGHT (src/lib/daily.ts) or more, and `marksFor` there holds these to its limits.
const PROBABLY = 60;   // most likely the right character, only too loose or joined up to be sure
const NEAR = 40;       // one stroke or one part wrong: 大 for 太, 晴 for 睛, 未 for 末, 清 for 情
const PARTLY = 20;     // less of it than that: the left side only, 眼 for 睛
const NEAR_SIDE = 0.5;   // with one side right, how much of the character that side has to be to count as near
const NEAR_ALIKE = 0.8;  // the same for strokes shared with a look-alike
const FIT = 0.18;      // as good a fit as Daily's own leniency allows
const LOOSE_FIT = 0.3, LOOSE_SHAPE = 70;  // a looser fit will do for "probably" when the shape is this close, out of 100
const PROBABLE_SHAPE = 50;
const PART_FIT = 70;   // how well a part has to match, out of 100
const UNREAD_FIT = 75;  // the same when the checker can't tell what the ink is
const ALIKE_SHARE = 0.6; // of unrelated pairs of characters, 0.5% share this much
const LEAST = 0.3;     // less of the character than this earns nothing

/** The best match between the ink and a run of the character's strokes, or all but one of them. */
function part(ink: Ink, medians: Ink, from: number, to: number) {
  const n = medians.length;
  let share = 0, fit = 0;
  const consider = (ref: Ink) => {
    const f = matchOf(closeness(ink, ref));
    if (f * ref.length > fit * share * n) { share = ref.length / n; fit = f; }
  };
  for (let k = Math.max(3, from, Math.ceil(n * LEAST)); k <= Math.min(to, n - 1); k++)
    for (let i = 0; i + k <= n; i++) consider(medians.slice(i, i + k));
  if (n - 1 >= Math.max(3, from) && n - 1 <= to) for (let i = 1; i < n - 1; i++) consider(medians.filter((_, k) => k !== i));
  return fit >= PART_FIT ? { share, fit } : { share: 0, fit: 0 };
}

/** A stroke as 8 evenly spaced points. */
function even(s: Ink[number]) {
  const at = [0];
  for (let i = 1; i < s.length; i++) at.push(at[i - 1] + Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]));
  return Array.from({ length: 8 }, (_, k) => {
    const d = at[at.length - 1] * k / 7;
    let i = 1;
    while (i < s.length - 1 && at[i] < d) i++;
    const t = (d - at[i - 1]) / ((at[i] - at[i - 1]) || 1);
    return [s[i - 1][0] + t * (s[i][0] - s[i - 1][0]), s[i - 1][1] + t * (s[i][1] - s[i - 1][1])];
  });
}

/** How many strokes two printed characters have in the same place, as a share of the longer one's. */
function shared(a: Ink, b: Ink): number {
  const A = a.map(even), B = b.map(even), pairs: [number, number, number][] = [];
  A.forEach((p, i) => B.forEach((q, j) => pairs.push([p.reduce((sum, x, k) => sum + Math.hypot(x[0] - q[k][0], x[1] - q[k][1]), 0) / 8, i, j])));
  const usedA = new Set<number>(), usedB = new Set<number>();
  for (const [far, i, j] of pairs.sort((x, y) => x[0] - y[0])) {
    if (far < 102 && !usedA.has(i) && !usedB.has(j)) { usedA.add(i); usedB.add(j); }
  }
  return usedA.size / Math.max(a.length, b.length);
}

/** How much of `a` is the same as `b` from its first stroke on, or up to its last: usually one side of it. */
function sameSide(a: Ink, b: Ink): number {
  const A = a.map(even), B = b.map(even), most = Math.min(a.length, b.length);
  const close = (p: number[][], q: number[][]) => p.reduce((sum, x, k) => sum + Math.hypot(x[0] - q[k][0], x[1] - q[k][1]), 0) / 8 < 120;
  let first = 0, last = 0;
  while (first < most && close(A[first], B[first])) first++;
  while (last < most && close(A[A.length - 1 - last], B[B.length - 1 - last])) last++;
  const n = Math.max(first, last);
  return n >= 2 && n < a.length && n / a.length >= 0.25 ? n / a.length : 0;
}

/** Marked wrong, yet the checker's first choice out of every character, with nothing seen missing. */
const isProbable = (shape: number, ch: string, v: Verdict): boolean =>
  v.best === ch && !v.incomplete && ((v.score <= FIT && shape >= PROBABLE_SHAPE) || (v.score <= LOOSE_FIT && shape >= LOOSE_SHAPE));

/**
 * 60, 40, 20 or 0 for a character marked wrong. What the checker reads the ink as decides what kind of miss it is.
 * Too little of the character, or one that shares few strokes with it, is worth nothing.
 */
export function partCredit(ink: Ink, ch: string, v: Verdict, strokes: (ch: string) => Ink): { credit: number; why: string } {
  const medians = strokes(ch), n = medians.length, whole = matchOf(closeness(ink, medians));
  const near = (why: string) => ({ credit: NEAR, why }), partly = (why: string) => ({ credit: PARTLY, why });
  const nothing = { credit: 0, why: "wrong" };
  if (!ink.length) return nothing;
  if (isProbable(whole, ch, v)) return { credit: PROBABLY, why: "probably right" };
  /** The ink is a run of the character's strokes. All but one of them is a stroke missing. */
  const some = (from: number, to: number, fit = PART_FIT) => {
    const p = part(ink, medians, from, to);
    return p.fit < fit ? nothing : Math.round(p.share * n) >= n - 1 ? near("one off") : partly("part");
  };
  // A side of a character is often not a character itself, so the checker has no good reading of it.
  const scrap = (fit?: number) => ink.length > n * 0.8 ? nothing : some(ink.length - 1, Math.ceil(n * 0.8), fit);
  if (v.best === ch) return v.score <= FIT && !isFar(whole) ? near("nearly") : scrap();
  if (v.bestScore > FIT) return scrap(UNREAD_FIT);
  const other = strokes(v.best), m = other.length;
  const side = sameSide(medians, other);
  // 眼 for 睛 has one side right. 门 for 问 is all there, just not all of it.
  const otherSideWrong = side > 0 && Math.round(side * n) < m && n - m !== 1;
  if (m < n && ink.length <= m + 1 && !otherSideWrong) {
    const p = some(m - 1, m + 1);
    if (p.credit) return n - m === 1 ? near("one off") : p;
  }
  const up = medians.map(s => s.map(([x, y]): [number, number] => [x, -y]));
  if (m === n + 1 && !isFar(whole) && part(up, other, n, n).fit) return near("one off");
  const same = isFar(whole) ? 0 : shared(medians, other);
  if (same >= NEAR_ALIKE) return near("alike");
  if (side >= NEAR_SIDE) return near("one side");
  return side ? partly("one side") : same >= ALIKE_SHARE ? partly("alike") : nothing;
}
