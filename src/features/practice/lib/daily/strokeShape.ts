// Finds a stroke that is clearly the wrong shape, which a whole-character average hides.
import type { Ink } from "../../../../lib/daily";

type P = { x: number; y: number };
const N = 24, TURN = 0.35;   // points per stroke, and the slant in radians that is just handwriting
const FLICK = 0.18;          // how much of either end may be a flick of the pen. A whole character is about 3 across
const NEARBY = 0.9;          // how far off a stroke can be and still be another one out of place
const STRAIGHT = 0.9;         // strokes with corners and hooks vary too much between writers to judge
const BACK = -0.6;           // cosine of a turn of about 127 degrees
const SHORT = 0.8;           // dots and short strokes come in any shape

/** A stroke as evenly spaced points, with its length. */
function even(s: Ink[number], flip: boolean): { p: P[]; length: number } {
  const at = [0];
  for (let i = 1; i < s.length; i++) at.push(at[i - 1] + Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]));
  const length = at[at.length - 1], y = flip ? -1 : 1;
  let i = 1;
  const p = Array.from({ length: N }, (_, k) => {
    if (s.length < 2) return { x: s[0][0], y: y * s[0][1] };
    const d = length * k / (N - 1);
    while (i < s.length - 1 && at[i] < d) i++;
    const t = (d - at[i - 1]) / ((at[i] - at[i - 1]) || 1);
    return { x: s[i - 1][0] + t * (s[i][0] - s[i - 1][0]), y: y * (s[i - 1][1] + t * (s[i][1] - s[i - 1][1])) };
  });
  return { p, length };
}

/** Puts the strokes' shared centre at 0 and their spread at 1, so that one long tail doesn't move the rest. */
function place(strokes: { p: P[]; length: number }[]) {
  const total = strokes.reduce((sum, s) => sum + s.length, 0) || 1;
  const mean = (f: (q: P) => number) => strokes.reduce((sum, s) => sum + s.length * s.p.reduce((a, q) => a + f(q), 0) / N, 0) / total;
  const cx = mean(q => q.x), cy = mean(q => q.y), size = Math.sqrt(mean(q => (q.x - cx) ** 2 + (q.y - cy) ** 2)) || 1;
  return strokes.map(s => ({ p: s.p.map(q => ({ x: (q.x - cx) / size, y: (q.y - cy) / size })), length: s.length / size }));
}

/** How far two strokes' shapes differ once moved, resized and slightly turned to fit, as a share of the stroke's length. */
function differ(a: P[], b: P[], length: number): number {
  const centre = (s: P[]) => {
    const x = s.reduce((n, q) => n + q.x, 0) / N, y = s.reduce((n, q) => n + q.y, 0) / N;
    return s.map(q => ({ x: q.x - x, y: q.y - y }));
  };
  const A = centre(a), B = centre(b), spread = (s: P[]) => s.reduce((n, q) => n + q.x ** 2 + q.y ** 2, 0);
  const one = (C: P[]) => {
    const dot = C.reduce((n, q, i) => n + q.x * B[i].x + q.y * B[i].y, 0), cross = C.reduce((n, q, i) => n + q.x * B[i].y - q.y * B[i].x, 0);
    const turn = Math.max(-TURN, Math.min(TURN, Math.atan2(cross, dot)));
    const size = Math.max(0, (dot * Math.cos(turn) + cross * Math.sin(turn)) / (spread(C) || 1));
    return Math.sqrt(C.reduce((n, q, i) => n + (size * (q.x * Math.cos(turn) - q.y * Math.sin(turn)) - B[i].x) ** 2
      + (size * (q.x * Math.sin(turn) + q.y * Math.cos(turn)) - B[i].y) ** 2, 0) / N);
  };
  return Math.min(one(A), one(A.slice().reverse())) / (length || 1);
}

const mid = (s: P[]): P => ({ x: s.reduce((n, q) => n + q.x, 0) / N, y: s.reduce((n, q) => n + q.y, 0) / N });
/** Where the pen doubles back near an end, on its way to or from another stroke, as lengths to cut off. */
function doubled(s: P[], length: number): [number, number] {
  let from = 0, to = N - 1;
  for (let i = 2; i < N - 2; i++) {
    const ax = s[i].x - s[i - 2].x, ay = s[i].y - s[i - 2].y, bx = s[i + 2].x - s[i].x, by = s[i + 2].y - s[i].y;
    if (ax * bx + ay * by > BACK * Math.hypot(ax, ay) * Math.hypot(bx, by)) continue;
    if (i < N * 0.4) from = i; else if (i > N * 0.6) to = Math.min(to, i);
  }
  return [from / (N - 1) * length, (1 - to / (N - 1)) * length];
}
/** The stroke with a little cut from either end. */
function cut(s: P[], length: number, from: number, to: number): P[] {
  const a = from / length * (N - 1), b = (1 - to / length) * (N - 1);
  return Array.from({ length: N }, (_, k) => {
    const d = a + (b - a) * k / (N - 1), i = Math.min(N - 2, Math.floor(d)), t = d - i;
    return { x: s[i].x + t * (s[i + 1].x - s[i].x), y: s[i].y + t * (s[i + 1].y - s[i].y) };
  });
}

/**
 * How badly each of the character's strokes is shaped, for those drawn as a stroke of their own.
 * Joined-up strokes, and strokes drawn in pieces, can't be compared one to one and are left out.
 */
function strokeShapes(ink: Ink, medians: Ink): { off: number; length: number }[] {
  const drawn = place(ink.filter(s => s.length > 1).map(s => even(s, false))), ref = place(medians.map(s => even(s, true)));
  const owns = drawn.map(() => [] as number[]);
  ref.forEach((r, k) => {
    // The drawn stroke that lies nearest along this one's whole path.
    let best = -1, least = Infinity;
    drawn.forEach((d, i) => {
      const gap = r.p.reduce((sum, q) => sum + Math.min(...d.p.map(t => Math.hypot(t.x - q.x, t.y - q.y))), 0) / N;
      if (gap < least) { least = gap; best = i; }
    });
    if (best >= 0) owns[best].push(k);
  });
  // Next to a stroke that was joined to another, this one may hold part of it too.
  const alone = (k: number) => k < 0 || k >= ref.length || owns.some(ks => ks.length === 1 && ks[0] === k);
  return owns.flatMap((ks, i) => {
    const k = ks[0];
    if (ks.length !== 1 || !alone(k - 1) || !alone(k + 1)) return [];
    const r = ref[k], share = drawn[i].length / (r.length || 1);
    // Most of the drawn stroke has to lie near this one too, or it is on its way to somewhere else.
    const stray = drawn[i].p.reduce((sum, q) => sum + Math.min(...r.p.map(t => Math.hypot(t.x - q.x, t.y - q.y))), 0) / N;
    if (r.length < SHORT || Math.hypot(r.p[N - 1].x - r.p[0].x, r.p[N - 1].y - r.p[0].y) < STRAIGHT * r.length) return [];
    const ends = [0, FLICK / 2, FLICK].filter(e => e < drawn[i].length / 3), middle = mid(drawn[i].p), d = drawn[i], [head, tail] = doubled(d.p, d.length);
    // It may be another stroke nearby, out of order or out of place. Only a shape that suits none of them is wrong.
    const near = ref.filter(o => o === r || (o.length > r.length / 2 && Math.hypot(mid(o.p).x - middle.x, mid(o.p).y - middle.y) < NEARBY));
    const off = Math.min(...near.flatMap(o => ends.flatMap(a => ends.map(b => differ(cut(d.p, d.length, head + a, tail + b), o.p, o.length)))));
    return share < 0.6 || share > 2 || stray > 0.35 ? [] : [{ off, length: r.length }];
  });
}

const BENT = 0.055, WRONG = 0.085;  // the worst stroke's measure where neatness starts to drop, and where none is left
/** What is left of a right character's neatness, 1 to 0, when a stroke that should be straight is plainly bent. */
export function shapeKept(ink: Ink, medians: Ink): number {
  const worst = Math.max(0, ...strokeShapes(ink, medians).map(s => s.off * Math.min(1, s.length)));
  return 1 - Math.min(1, Math.max(0, (worst - BENT) / (WRONG - BENT)));
}
