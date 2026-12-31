/* =========================================================
   Relaxed mode: checks a whole handwritten character at once, so
   joined-up (cursive) strokes still count. Pure functions: the
   stroke data is passed in, so the rules can be unit-tested.

   The pen's whole journey, including the jumps between strokes,
   becomes one path, and so does each reference, from its stroke
   medians. Cursive writing is the reference path with some jumps
   inked in, so the two line up under dynamic time warping (DTW).
   Stroke order and direction don't matter: the ink is also tried
   with its strokes matched one to one to the reference's, put in
   that order and turned to run that way. A second measure, how much
   ink runs which way in each part of the character, ignores order
   altogether. For the finalists, an order-free oriented Chamfer
   distance between inked point clouds penalises missing or extra
   strokes that path warping can gloss over.

   A check runs in three steps:
   1. Sweep every character cheaply and keep a shortlist.
   2. Fit the shortlist, then nudge the ink (shift, stretch, slant)
      towards each of the best and fit again, so everyday slant and
      proportions cost little. Bigger nudges cost more. Finalists are
      then scored with the oriented Chamfer distance added.
   3. The ink passes when the target fits it better than (or nearly
      as well as) every other character, and none of the target's
      strokes looks unwritten (so it waits for the last stroke).
   ========================================================= */

import { predictRelaxedCnn, type RelaxedModel } from "../../../lib/relaxedCnn.ts";

/** Points as [x, y]. Ink is in screen space (y down); medians are Make Me a Hanzi space (y up). */
export type Pt = [number, number];
export interface CharMedians { medians: Pt[][] }

export interface Verdict {
  ok: boolean;
  rank: number;       // the target's place among all characters, 1 = best fit
  score: number;      // the target's DTW cost, lower = closer
  best: string;       // the best-fitting character
  bestScore: number;
  rival: string;      // the best-fitting character other than the target
  rivalScore: number;
  incomplete: boolean; // a close fit, but the target minus a stroke fits better: not finished yet
  clean: boolean;     // passed with room to spare: a close fit, and clearly not the look-alike
}

const N = 64;          // points per path for the proper fits
const N_COARSE = 20;   // points per path for the first sweep over every character
const BAND = 0.3;      // DTW warping window, as a fraction of the path
const BAND_COARSE = 0.25;
// Shortlist: the best few by each measure of the sweep, then the best of those get the nudged fit.
const SHORT_PATH = 20, SHORT_DIR = 16, SHORT_UNDIRECTED = 12;
const FINALISTS = 14;
// What a pair of aligned points costs, besides the distance between them.
const COS_WEIGHT = 0.4;       // per (1 - cos theta) between headings: gentler on slant, sharper on reversals
const OFFSET_WEIGHT = 0.5;    // per unit between their offsets from the path around them (local shape)
const AIR_LENGTH = 0.4;       // jumps are shortened to this: where the pen flies matters less than what it draws
const AIR_AIR = 0.5;          // both in the air: only this much of the distance counts
const AIR_OVER_INK = 0.12;    // the ink jumps where the reference draws: something may be missing
const INK_OVER_AIR = 0.024;   // the ink draws where the reference jumps: just a joined-up stroke
const DIR_WEIGHT = 0.18;      // the direction maps' share of the score
const REORDER_PENALTY = 0.004; // tiny nudge against scrambling strokes to fit a wrong look-alike
const CLOUD_POINTS = 48;       // inked points sampled for order-free oriented Chamfer distance
const CHAMFER_WEIGHT = 0.35;   // Chamfer distance's share of the finalist score
const CHAMFER_HEADING = 0.14;  // heading mismatch weight inside Chamfer point matching
// Acceptance, calibrated on CASIA handwriting and simulated writing (docs/freehand-benchmark.md).
const SCORE_SCALE = 0.568; // brings the raw cost onto the scale the limits here and in inkCheck.ts use
const MAX_SCORE = 0.15;   // beyond this the ink is a different shape altogether
const NEAR_BEST = 1.03;   // the target may trail the best fit by this factor...
const NEAR_RANK = 3;      // ...if it is still among the top few
// A clean pass, the bar for full marks.
const CLEAN_SCORE = 0.1;  // the target fits at least this well...
const CLEAN_MARGIN = 1.1; // ...and the nearest look-alike fits this much worse
const EXACT = 0.01;       // a (raw) fit this close is the reference itself: ratios between fits mean nothing
const FINISHED_FIT = 0.9; // for looksFinished: a stroke-short fit beating the whole by this much means unfinished
// Hybrid CNN + geometry scoring (used when a RelaxedModel is passed to makeChecker).
const HYBRID_GEOM_W = 0.88;
const HYBRID_CNN_W = 0.105;
const HYBRID_NLL_CAP = 2.0;
const HYBRID_GEOM_MAX = 0.170;
const HYBRID_GEOM_TIE_PROB = 0.60; // when CNN top-1 confidence is below this, let geometry break top-3 ties symmetrically
const HYBRID_GEOM_TIE_MAX = 0.115;

/** A resampled path: position, unit heading, offset from the path around it, and the stroke it belongs to (-1 = pen in the air). */
interface Path { x: Float32Array; y: Float32Array; ux: Float32Array; uy: Float32Array; ox: Float32Array; oy: Float32Array; s: Int16Array }

/** A stroke at a few evenly spaced points, with its unit heading at each. */
interface Sampled { x: Float32Array; y: Float32Array; ux: Float32Array; uy: Float32Array }

/** Evenly spaced inked points (no air jumps) with smoothed unit headings for order-free Chamfer matching. */
interface Cloud { x: Float32Array; y: Float32Array; ux: Float32Array; uy: Float32Array }

/** How much ink runs in each of 8 directions (and 4, ignoring which way round) in each part of the character. Unit length. */
interface DirMap { d8: Float32Array; d4: Float32Array }

/** Everything the fits need to know about a set of normalised strokes. */
interface Shape { strokes: Pt[][]; samples: Sampled[]; path: Path; dirs: DirMap; cloud: Cloud }

const dist = (p: Pt, q: Pt) => Math.hypot(q[0] - p[0], q[1] - p[1]);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

const ASPECT = 0.65;     // how far width and height are evened out: 0 keeps the proportions, 1 makes a square
const HALVES = 0.3;      // how far the two halves either side of the centre are evened out
const MIN_SPREAD = 0.25; // a flat character (一) keeps at least this share of its size the other way

/**
 * Centres strokes on their centre of mass and scales them by how far the ink spreads, y up.
 * Unlike a bounding box, one long tail or stray flick hardly moves it. Proportions are partly
 * evened out, across the whole character and between its halves.
 */
function normalize(strokes: Pt[][], flipY: boolean): Pt[][] {
  const pts = flipY ? strokes.map(s => s.map(([x, y]): Pt => [x, -y])) : strokes;
  let total = 0, cx = 0, cy = 0;
  for (const s of pts) {
    if (s.length === 1) { total += 1e-3; cx += s[0][0] * 1e-3; cy += s[0][1] * 1e-3; }
    for (let i = 1; i < s.length; i++) {
      const len = dist(s[i - 1], s[i]);
      total += len;
      cx += (s[i][0] + s[i - 1][0]) / 2 * len;
      cy += (s[i][1] + s[i - 1][1]) / 2 * len;
    }
  }
  if (!total) return pts.map(s => s.map((): Pt => [0, 0]));
  cx /= total; cy /= total;
  /** Spread along one axis, and the factors that scale each side of the centre. */
  const spread = (axis: 0 | 1, c: number) => {
    const sq = [0, 0], w = [0, 0];
    for (const s of pts) for (let i = 1; i < s.length; i++) {
      const p = s[i - 1][axis] - c, q = s[i][axis] - c, len = dist(s[i - 1], s[i]), side = p + q < 0 ? 0 : 1;
      sq[side] += len * (p * p + p * q + q * q) / 3;
      w[side] += len;
    }
    const all = Math.sqrt((sq[0] + sq[1]) / total);
    const sides = sq.map((v, k) => Math.pow(clamp(all / ((w[k] > 1e-6 && Math.sqrt(v / w[k])) || all || 1), 0.65, 1.55), HALVES));
    return { all, sides };
  };
  const X = spread(0, cx), Y = spread(1, cy);
  const size = Math.sqrt((X.all ** 2 + Y.all ** 2) / 2) || 1;
  // sqrt(12): an even spread of ink then fills about a unit box.
  const scale = (all: number) => 1 / (Math.sqrt(12) * Math.pow(Math.max(all, MIN_SPREAD * size), ASPECT) * Math.pow(size, 1 - ASPECT));
  const kx = scale(X.all), ky = scale(Y.all);
  return pts.map(s => s.map(([x, y]): Pt => [
    (x - cx) * kx * X.sides[x < cx ? 0 : 1],
    (y - cy) * ky * Y.sides[y < cy ? 0 : 1],
  ]));
}

function toPath(strokes: Pt[][], n: number): Path {
  const segs: { p: Pt; q: Pt; s: number; from: number; to: number }[] = [];
  let cum = 0, last: Pt | null = null;
  const add = (p: Pt, q: Pt, s: number, len: number) => { segs.push({ p, q, s, from: cum, to: cum + len }); cum += len; };
  strokes.forEach((st, s) => {
    if (!st.length) return;
    if (last) {
      const len = dist(last, st[0]) * AIR_LENGTH;
      if (len > 1e-9) add(last, st[0], -1, len);
    }
    if (st.length === 1) add(st[0], st[0], s, 1e-4);
    for (let i = 1; i < st.length; i++) {
      const len = dist(st[i - 1], st[i]);
      if (len > 1e-9) add(st[i - 1], st[i], s, len);
    }
    last = st[st.length - 1];
  });
  const f = () => new Float32Array(n);
  const out: Path = { x: f(), y: f(), ux: f(), uy: f(), ox: f(), oy: f(), s: new Int16Array(n) };
  if (!segs.length) return out;
  const { x, y, ux, uy, s } = out;
  for (let k = 0, j = 0; k < n; k++) {
    const d = cum * k / (n - 1);
    while (j < segs.length - 1 && segs[j].to < d) j++;
    const { p, q, from, to } = segs[j], r = (d - from) / ((to - from) || 1);
    x[k] = p[0] + (q[0] - p[0]) * r;
    y[k] = p[1] + (q[1] - p[1]) * r;
    const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
    if (len > 1e-9) { ux[k] = dx / len; uy[k] = dy / len; } else { ux[k] = 1; uy[k] = 0; }
    s[k] = segs[j].s;
  }
  const w = Math.max(2, Math.round(n * 0.1));
  for (let k = 0; k < n; k++) {
    // Heading over the neighbouring points of the same stroke, so jitter doesn't sway it.
    const prev = k > 0 && s[k - 1] === s[k] ? k - 1 : k, next = k < n - 1 && s[k + 1] === s[k] ? k + 1 : k;
    const dx = x[next] - x[prev], dy = y[next] - y[prev], len = Math.hypot(dx, dy);
    if (len > 1e-5) { ux[k] = dx / len; uy[k] = dy / len; }
    const lo = Math.max(0, k - w), hi = Math.min(n - 1, k + w);
    let mx = 0, my = 0;
    for (let t = lo; t <= hi; t++) { mx += x[t]; my += y[t]; }
    out.ox[k] = x[k] - mx / (hi - lo + 1);
    out.oy[k] = y[k] - my / (hi - lo + 1);
  }
  return out;
}

const GRID = 8, GRID_HALF = 0.55; // the direction map's cells per side, and how far from the centre it reaches

function dirMap(strokes: Pt[][]): DirMap {
  const cells = GRID * GRID, raw = new Float32Array(cells * 8);
  const toCell = (v: number) => clamp((v + GRID_HALF) * (GRID - 1) / (2 * GRID_HALF), 0, GRID - 1.0001);
  for (const s of strokes) for (let i = 1; i < s.length; i++) {
    const [x0, y0] = s[i - 1], dx = s[i][0] - x0, dy = s[i][1] - y0, len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    // Each bit of ink is shared between the two nearest directions and the four nearest cells.
    const dir = (Math.atan2(dy, dx) / (2 * Math.PI) + 1) * 8, d0 = Math.floor(dir), fd = dir - d0, b0 = d0 % 8, b1 = (d0 + 1) % 8;
    const steps = Math.ceil(len / 0.03), w = len / steps;
    for (let t = 0; t < steps; t++) {
      const u = (t + 0.5) / steps, gx = toCell(x0 + dx * u), gy = toCell(y0 + dy * u);
      const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
      const put = (cell: number, share: number) => {
        raw[cell * 8 + b0] += share * w * (1 - fd);
        raw[cell * 8 + b1] += share * w * fd;
      };
      put(iy * GRID + ix, (1 - fx) * (1 - fy));
      put(iy * GRID + ix + 1, fx * (1 - fy));
      put((iy + 1) * GRID + ix, (1 - fx) * fy);
      put((iy + 1) * GRID + ix + 1, fx * fy);
    }
  }
  // Square roots, so one long stroke doesn't drown out the short ones.
  const d8 = raw.map(Math.sqrt), d4 = new Float32Array(cells * 4);
  for (let c = 0; c < cells; c++) for (let b = 0; b < 4; b++) d4[c * 4 + b] = Math.sqrt(raw[c * 8 + b] + raw[c * 8 + b + 4]);
  const unit = (v: Float32Array) => { const k = 1 / (Math.sqrt(dot(v, v)) || 1); return v.map(e => e * k); };
  return { d8: unit(d8), d4: unit(d4) };
}

const SAMPLES = 6; // points per stroke when matching strokes one to one

function sampleStroke(st: Pt[]): Sampled {
  const f = () => new Float32Array(SAMPLES), out: Sampled = { x: f(), y: f(), ux: f(), uy: f() };
  if (st.length === 1) { out.x.fill(st[0][0]); out.y.fill(st[0][1]); return out; }
  const cum = [0];
  for (let i = 1; i < st.length; i++) cum.push(cum[i - 1] + dist(st[i - 1], st[i]));
  for (let k = 0, j = 0; k < SAMPLES; k++) {
    const d = cum[cum.length - 1] * k / (SAMPLES - 1);
    while (j < st.length - 2 && cum[j + 1] < d) j++;
    const r = (d - cum[j]) / ((cum[j + 1] - cum[j]) || 1);
    out.x[k] = st[j][0] + (st[j + 1][0] - st[j][0]) * r;
    out.y[k] = st[j][1] + (st[j + 1][1] - st[j][1]) * r;
  }
  for (let k = 0; k < SAMPLES; k++) {
    const p = Math.max(0, k - 1), q = Math.min(SAMPLES - 1, k + 1);
    const dx = out.x[q] - out.x[p], dy = out.y[q] - out.y[p], len = Math.hypot(dx, dy) || 1;
    out.ux[k] = dx / len; out.uy[k] = dy / len;
  }
  return out;
}

/** Samples inked segments uniformly (skipping air jumps) with within-stroke smoothed unit tangents. */
function inkCloud(strokes: Pt[][]): Cloud {
  const segs: { x0: number; y0: number; x1: number; y1: number; si: number; d0: number; d1: number }[] = [];
  let cum = 0;
  strokes.forEach((st, si) => {
    if (st.length === 1) {
      segs.push({ x0: st[0][0], y0: st[0][1], x1: st[0][0], y1: st[0][1], si, d0: cum, d1: cum + 1e-4 });
      cum += 1e-4;
      return;
    }
    for (let i = 1; i < st.length; i++) {
      const len = dist(st[i - 1], st[i]);
      if (len > 1e-9) {
        segs.push({ x0: st[i - 1][0], y0: st[i - 1][1], x1: st[i][0], y1: st[i][1], si, d0: cum, d1: cum + len });
        cum += len;
      }
    }
  });
  const f = () => new Float32Array(CLOUD_POINTS);
  const sArr = new Int16Array(CLOUD_POINTS), out: Cloud = { x: f(), y: f(), ux: f(), uy: f() };
  if (!segs.length) return out;
  for (let k = 0, j = 0; k < CLOUD_POINTS; k++) {
    const d = cum * (k + 0.5) / CLOUD_POINTS;
    while (j < segs.length - 1 && segs[j].d1 < d) j++;
    const g = segs[j], r = (d - g.d0) / ((g.d1 - g.d0) || 1);
    out.x[k] = g.x0 + (g.x1 - g.x0) * r;
    out.y[k] = g.y0 + (g.y1 - g.y0) * r;
    sArr[k] = g.si;
    const dx = g.x1 - g.x0, dy = g.y1 - g.y0, len = Math.hypot(dx, dy);
    if (len > 1e-9) { out.ux[k] = dx / len; out.uy[k] = dy / len; } else { out.ux[k] = 1; out.uy[k] = 0; }
  }
  for (let k = 0; k < CLOUD_POINTS; k++) {
    const prev = k > 0 && sArr[k - 1] === sArr[k] ? k - 1 : k;
    const next = k < CLOUD_POINTS - 1 && sArr[k + 1] === sArr[k] ? k + 1 : k;
    const dx = out.x[next] - out.x[prev], dy = out.y[next] - out.y[prev], len = Math.hypot(dx, dy);
    if (len > 1e-6) { out.ux[k] = dx / len; out.uy[k] = dy / len; }
  }
  return out;
}

/** Symmetric mean nearest-neighbour distance between two oriented ink clouds. */
function inkChamfer(a: Cloud, b: Cloud): number {
  const half = (P: Cloud, Q: Cloud) => {
    let sum = 0;
    for (let i = 0; i < CLOUD_POINTS; i++) {
      const px = P.x[i], py = P.y[i], pux = P.ux[i], puy = P.uy[i];
      let best = Infinity;
      for (let j = 0; j < CLOUD_POINTS; j++) {
        const dx = px - Q.x[j], dy = py - Q.y[j];
        const c = Math.sqrt(dx * dx + dy * dy) + CHAMFER_HEADING * (1 - (pux * Q.ux[j] + puy * Q.uy[j]));
        if (c < best) best = c;
      }
      sum += best;
    }
    return sum / CLOUD_POINTS;
  };
  return 0.5 * (half(a, b) + half(b, a));
}

const shapeOf = (strokes: Pt[][]): Shape =>
  ({ strokes, samples: strokes.map(sampleStroke), path: toPath(strokes, N), dirs: dirMap(strokes), cloud: inkCloud(strokes) });

/** The Hungarian algorithm: the cheapest way to give every row its own column (rows <= cols). Returns each row's column. */
function assign(cost: Float64Array, rows: number, cols: number): Int32Array {
  const u = new Float64Array(rows + 1), v = new Float64Array(cols + 1);
  const rowOf = new Int32Array(cols + 1), way = new Int32Array(cols + 1); // 1-based; 0 = none
  for (let i = 1; i <= rows; i++) {
    const min = new Float64Array(cols + 1).fill(Infinity), used = new Uint8Array(cols + 1);
    rowOf[0] = i;
    let j0 = 0;
    do {
      used[j0] = 1;
      const i0 = rowOf[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= cols; j++) {
        if (used[j]) continue;
        const c = cost[(i0 - 1) * cols + j - 1] - u[i0] - v[j];
        if (c < min[j]) { min[j] = c; way[j] = j0; }
        if (min[j] < delta) { delta = min[j]; j1 = j; }
      }
      for (let j = 0; j <= cols; j++) {
        if (used[j]) { u[rowOf[j]] += delta; v[j] -= delta; } else min[j] -= delta;
      }
      j0 = j1;
    } while (rowOf[j0]);
    while (j0) { rowOf[j0] = rowOf[way[j0]]; j0 = way[j0]; }
  }
  const out = new Int32Array(rows);
  for (let j = 1; j <= cols; j++) if (rowOf[j]) out[rowOf[j] - 1] = j - 1;
  return out;
}

const HEADING_WEIGHT = 0.12;  // matching strokes: what pointing the opposite way costs, halved
const REVERSE_MARGIN = 0.02;  // ...and how much better a stroke must fit backwards to be turned round

/**
 * Puts ink strokes into the reference's order and direction, by matching them one to one with
 * its strokes. Ink with more strokes than the reference sends the spare ones to their nearest.
 */
function canonicalize(strokes: Pt[][], ink: Sampled[], ref: Sampled[]): { strokes: Pt[][]; turned: boolean; changed: boolean } {
  const m = ink.length, n = ref.length;
  const cost = new Float64Array(m * n), backwards = new Uint8Array(m * n);
  for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) {
    const A = ink[i], B = ref[j];
    let fwd = 0, rev = 0;
    for (let k = 0; k < SAMPLES; k++) {
      const r = SAMPLES - 1 - k;
      fwd += Math.hypot(A.x[k] - B.x[k], A.y[k] - B.y[k]) + HEADING_WEIGHT * (1 - A.ux[k] * B.ux[k] - A.uy[k] * B.uy[k]);
      rev += Math.hypot(A.x[k] - B.x[r], A.y[k] - B.y[r]) + HEADING_WEIGHT * (1 + A.ux[k] * B.ux[r] + A.uy[k] * B.uy[r]);
    }
    const turn = rev / SAMPLES + REVERSE_MARGIN < fwd / SAMPLES;
    cost[i * n + j] = (turn ? rev : fwd) / SAMPLES;
    backwards[i * n + j] = Number(turn);
  }
  let refOf: Int32Array;
  if (m <= n) refOf = assign(cost, m, n);
  else {
    const flipped = new Float64Array(n * m);
    for (let j = 0; j < n; j++) for (let i = 0; i < m; i++) flipped[j * m + i] = cost[i * n + j];
    refOf = new Int32Array(m).fill(-1);
    assign(flipped, n, m).forEach((i, j) => { refOf[i] = j; });
    for (let i = 0; i < m; i++) if (refOf[i] < 0) {
      let best = 0;
      for (let j = 1; j < n; j++) if (cost[i * n + j] < cost[i * n + best]) best = j;
      refOf[i] = best;
    }
  }
  let turned = false, reordered = false;
  for (let i = 1; i < m; i++) if (refOf[i] < refOf[i - 1]) reordered = true;
  const sorted = strokes.map((st, i) => {
    const turn = !!backwards[i * n + refOf[i]];
    turned ||= turn;
    return { st: turn ? [...st].reverse() : st, key: refOf[i] };
  }).sort((a, b) => a.key - b.key).map(o => o.st);
  return { strokes: sorted, turned, changed: turned || reordered };
}

// Shared by every DTW call: the cost table, and the step taken into each cell (1 both, 2 ink, 3 reference).
const table = new Float64Array(N * N), steps = new Uint8Array(N * N);

/** The DTW cost of lining the ink's path up with the reference's, per point. Leaves the alignment in `steps`. */
function dtw(ink: Path, ref: Path, band = BAND): number {
  const n = ink.x.length, m = ref.x.length, w = Math.ceil(Math.max(n, m) * band);
  table.fill(Infinity, 0, n * m);
  for (let i = 0; i < n; i++) {
    const mid = Math.round(i * (m - 1) / (n - 1)), row = i * m;
    const x = ink.x[i], y = ink.y[i], ux = ink.ux[i], uy = ink.uy[i], ox = ink.ox[i], oy = ink.oy[i], air = ink.s[i] < 0;
    for (let j = Math.max(0, mid - w); j <= Math.min(m - 1, mid + w); j++) {
      const dx = x - ref.x[j], dy = y - ref.y[j], refAir = ref.s[j] < 0;
      let cost = Math.sqrt(dx * dx + dy * dy);
      if (air && refAir) cost *= AIR_AIR;
      else {
        const dox = ox - ref.ox[j], doy = oy - ref.oy[j];
        cost += COS_WEIGHT * (1 - (ux * ref.ux[j] + uy * ref.uy[j])) + OFFSET_WEIGHT * Math.sqrt(dox * dox + doy * doy);
        if (air) cost += AIR_OVER_INK; else if (refAir) cost += INK_OVER_AIR;
      }
      if (!i && !j) { table[0] = cost; steps[0] = 0; continue; }
      const both = i && j ? table[row - m + j - 1] : Infinity;
      const up = i ? table[row - m + j] : Infinity;
      const left = j ? table[row + j - 1] : Infinity;
      if (both <= up && both <= left) { table[row + j] = both + cost; steps[row + j] = 1; }
      else if (up <= left) { table[row + j] = up + cost; steps[row + j] = 2; }
      else { table[row + j] = left + cost; steps[row + j] = 3; }
    }
  }
  return table[n * m - 1] / (n + m);
}

/** A small shift, stretch and slant about a centre. */
interface Nudge { cx: number; cy: number; tx: number; ty: number; sx: number; sy: number; hx: number; hy: number }

/** The nudge that best brings the ink onto the reference, given the last dtw() of the two. Held back, and limited. */
function nudgeTowards(ink: Path, ref: Path): Nudge | null {
  const m = ref.x.length, pairs: [number, number][] = [];
  for (let i = ink.x.length - 1, j = m - 1; ;) {
    if (ink.s[i] >= 0 && ref.s[j] >= 0) pairs.push([i, j]);
    const step = steps[i * m + j];
    if (!step) break;
    if (step !== 3) i--;
    if (step !== 2) j--;
  }
  const n = pairs.length;
  if (n < 6) return null;
  let cx = 0, cy = 0, rx = 0, ry = 0;
  for (const [i, j] of pairs) { cx += ink.x[i] / n; cy += ink.y[i] / n; rx += ref.x[j] / n; ry += ref.y[j] / n; }
  let xx = 0, yy = 0, xX = 0, yY = 0, xY = 0, yX = 0; // ink by ink, and ink by reference (capitals)
  for (const [i, j] of pairs) {
    const x = ink.x[i] - cx, y = ink.y[i] - cy, X = ref.x[j] - rx, Y = ref.y[j] - ry;
    xx += x * x; yy += y * y; xX += x * X; yY += y * Y; xY += x * Y; yX += y * X;
  }
  let xy = 0;
  for (const [i] of pairs) xy += (ink.x[i] - cx) * (ink.y[i] - cy);
  const holdS = 0.06 * n, holdH = 0.1 * n;
  const sx = clamp((xX + holdS) / (xx + holdS), 0.75, 1.35), sy = clamp((yY + holdS) / (yy + holdS), 0.75, 1.35);
  return {
    cx, cy, sx, sy,
    tx: clamp((rx - cx) * 0.85, -0.14, 0.14), ty: clamp((ry - cy) * 0.85, -0.14, 0.14),
    hx: clamp((yX - sx * xy) / (yy + holdH), -0.25, 0.25),
    hy: clamp((xY - sy * xy) / (xx + holdH), -0.3, 0.3),
  };
}

const nudged = (strokes: Pt[][], t: Nudge) => strokes.map(st => st.map(([px, py]): Pt => {
  const x = px - t.cx, y = py - t.cy;
  return [t.cx + t.tx + t.sx * x + t.hx * y, t.cy + t.ty + t.sy * y + t.hy * x];
}));

/** How the ink fits one reference. Costs are raw (see SCORE_SCALE). */
interface Fit {
  plain: number;     // before any nudging
  cost: number;      // the best fit found, nudges (and for finalists, Chamfer) paid for
  aligned: number;   // that fit without what the nudges or Chamfer cost
  strokes: Pt[][];   // the ink as it was for that fit: ordered, turned and nudged
  path: Path;
  changed: boolean;  // whether strokes were reordered or reversed to fit this reference
}

const dirCost = (a: Float32Array, b: Float32Array) => DIR_WEIGHT * Math.max(0, 1 - dot(a, b));

/** Fits the ink as written, and with its strokes in the reference's order and direction, keeping the better. */
function plainFit(ink: Shape, ref: Shape): Fit {
  const asWritten = dtw(ink.path, ref.path);
  const sorted = canonicalize(ink.strokes, ink.samples, ref.samples);
  const sortedPath = toPath(sorted.strokes, N), asSorted = dtw(sortedPath, ref.path);
  const pen = sorted.changed ? REORDER_PENALTY : 0;
  const better = asSorted + pen < asWritten;
  const d8 = better && sorted.turned ? dirMap(sorted.strokes).d8 : ink.dirs.d8;
  const aligned = (better ? asSorted : asWritten) + dirCost(d8, ref.dirs.d8);
  const cost = Math.min(asWritten, asSorted + pen) + dirCost(d8, ref.dirs.d8);
  return {
    plain: aligned, cost, aligned,
    strokes: better ? sorted.strokes : ink.strokes,
    path: better ? sortedPath : ink.path,
    changed: better && sorted.changed,
  };
}

/** Nudges the ink towards the reference, twice, and keeps the best fit once the nudges are paid for, then adds Chamfer. */
function nudgedFit(start: Fit, ref: Shape): Fit {
  let best = start, { strokes, path } = start, changed = start.changed;
  let tx = 0, ty = 0, sx = 1, sy = 1, hx = 0, hy = 0;
  for (let round = 0; round < 2; round++) {
    dtw(path, ref.path);
    const t = nudgeTowards(path, ref.path);
    if (!t) break;
    strokes = nudged(strokes, t);
    path = toPath(strokes, N);
    let cost = dtw(path, ref.path);
    if (round === 0) {
      // Now that the ink sits better, its strokes may match up differently.
      const again = canonicalize(strokes, strokes.map(sampleStroke), ref.samples);
      const againPath = toPath(again.strokes, N), againCost = dtw(againPath, ref.path);
      if (againCost + (again.changed ? REORDER_PENALTY : 0) < cost + (changed ? REORDER_PENALTY : 0)) {
        strokes = again.strokes; path = againPath; cost = againCost; changed ||= again.changed;
      }
    }
    tx += t.tx; ty += t.ty; sx *= t.sx; sy *= t.sy; hx += t.hx; hy += t.hy;
    const aligned = cost + dirCost(dirMap(strokes).d8, ref.dirs.d8);
    const paid = aligned + (changed ? REORDER_PENALTY : 0)
      + 0.25 * (tx * tx + ty * ty) + 0.14 * ((sx - 1) ** 2 + (sy - 1) ** 2) + 0.1 * (hx * hx + hy * hy);
    if (paid < best.cost) best = { plain: start.plain, cost: paid, aligned, strokes, path, changed };
  }
  return { ...best, cost: best.cost + CHAMFER_WEIGHT * inkChamfer(inkCloud(best.strokes), ref.cloud) };
}

const REACH = 0.11;       // ink this near a reference point, running much the same way, covers it
const SHORT_STROKE = 0.14; // a dot this short is covered by ink running almost any way

/** Points every 0.04 along each stroke, with their unit headings. */
function inkPoints(strokes: Pt[][]) {
  return strokes.map(st => {
    let len = 0;
    for (let i = 1; i < st.length; i++) len += dist(st[i - 1], st[i]);
    const short = len < SHORT_STROKE, pts: { x: number; y: number; ux: number; uy: number; short: boolean }[] = [];
    if (st.length === 1) pts.push({ x: st[0][0], y: st[0][1], ux: 0, uy: 0, short });
    for (let i = 1; i < st.length; i++) {
      const d = dist(st[i - 1], st[i]), n = Math.ceil(d / 0.04);
      if (d < 1e-6) continue;
      const dx = st[i][0] - st[i - 1][0], dy = st[i][1] - st[i - 1][1];
      for (let t = 0.5; t < n; t++) pts.push({ x: st[i - 1][0] + dx * t / n, y: st[i - 1][1] + dy * t / n, ux: dx / d, uy: dy / d, short });
    }
    return { pts, len };
  });
}

/**
 * How much of each reference stroke has ink of its own, 0 to 1, and how long the stroke is. Each
 * bit of ink counts towards the one stroke it lies closest to, so a neighbour can't stand in for
 * a stroke that was never written.
 */
function coverage(ink: Pt[][], ref: Pt[][]): { covered: number; len: number }[] {
  const strokes = inkPoints(ref).map(s => ({ ...s, hit: new Uint8Array(s.pts.length) }));
  for (const p of inkPoints(ink).flatMap(s => s.pts)) {
    let best = REACH + 0.06, near: number[] = [], own: Uint8Array | null = null;
    for (const { pts, hit } of strokes) {
      let closest = Infinity;
      const reached: number[] = [];
      pts.forEach((q, i) => {
        const d2 = (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
        if (d2 >= REACH * REACH) return;
        const along = Math.abs(p.ux * q.ux + p.uy * q.uy);
        if (along < (p.short || q.short ? 0.3 : 0.55)) return;
        reached.push(i);
        closest = Math.min(closest, Math.sqrt(d2) + 0.12 * (1 - along));
      });
      if (closest < best) { best = closest; near = reached; own = hit; }
    }
    if (own) for (const i of near) own[i] = 1;
  }
  return strokes.map(({ hit, len }) => ({ covered: hit.length ? hit.reduce((a, b) => a + b, 0) / hit.length : 1, len }));
}

/** The indexes of the k smallest values, best first. */
function smallest(vals: Float64Array, k: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < vals.length; i++) {
    if (out.length === k && vals[i] >= vals[out[k - 1]]) continue;
    let j = out.length < k ? out.length : k - 1;
    for (; j > 0 && vals[i] < vals[out[j - 1]]; j--) out[j] = out[j - 1];
    out[j] = i;
  }
  return out;
}

/** The strokes without the k-th. */
const without = (strokes: Pt[][], k: number) => strokes.filter((_, i) => i !== k);

export function makeChecker(data: Record<string, CharMedians>, model?: RelaxedModel | null) {
  const chars = Object.keys(data);
  const refs = new Map<string, { shape: Shape; coarse: Path }>();
  const ref = (c: string) => {
    let r = refs.get(c);
    if (!r) {
      const shape = shapeOf(normalize(data[c].medians, false));
      r = { shape, coarse: toPath(shape.strokes, N_COARSE) };
      refs.set(c, r);
    }
    return r;
  };

  /** How well the ink fits some of a character's strokes, seen as a character of their own. */
  const partFit = (ink: Shape, medians: Pt[][]) => plainFit(ink, shapeOf(normalize(medians, false))).cost;

  /**
   * Whether some of the target's strokes look unwritten, for ink that otherwise fits it. No real
   * character is "the target minus a stroke", so unfinished ink still beats every rival. Three
   * signs are weighed: how much better the ink fits without the stroke, as a character of its own
   * (`alone`) and in the place it has in the whole (`inPlace`), and how much ink covers it.
   */
  function missesStroke(ink: Shape, target: string, fit: Fit, strict = false): boolean {
    const meds = data[target].medians, whole = ref(target).shape.strokes, last = meds.length - 1;
    if (!last || fit.plain < EXACT) return false;
    const d8 = dirMap(fit.strokes).d8;
    const alone = (part: Pt[][]) => partFit(ink, part) / fit.plain;
    const inPlace = (part: Pt[][]) =>
      (dtw(fit.path, toPath(part, N)) + dirCost(d8, dirMap(part).d8)) / Math.max(fit.aligned, EXACT);
    const cover = coverage(fit.strokes, whole);
    // Two strokes short is easier to see than one, so it gets the wider net unless both are well covered.
    if (last >= 3 && Math.min(cover[last].covered, cover[last - 1].covered) < 0.85
      && Math.min(alone(meds.slice(0, -2)), inPlace(whole.slice(0, -2))) < (strict ? 0.92 : 0.89)) return true;
    const missingLen = strict ? 0.22 : 0.30;
    const lastRatio = strict ? 0.95 : 0.92;
    const lastCov = strict ? 0.42 : 0.32;
    return meds.some((_, k) => {
      const a = alone(without(meds, k));
      if (a < 0.72) return true;
      const b = inPlace(without(whole, k)), { covered, len } = cover[k];
      if (a < 0.85 && b < 0.88 && covered < 0.65) return true;
      if (covered === 0 && len >= missingLen && a < 0.94 && b < 0.95) return true;
      // The last stroke is the one usually still to come, so it takes less to wait for it.
      return k === last && ((a < lastRatio && b < lastRatio && covered < 0.85) || (covered < lastCov && Math.min(a, b) < 0.98));
    });
  }

  /** Scores the ink against every known character and decides whether it is `target`. */
  function check(ink: Pt[][], target: string): Verdict {
    const strokes = ink.filter(s => s.length > 0);
    if (!data[target] || !strokes.length) return { ok: false, rank: Infinity, score: Infinity, best: "", bestScore: Infinity, rival: "", rivalScore: Infinity, incomplete: false, clean: false };
    const shape = shapeOf(normalize(strokes, true));
    if (model) {
      const cnn = predictRelaxedCnn(model, strokes, target);
      const fitCache = new Map<string, Fit>();
      const fitChar = (c: string): Fit => {
        let cached = fitCache.get(c);
        if (!cached) {
          const r = ref(c).shape;
          cached = nudgedFit(plainFit(shape, r), r);
          fitCache.set(c, cached);
        }
        return cached;
      };
      const fit = fitChar(target);
      const geomTarget = fit.cost * SCORE_SCALE;
      let bestFit = cnn.best === target ? fit : (data[cnn.best] ? fitChar(cnn.best) : fit);
      const bestGeom = data[cnn.best] ? bestFit.cost * SCORE_SCALE : Infinity;
      const hybridScore = (g: number, l: number) => HYBRID_GEOM_W * g + HYBRID_CNN_W * Math.min(HYBRID_NLL_CAP, cnn.lse - l);

      // Symmetric top-3 geometry tie-break when CNN top-1 confidence is low (handles e.g. CURSIVE_ZI and 甲 vs 申).
      let rank = cnn.targetRank;
      let best = cnn.best;
      let score = hybridScore(geomTarget, cnn.targetLogit);
      let bestScore = cnn.best === target ? score : hybridScore(bestGeom, cnn.bestLogit);
      let rival = best === target ? cnn.second : best;
      let rivalScore = rival && data[rival]
        ? (rival === cnn.best ? bestScore : hybridScore(fitChar(rival).cost * SCORE_SCALE, cnn.secondLogit))
        : Infinity;

      if (cnn.bestProb < HYBRID_GEOM_TIE_PROB) {
        const top3: { c: string; geom: number }[] = [];
        for (const c of [cnn.best, cnn.second, cnn.third]) {
          if (c && data[c] && !top3.some(t => t.c === c)) top3.push({ c, geom: fitChar(c).cost * SCORE_SCALE });
        }
        top3.sort((a, b) => a.geom - b.geom);
        if (top3.length > 0 && top3[0].geom <= HYBRID_GEOM_TIE_MAX && top3[0].c !== cnn.best) {
          best = top3[0].c;
          bestFit = fitChar(best);
          bestScore = top3[0].geom;
          const tIdx = top3.findIndex(t => t.c === target);
          rank = tIdx >= 0 ? tIdx + 1 : 99;
          score = geomTarget;
          rival = best === target ? (top3[1]?.c ?? "") : best;
          rivalScore = best === target ? (top3[1]?.geom ?? Infinity) : bestScore;
        }
      }

      const close = geomTarget <= HYBRID_GEOM_MAX && score <= MAX_SCORE
        && (rank === 1 || (rank <= NEAR_RANK && score <= bestScore * NEAR_BEST));
      const meds = data[target].medians;
      let incomplete: boolean;
      if (close) {
        const confidentComplete = cnn.pComplete >= 0.92 && cnn.targetProb >= 0.92;
        incomplete = (!confidentComplete && missesStroke(shape, target, fit, false))
          || (cnn.pComplete < 0.40 && missesStroke(shape, target, fit, true))
          || (cnn.pComplete < 0.06 && meds.length >= 4 && geomTarget > 0.115);
      } else {
        incomplete = geomTarget <= MAX_SCORE && meds.length > 1 && fit.plain >= EXACT
          && meds.some((_, k) => partFit(shape, without(meds, k)) < Math.min(fit.plain * 0.75, bestFit.aligned * 0.70));
      }
      const ok = close && !incomplete;
      const clean = ok && rank === 1 && score <= CLEAN_SCORE && rivalScore >= score * CLEAN_MARGIN;
      return { ok, rank, score, best, bestScore, rival, rivalScore, incomplete, clean };
    }
    const coarse = toPath(shape.strokes, N_COARSE);
    // Sweep every character cheaply, by its path and by where its ink runs which way.
    const all = chars.length, byPath = new Float64Array(all), byDir = new Float64Array(all), byUndirected = new Float64Array(all);
    chars.forEach((c, i) => {
      const r = ref(c);
      byPath[i] = dtw(coarse, r.coarse, BAND_COARSE);
      byDir[i] = -dot(shape.dirs.d8, r.shape.dirs.d8);
      byUndirected[i] = -dot(shape.dirs.d4, r.shape.dirs.d4);
    });
    const short = new Set([...smallest(byPath, SHORT_PATH), ...smallest(byDir, SHORT_DIR), ...smallest(byUndirected, SHORT_UNDIRECTED)].map(i => chars[i]));
    short.add(target);
    const scored = [...short].map(c => ({ c, fit: plainFit(shape, ref(c).shape) }))
      .sort((a, b) => a.fit.cost - b.fit.cost)
      .filter((r, i) => i < FINALISTS || r.c === target)
      .map(({ c, fit }) => { const f = nudgedFit(fit, ref(c).shape); return { c, fit: f, d: f.cost * SCORE_SCALE }; })
      .sort((a, b) => a.d - b.d);
    const rank = scored.findIndex(r => r.c === target) + 1;
    const { fit, d: score } = scored[rank - 1], bestScore = scored[0].d;
    const close = score <= MAX_SCORE && (rank === 1 || (rank <= NEAR_RANK && score <= bestScore * NEAR_BEST));
    const meds = data[target].medians;
    const incomplete = close
      ? missesStroke(shape, target, fit)
      : score <= MAX_SCORE && meds.length > 1 && fit.plain >= EXACT
        && meds.some((_, k) => partFit(shape, without(meds, k)) < Math.min(fit.plain * 0.75, scored[0].fit.aligned * 0.70));
    const rival = scored.find(r => r.c !== target), rivalScore = rival?.d ?? Infinity;
    const ok = close && !incomplete;
    const clean = ok && rank === 1 && score <= CLEAN_SCORE && rivalScore >= score * CLEAN_MARGIN;
    return { ok, rank, score, best: scored[0].c, bestScore, rival: rival?.c ?? "", rivalScore, incomplete, clean };
  }

  /** Builds the references ahead of time, a slice per call, so the first check doesn't stall. */
  function warm(budgetMs = 8): boolean {
    if (model) return true;
    const t = performance.now();
    for (const c of chars) {
      if (refs.has(c)) continue;
      ref(c);
      if (performance.now() - t > budgetMs) return false;
    }
    return true;
  }

  /**
   * Whether the ink looks like the whole of `target` rather than part of it, however many pen
   * lifts it took: the target is a plausible shape for it (`score`, from check) and no version of
   * the target a stroke or two short fits it better. Lets joined-up writing, which is short of the
   * target's stroke count by design, be told apart from ink that is still unfinished.
   */
  function looksFinished(ink: Pt[][], target: string, score: number): boolean {
    const strokes = ink.filter(s => s.length > 0), meds = data[target]?.medians;
    if (!meds || !strokes.length || !(score <= MAX_SCORE)) return false;
    if (meds.length < 2) return true;
    const shape = shapeOf(normalize(strokes, true)), whole = partFit(shape, meds);
    if (whole < EXACT) return true;
    const parts = meds.map((_, k) => without(meds, k));
    if (meds.length >= 4) parts.push(meds.slice(0, -2));
    return parts.every(p => partFit(shape, p) >= whole * FINISHED_FIT);
  }

  const strokeCount = (c: string) => data[c]?.medians.length ?? 0;

  const medians = (c: string) => data[c]?.medians ?? [];
  return { check, looksFinished, strokeCount, warm, medians };
}
