/* =========================================================
   Freehand mode: checks a whole handwritten character at once, so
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

import { classifyUnfinished, refEmbedOffset } from "./classifyInk.ts";
import type { GeomSummary } from "./inkQuality.ts";
import {
  embedFreehandCnn, embedSimilarity, predictFreehandCnn, predictFreehandCnnBatch2,
  type CnnPrediction, type FreehandModel,
} from "../../../lib/freehandCnn.ts";

/** Points as [x, y]. Ink is in screen space (y down); medians are Make Me a Hanzi space (y up). */
export type Pt = [number, number];
export interface CharMedians { medians: Pt[][] }

export interface Verdict {
  ok: boolean;
  rank: number;       // the target's place among all characters, 1 = best fit
  score: number;      // the target's DTW cost, lower = closer
  geom: number;       // how far the ink's shape is from the target's, whatever the network reads: 0 = the same
  best: string;       // the best-fitting character
  bestScore: number;
  rival: string;      // the best-fitting character other than the target
  rivalScore: number;
  incomplete: boolean; // a close fit, but a stroke looks unwritten: not finished yet
  okAsFinal: boolean; // as `ok`, but for ink handed in as finished: the completeness model has no say
  finished: boolean;  // joined up and the first choice, though too loose for `ok`, with no stroke missing that the rules or the completeness model can see. Only worked out when asked for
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
// Hybrid CNN + geometry scoring (used when a FreehandModel is passed to makeChecker).
const HYBRID_GEOM_W = 0.88;
const HYBRID_CNN_W = 0.105;
const HYBRID_NLL_CAP = 2.0;
const HYBRID_GEOM_MAX = 0.170;
const HYBRID_GEOM_TIE_PROB = 0.60; // when CNN top-1 confidence is below this, let geometry break top-3 ties symmetrically
const HYBRID_GEOM_TIE_MAX = 0.115;
// The completeness model (classifyInk.ts) is a second opinion on ink that is still short of the target's stroke count.
// It learnt from pen on paper only and doubts finished phone writing, so it can't outvote a full count.
const UNF_PCOMP_MAX = 0.85;        // run it when CNN pComplete is below this
const UNF_PROB_THRESH = 0.60;      // its unfinished-probability cutoff
const JOINED = 2 / 3;              // `finished`, and splitting at turns, are only for ink joined up this much. With nearly every stroke apart, one short is more likely a stroke left out

const TURN_REACH = 0.1;            // a turn is measured between headings this share of the ink's size either side of it
const TURN_COS = Math.cos(50 * Math.PI / 180); // the gentlest turn a joined stroke is split at
const SPLIT_PCOMP_MIN = 0.92;      // joined ink is only split when the CNN finds it this likely to be complete

/** The ink with one stroke split at a sharp turn, once for each such turn. */
function splitAtTurns(strokes: Pt[][]): { strokes: Pt[][]; at: number }[] {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of strokes) for (const [x, y] of s) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const reach = TURN_REACH * Math.max(x1 - x0, y1 - y0);
  if (!(reach > 0)) return [];
  return strokes.flatMap((st, at) => {
    const cum = [0];
    for (let i = 1; i < st.length; i++) cum.push(cum[i - 1] + dist(st[i - 1], st[i]));
    const end = cum[cum.length - 1], turns: number[] = [];
    let best = -1, bestCos = TURN_COS;
    for (let i = 1, a = 0, b = 0; i < st.length - 1; i++) {
      if (cum[i] < reach || end - cum[i] < reach) continue;
      while (cum[i] - cum[a + 1] >= reach) a++;
      while (cum[b] - cum[i] < reach) b++;
      const ax = st[i][0] - st[a][0], ay = st[i][1] - st[a][1], bx = st[b][0] - st[i][0], by = st[b][1] - st[i][1];
      const cos = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1);
      if (best >= 0 && cum[i] - cum[best] > reach) { turns.push(best); best = -1; bestCos = TURN_COS; }
      if (cos < bestCos) { best = i; bestCos = cos; }
    }
    if (best >= 0) turns.push(best);
    return turns.map(i => ({ strokes: [...strokes.slice(0, at), st.slice(0, i + 1), st.slice(i), ...strokes.slice(at + 1)], at }));
  });
}

/** Whether the ink's strokes `at` and `at + 1`, once one, run opposite ways round to fit the reference. */
function turnsBack(strokes: Pt[][], at: number, ref: Shape): boolean {
  const split = normalize(strokes, true), { strokes: sorted } = canonicalize(split, split.map(sampleStroke), ref.samples);
  return sorted.includes(split[at]) !== sorted.includes(split[at + 1]); // a stroke turned round is a new array
}

/** Whether the completeness model reads the ink as unfinished. */
function looksUnfinished(
  strokes: Pt[][], target: string, medians: Pt[][], cnn: CnnPrediction, getRefEmbed: () => Float32Array, fit: GeomSummary,
): boolean {
  if (strokes.length >= medians.length || medians.length < 2 || cnn.pComplete >= UNF_PCOMP_MAX) return false;
  const { l2, cos } = embedSimilarity(cnn.embed, getRefEmbed());
  const l2Adj = Math.max(0, l2 - refEmbedOffset(target));
  if (classifyUnfinished(strokes, medians, cnn, l2Adj, cos, fit) < UNF_PROB_THRESH) return false;
  // An unusual stroke order can put a different stroke last. Require
  // agreement after matching the strokes to their reference order.
  const sorted = canonicalize(strokes, normalize(strokes, true).map(sampleStroke),
    normalize(medians, false).map(sampleStroke));
  return !sorted.changed || classifyUnfinished(sorted.strokes, medians, cnn, l2Adj, cos, fit) >= UNF_PROB_THRESH;
}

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

const dist = (p: Pt, q: Pt) => {
  const dx = q[0] - p[0], dy = q[1] - p[1];
  return Math.sqrt(dx * dx + dy * dy);
};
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
  const nSt = strokes.length;
  const pts: Pt[][] = new Array(nSt);
  let total = 0, cx = 0, cy = 0;
  for (let si = 0; si < nSt; si++) {
    const st = strokes[si], m = st.length;
    const out: Pt[] = new Array(m);
    for (let i = 0; i < m; i++) {
      const x = st[i][0], y = flipY ? -st[i][1] : st[i][1];
      out[i] = [x, y];
      if (i > 0) {
        const px = out[i - 1][0], py = out[i - 1][1];
        const dx = x - px, dy = y - py;
        const len = Math.sqrt(dx * dx + dy * dy);
        total += len;
        cx += 0.5 * (x + px) * len;
        cy += 0.5 * (y + py) * len;
      }
    }
    if (m === 1) {
      total += 1e-3;
      cx += out[0][0] * 1e-3;
      cy += out[0][1] * 1e-3;
    }
    pts[si] = out;
  }
  if (!total) return pts.map(s => s.map((): Pt => [0, 0]));
  cx /= total; cy /= total;
  let sqx0 = 0, sqx1 = 0, wx0 = 0, wx1 = 0;
  let sqy0 = 0, sqy1 = 0, wy0 = 0, wy1 = 0;
  for (let si = 0; si < nSt; si++) {
    const s = pts[si];
    for (let i = 1; i < s.length; i++) {
      const x0 = s[i - 1][0], y0 = s[i - 1][1], x1 = s[i][0], y1 = s[i][1];
      const dx = x1 - x0, dy = y1 - y0;
      const len = Math.sqrt(dx * dx + dy * dy);
      const px = x0 - cx, qx = x1 - cx;
      const vx = len * (px * px + px * qx + qx * qx) * (1 / 3);
      if (px + qx < 0) { sqx0 += vx; wx0 += len; } else { sqx1 += vx; wx1 += len; }
      const py = y0 - cy, qy = y1 - cy;
      const vy = len * (py * py + py * qy + qy * qy) * (1 / 3);
      if (py + qy < 0) { sqy0 += vy; wy0 += len; } else { sqy1 += vy; wy1 += len; }
    }
  }
  const xAll = Math.sqrt((sqx0 + sqx1) / total);
  const yAll = Math.sqrt((sqy0 + sqy1) / total);
  const sideScale = (all: number, v: number, w: number) =>
    Math.pow(clamp(all / ((w > 1e-6 && Math.sqrt(v / w)) || all || 1), 0.65, 1.55), HALVES);
  const xs0 = sideScale(xAll, sqx0, wx0), xs1 = sideScale(xAll, sqx1, wx1);
  const ys0 = sideScale(yAll, sqy0, wy0), ys1 = sideScale(yAll, sqy1, wy1);
  const size = Math.sqrt((xAll * xAll + yAll * yAll) * 0.5) || 1;
  const invSqrt12 = 1 / Math.sqrt(12);
  const scale = (all: number) => invSqrt12 / (Math.pow(Math.max(all, MIN_SPREAD * size), ASPECT) * Math.pow(size, 1 - ASPECT));
  const kx = scale(xAll), ky = scale(yAll);
  const kx0 = kx * xs0, kx1 = kx * xs1, ky0 = ky * ys0, ky1 = ky * ys1;
  for (let si = 0; si < nSt; si++) {
    const s = pts[si];
    for (let i = 0; i < s.length; i++) {
      const p = s[i], x = p[0], y = p[1];
      p[0] = (x - cx) * (x < cx ? kx0 : kx1);
      p[1] = (y - cy) * (y < cy ? ky0 : ky1);
    }
  }
  return pts;
}

// Reusable flat segment scratch buffers for toPath and inkCloud (eliminates per-segment objects).
let segCap = 512;
let segX0 = new Float64Array(segCap), segY0 = new Float64Array(segCap);
let segX1 = new Float64Array(segCap), segY1 = new Float64Array(segCap);
let segFrom = new Float64Array(segCap), segTo = new Float64Array(segCap);
let segS = new Int16Array(segCap);
function ensureSegs(need: number): void {
  if (need <= segCap) return;
  let cap = segCap;
  while (cap < need) cap *= 2;
  const growF = (a: Float64Array) => { const b = new Float64Array(cap); b.set(a); return b; };
  segX0 = growF(segX0); segY0 = growF(segY0); segX1 = growF(segX1); segY1 = growF(segY1);
  segFrom = growF(segFrom); segTo = growF(segTo);
  const ns = new Int16Array(cap); ns.set(segS); segS = ns;
  segCap = cap;
}

function toPath(strokes: Pt[][], n: number): Path {
  let m = 0, cum = 0;
  let hasLast = false, lastX = 0, lastY = 0;
  for (let si = 0; si < strokes.length; si++) {
    const st = strokes[si], slen = st.length;
    if (!slen) continue;
    if (m + slen + 2 > segCap) ensureSegs(m + slen + 2);
    if (hasLast) {
      const dx = st[0][0] - lastX, dy = st[0][1] - lastY;
      const len = Math.sqrt(dx * dx + dy * dy) * AIR_LENGTH;
      if (len > 1e-9) {
        segX0[m] = lastX; segY0[m] = lastY; segX1[m] = st[0][0]; segY1[m] = st[0][1];
        segS[m] = -1; segFrom[m] = cum; cum += len; segTo[m] = cum; m++;
      }
    }
    if (slen === 1) {
      const x = st[0][0], y = st[0][1];
      segX0[m] = x; segY0[m] = y; segX1[m] = x; segY1[m] = y;
      segS[m] = si; segFrom[m] = cum; cum += 1e-4; segTo[m] = cum; m++;
    } else {
      for (let i = 1; i < slen; i++) {
        const x0 = st[i - 1][0], y0 = st[i - 1][1], x1 = st[i][0], y1 = st[i][1];
        const dx = x1 - x0, dy = y1 - y0, len = Math.sqrt(dx * dx + dy * dy);
        if (len > 1e-9) {
          segX0[m] = x0; segY0[m] = y0; segX1[m] = x1; segY1[m] = y1;
          segS[m] = si; segFrom[m] = cum; cum += len; segTo[m] = cum; m++;
        }
      }
    }
    lastX = st[slen - 1][0]; lastY = st[slen - 1][1]; hasLast = true;
  }
  const x = new Float32Array(n), y = new Float32Array(n);
  const ux = new Float32Array(n), uy = new Float32Array(n);
  const ox = new Float32Array(n), oy = new Float32Array(n);
  const s = new Int16Array(n);
  const out: Path = { x, y, ux, uy, ox, oy, s };
  if (!m) return out;
  const invNm1 = 1 / (n - 1);
  for (let k = 0, j = 0; k < n; k++) {
    const d = cum * k * invNm1;
    while (j < m - 1 && segTo[j] < d) j++;
    const x0 = segX0[j], y0 = segY0[j], dx = segX1[j] - x0, dy = segY1[j] - y0;
    const span = segTo[j] - segFrom[j];
    const r = (d - segFrom[j]) / (span || 1);
    x[k] = x0 + dx * r;
    y[k] = y0 + dy * r;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len > 1e-9) { ux[k] = dx / len; uy[k] = dy / len; } else { ux[k] = 1; uy[k] = 0; }
    s[k] = segS[j];
  }
  const w = Math.max(2, Math.round(n * 0.1));
  for (let k = 0; k < n; k++) {
    const prev = k > 0 && s[k - 1] === s[k] ? k - 1 : k;
    const next = k < n - 1 && s[k + 1] === s[k] ? k + 1 : k;
    const dx = x[next] - x[prev], dy = y[next] - y[prev], len = Math.sqrt(dx * dx + dy * dy);
    if (len > 1e-5) { ux[k] = dx / len; uy[k] = dy / len; }
    const lo = k > w ? k - w : 0, hi = k + w < n ? k + w : n - 1;
    let mx = 0, my = 0;
    for (let t = lo; t <= hi; t++) { mx += x[t]; my += y[t]; }
    const inv = 1 / (hi - lo + 1);
    ox[k] = x[k] - mx * inv;
    oy[k] = y[k] - my * inv;
  }
  return out;
}

const EMPTY_D4 = new Float32Array(0);
const GRID = 8, GRID_HALF = 0.55; // the direction map's cells per side, and how far from the centre it reaches
const GRID_SCALE = (GRID - 1) / (2 * GRID_HALF);
const GRID_MAX = GRID - 1.0001;
const INV_TWO_PI = 1 / (2 * Math.PI);

function dirMap(strokes: Pt[][], needD4 = false): DirMap {
  const cells = GRID * GRID, raw = new Float32Array(cells * 8);
  for (let si = 0; si < strokes.length; si++) {
    const s = strokes[si];
    for (let i = 1; i < s.length; i++) {
      const x0 = s[i - 1][0], y0 = s[i - 1][1];
      const dx = s[i][0] - x0, dy = s[i][1] - y0;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-6) continue;
      // Each bit of ink is shared between the two nearest directions and the four nearest cells.
      const dir = (Math.atan2(dy, dx) * INV_TWO_PI + 1) * 8;
      const d0 = Math.floor(dir), fd = dir - d0, b0 = d0 & 7, b1 = (d0 + 1) & 7;
      const steps = Math.ceil(len / 0.03), w = len / steps;
      const w0 = w * (1 - fd), w1 = w * fd;
      for (let t = 0; t < steps; t++) {
        const u = (t + 0.5) / steps;
        let gx = (x0 + dx * u + GRID_HALF) * GRID_SCALE;
        let gy = (y0 + dy * u + GRID_HALF) * GRID_SCALE;
        if (gx < 0) gx = 0; else if (gx > GRID_MAX) gx = GRID_MAX;
        if (gy < 0) gy = 0; else if (gy > GRID_MAX) gy = GRID_MAX;
        const ix = gx | 0, iy = gy | 0, fx = gx - ix, fy = gy - iy;
        const fx1 = 1 - fx, fy1 = 1 - fy;
        const s00 = fx1 * fy1, s10 = fx * fy1, s01 = fx1 * fy, s11 = fx * fy;
        const c00 = (iy * GRID + ix) * 8;
        const c10 = c00 + 8;
        const c01 = c00 + GRID * 8;
        const c11 = c01 + 8;
        raw[c00 + b0] += s00 * w0; raw[c00 + b1] += s00 * w1;
        raw[c10 + b0] += s10 * w0; raw[c10 + b1] += s10 * w1;
        raw[c01 + b0] += s01 * w0; raw[c01 + b1] += s01 * w1;
        raw[c11 + b0] += s11 * w0; raw[c11 + b1] += s11 * w1;
      }
    }
  }
  let d4 = EMPTY_D4;
  if (needD4) {
    d4 = new Float32Array(cells * 4);
    let sq4 = 0;
    for (let c = 0; c < cells; c++) {
      const base8 = c * 8, base4 = c * 4;
      for (let b = 0; b < 4; b++) {
        const v = Math.sqrt(raw[base8 + b] + raw[base8 + b + 4]);
        d4[base4 + b] = v;
        sq4 += v * v;
      }
    }
    const k4 = 1 / (Math.sqrt(sq4) || 1);
    for (let i = 0; i < d4.length; i++) d4[i] *= k4;
  }
  // Square roots in place, so one long stroke doesn't drown out the short ones.
  let sq8 = 0;
  for (let i = 0; i < raw.length; i++) {
    const v = Math.sqrt(raw[i]);
    raw[i] = v;
    sq8 += v * v;
  }
  const k8 = 1 / (Math.sqrt(sq8) || 1);
  for (let i = 0; i < raw.length; i++) raw[i] *= k8;
  return { d8: raw, d4 };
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

const cloudS = new Int16Array(CLOUD_POINTS);

/** Samples inked segments uniformly (skipping air jumps) with within-stroke smoothed unit tangents. */
function inkCloud(strokes: Pt[][]): Cloud {
  let m = 0, cum = 0;
  for (let si = 0; si < strokes.length; si++) {
    const st = strokes[si], slen = st.length;
    if (m + slen + 1 > segCap) ensureSegs(m + slen + 1);
    if (slen === 1) {
      const x = st[0][0], y = st[0][1];
      segX0[m] = x; segY0[m] = y; segX1[m] = x; segY1[m] = y;
      segS[m] = si; segFrom[m] = cum; cum += 1e-4; segTo[m] = cum; m++;
      continue;
    }
    for (let i = 1; i < slen; i++) {
      const x0 = st[i - 1][0], y0 = st[i - 1][1], x1 = st[i][0], y1 = st[i][1];
      const dx = x1 - x0, dy = y1 - y0, len = Math.sqrt(dx * dx + dy * dy);
      if (len > 1e-9) {
        segX0[m] = x0; segY0[m] = y0; segX1[m] = x1; segY1[m] = y1;
        segS[m] = si; segFrom[m] = cum; cum += len; segTo[m] = cum; m++;
      }
    }
  }
  const ox = new Float32Array(CLOUD_POINTS), oy = new Float32Array(CLOUD_POINTS);
  const oux = new Float32Array(CLOUD_POINTS), ouy = new Float32Array(CLOUD_POINTS);
  const out: Cloud = { x: ox, y: oy, ux: oux, uy: ouy };
  if (!m) return out;
  const invN = 1 / CLOUD_POINTS;
  for (let k = 0, j = 0; k < CLOUD_POINTS; k++) {
    const d = cum * (k + 0.5) * invN;
    while (j < m - 1 && segTo[j] < d) j++;
    const x0 = segX0[j], y0 = segY0[j], dx = segX1[j] - x0, dy = segY1[j] - y0;
    const span = segTo[j] - segFrom[j];
    const r = (d - segFrom[j]) / (span || 1);
    ox[k] = x0 + dx * r;
    oy[k] = y0 + dy * r;
    cloudS[k] = segS[j];
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len > 1e-9) { oux[k] = dx / len; ouy[k] = dy / len; } else { oux[k] = 1; ouy[k] = 0; }
  }
  for (let k = 0; k < CLOUD_POINTS; k++) {
    const prev = k > 0 && cloudS[k - 1] === cloudS[k] ? k - 1 : k;
    const next = k < CLOUD_POINTS - 1 && cloudS[k + 1] === cloudS[k] ? k + 1 : k;
    const dx = ox[next] - ox[prev], dy = oy[next] - oy[prev], len = Math.sqrt(dx * dx + dy * dy);
    if (len > 1e-6) { oux[k] = dx / len; ouy[k] = dy / len; }
  }
  return out;
}

/** Symmetric mean nearest-neighbour distance between two oriented ink clouds. */
function inkChamfer(a: Cloud, b: Cloud): number {
  const half = (P: Cloud, Q: Cloud) => {
    const Px = P.x, Py = P.y, Pux = P.ux, Puy = P.uy;
    const Qx = Q.x, Qy = Q.y, Qux = Q.ux, Quy = Q.uy;
    let sum = 0;
    for (let i = 0; i < CLOUD_POINTS; i++) {
      const px = Px[i], py = Py[i], pux = Pux[i], puy = Puy[i];
      let best = Infinity, bestSq = Infinity;
      for (let j = 0; j < CLOUD_POINTS; j++) {
        const dx = px - Qx[j], dy = py - Qy[j];
        const d2 = dx * dx + dy * dy;
        // Exact lower bound: CHAMFER_HEADING * (1 - cos) >= 0, so sqrt(d2) <= c.
        if (d2 >= bestSq) continue;
        const c = Math.sqrt(d2) + CHAMFER_HEADING * (1 - (pux * Qux[j] + puy * Quy[j]));
        if (c < best) { best = c; bestSq = best * best; }
      }
      sum += best;
    }
    return sum / CLOUD_POINTS;
  };
  return 0.5 * (half(a, b) + half(b, a));
}

const EMPTY_CLOUD: Cloud = { x: new Float32Array(0), y: new Float32Array(0), ux: new Float32Array(0), uy: new Float32Array(0) };

const shapeOf = (strokes: Pt[][], needCloud = true, needD4 = false): Shape => ({
  strokes,
  samples: strokes.map(sampleStroke),
  path: toPath(strokes, N),
  dirs: dirMap(strokes, needD4),
  cloud: needCloud ? inkCloud(strokes) : EMPTY_CLOUD,
});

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
    const Ax = A.x, Ay = A.y, Aux = A.ux, Auy = A.uy;
    const Bx = B.x, By = B.y, Bux = B.ux, Buy = B.uy;
    let fwd = 0, rev = 0;
    for (let k = 0; k < SAMPLES; k++) {
      const r = SAMPLES - 1 - k;
      const ax = Ax[k], ay = Ay[k], aux = Aux[k], auy = Auy[k];
      const fdx = ax - Bx[k], fdy = ay - By[k];
      const rdx = ax - Bx[r], rdy = ay - By[r];
      fwd += Math.sqrt(fdx * fdx + fdy * fdy) + HEADING_WEIGHT * (1 - aux * Bux[k] - auy * Buy[k]);
      rev += Math.sqrt(rdx * rdx + rdy * rdy) + HEADING_WEIGHT * (1 + aux * Bux[r] + auy * Buy[r]);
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
let lastDtwInk: Path | null = null;
let lastDtwRef: Path | null = null;

/** The DTW cost of lining the ink's path up with the reference's, per point. Leaves the alignment in `steps`. */
function dtw(ink: Path, ref: Path, band = BAND): number {
  lastDtwInk = ink;
  lastDtwRef = ref;
  const n = ink.x.length, m = ref.x.length, w = Math.ceil((n > m ? n : m) * band);
  const ix = ink.x, iy = ink.y, iux = ink.ux, iuy = ink.uy, iox = ink.ox, ioy = ink.oy, is = ink.s;
  const rx = ref.x, ry = ref.y, rux = ref.ux, ruy = ref.uy, rox = ref.ox, roy = ref.oy, rs = ref.s;
  const sameLen = n === m;
  const scale = (m - 1) / (n - 1);
  table.fill(Infinity, 0, n * m);
  for (let i = 0; i < n; i++) {
    const mid = sameLen ? i : Math.round(i * scale), row = i * m, prevRow = row - m;
    const x = ix[i], y = iy[i], ux = iux[i], uy = iuy[i], ox = iox[i], oy = ioy[i], air = is[i] < 0;
    const jMin = mid - w > 0 ? mid - w : 0;
    const jMax = mid + w < m ? mid + w : m - 1;
    for (let j = jMin; j <= jMax; j++) {
      const dx = x - rx[j], dy = y - ry[j], refAir = rs[j] < 0;
      let cost = Math.sqrt(dx * dx + dy * dy);
      if (air && refAir) cost *= AIR_AIR;
      else {
        const dox = ox - rox[j], doy = oy - roy[j];
        cost += COS_WEIGHT * (1 - (ux * rux[j] + uy * ruy[j])) + OFFSET_WEIGHT * Math.sqrt(dox * dox + doy * doy);
        if (air) cost += AIR_OVER_INK; else if (refAir) cost += INK_OVER_AIR;
      }
      if (i === 0 && j === 0) { table[0] = cost; steps[0] = 0; continue; }
      const both = i > 0 && j > 0 ? table[prevRow + j - 1] : Infinity;
      const up = i > 0 ? table[prevRow + j] : Infinity;
      const left = j > 0 ? table[row + j - 1] : Infinity;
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
  let better = false;
  let sortedPath = ink.path;
  let asSorted = asWritten;
  if (sorted.changed) {
    sortedPath = toPath(sorted.strokes, N);
    asSorted = dtw(sortedPath, ref.path);
    better = asSorted + REORDER_PENALTY < asWritten;
  }
  const d8 = better && sorted.turned ? dirMap(sorted.strokes, false).d8 : ink.dirs.d8;
  const dc = dirCost(d8, ref.dirs.d8);
  const aligned = (better ? asSorted : asWritten) + dc;
  const cost = (better ? asSorted + REORDER_PENALTY : asWritten) + dc;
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
    if (lastDtwInk !== path || lastDtwRef !== ref.path) dtw(path, ref.path);
    const t = nudgeTowards(path, ref.path);
    if (!t) break;
    strokes = nudged(strokes, t);
    path = toPath(strokes, N);
    let cost = dtw(path, ref.path);
    if (round === 0) {
      // Now that the ink sits better, its strokes may match up differently.
      const again = canonicalize(strokes, strokes.map(sampleStroke), ref.samples);
      if (again.changed) {
        const againPath = toPath(again.strokes, N), againCost = dtw(againPath, ref.path);
        if (againCost + REORDER_PENALTY < cost + (changed ? REORDER_PENALTY : 0)) {
          strokes = again.strokes; path = againPath; cost = againCost; changed = true;
        }
      }
    }
    tx += t.tx; ty += t.ty; sx *= t.sx; sy *= t.sy; hx += t.hx; hy += t.hy;
    const aligned = cost + dirCost(dirMap(strokes, false).d8, ref.dirs.d8);
    const paid = aligned + (changed ? REORDER_PENALTY : 0)
      + 0.25 * (tx * tx + ty * ty) + 0.14 * ((sx - 1) ** 2 + (sy - 1) ** 2) + 0.1 * (hx * hx + hy * hy);
    if (paid < best.cost) best = { plain: start.plain, cost: paid, aligned, strokes, path, changed };
  }
  return { ...best, cost: best.cost + CHAMFER_WEIGHT * inkChamfer(inkCloud(best.strokes), ref.cloud) };
}

const REACH = 0.11;       // ink this near a reference point, running much the same way, covers it
const REACH_SQ = REACH * REACH;
const SHORT_STROKE = 0.14; // a dot this short is covered by ink running almost any way

interface FlatInkPts {
  x: Float32Array;
  y: Float32Array;
  ux: Float32Array;
  uy: Float32Array;
  short: Uint8Array;
  off: Int32Array;
  len: Float32Array;
  count: number;
}

/** Points every 0.04 along each stroke, stored in flat typed arrays. */
function flatInkPoints(strokes: Pt[][]): FlatInkPts {
  const nSt = strokes.length;
  const off = new Int32Array(nSt + 1);
  const lens = new Float32Array(nSt);
  let total = 0;
  for (let si = 0; si < nSt; si++) {
    const st = strokes[si], m = st.length;
    off[si] = total;
    let len = 0;
    if (m === 1) total += 1;
    for (let i = 1; i < m; i++) {
      const dx = st[i][0] - st[i - 1][0], dy = st[i][1] - st[i - 1][1];
      const d = Math.sqrt(dx * dx + dy * dy);
      len += d;
      if (d >= 1e-6) total += Math.ceil(d / 0.04);
    }
    lens[si] = len;
  }
  off[nSt] = total;
  const px = new Float32Array(total), py = new Float32Array(total);
  const pux = new Float32Array(total), puy = new Float32Array(total);
  const pshort = new Uint8Array(total);
  let idx = 0;
  for (let si = 0; si < nSt; si++) {
    const st = strokes[si], m = st.length, sh = lens[si] < SHORT_STROKE ? 1 : 0;
    if (m === 1) {
      px[idx] = st[0][0]; py[idx] = st[0][1]; pux[idx] = 0; puy[idx] = 0; pshort[idx] = sh; idx++;
      continue;
    }
    for (let i = 1; i < m; i++) {
      const x0 = st[i - 1][0], y0 = st[i - 1][1];
      const dx = st[i][0] - x0, dy = st[i][1] - y0;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 1e-6) continue;
      const n = Math.ceil(d / 0.04), invN = 1 / n, ux = dx / d, uy = dy / d;
      for (let t = 0; t < n; t++) {
        const f = (t + 0.5) * invN;
        px[idx] = x0 + dx * f; py[idx] = y0 + dy * f;
        pux[idx] = ux; puy[idx] = uy; pshort[idx] = sh; idx++;
      }
    }
  }
  return { x: px, y: py, ux: pux, uy: puy, short: pshort, off, len: lens, count: idx };
}

/**
 * How much of each reference stroke has ink of its own, 0 to 1, and how long the stroke is. Each
 * bit of ink counts towards the one stroke it lies closest to, so a neighbour can't stand in for
 * a stroke that was never written.
 */
function coverage(ink: Pt[][], ref: Pt[][]): { covered: number; len: number }[] {
  const R = flatInkPoints(ref);
  const I = flatInkPoints(ink);
  const nRef = ref.length;
  const hit = new Uint8Array(R.count);
  const nearIdx = new Int32Array(R.count);
  const bestNearIdx = new Int32Array(R.count);
  const rx = R.x, ry = R.y, rux = R.ux, ruy = R.uy, rsh = R.short, roff = R.off;
  const ix = I.x, iy = I.y, iux = I.ux, iuy = I.uy, ish = I.short;
  for (let pi = 0; pi < I.count; pi++) {
    const px = ix[pi], py = iy[pi], pux = iux[pi], puy = iuy[pi], psh = ish[pi];
    let best = REACH + 0.06, bestCount = 0;
    for (let si = 0; si < nRef; si++) {
      const a = roff[si], b = roff[si + 1];
      let closest = Infinity, nNear = 0;
      for (let qi = a; qi < b; qi++) {
        const dx = px - rx[qi], dy = py - ry[qi];
        const d2 = dx * dx + dy * dy;
        if (d2 >= REACH_SQ) continue;
        const along = Math.abs(pux * rux[qi] + puy * ruy[qi]);
        if (along < (psh || rsh[qi] ? 0.3 : 0.55)) continue;
        nearIdx[nNear++] = qi;
        const c = Math.sqrt(d2) + 0.12 * (1 - along);
        if (c < closest) closest = c;
      }
      if (closest < best) {
        best = closest;
        bestCount = nNear;
        for (let k = 0; k < nNear; k++) bestNearIdx[k] = nearIdx[k];
      }
    }
    for (let k = 0; k < bestCount; k++) hit[bestNearIdx[k]] = 1;
  }
  const out = new Array<{ covered: number; len: number }>(nRef);
  for (let si = 0; si < nRef; si++) {
    const a = roff[si], b = roff[si + 1], len = b - a;
    let sum = 0;
    for (let qi = a; qi < b; qi++) sum += hit[qi];
    out[si] = { covered: len ? sum / len : 1, len: R.len[si] };
  }
  return out;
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

export function makeChecker(data: Record<string, CharMedians>, model?: FreehandModel | null) {
  let cachedChars: string[] | null = null;
  const getChars = () => (cachedChars ??= Object.keys(data));
  const refs = new Map<string, { shape: Shape; coarse: Path }>();
  const ref = (c: string) => {
    let r = refs.get(c);
    if (!r) {
      const shape = shapeOf(normalize(data[c].medians, false), true, !model);
      r = { shape, coarse: model ? shape.path : toPath(shape.strokes, N_COARSE) };
      refs.set(c, r);
    }
    return r;
  };

  /** How well the ink fits some of a character's strokes, seen as a character of their own. */
  const partFit = (ink: Shape, medians: Pt[][]) => plainFit(ink, shapeOf(normalize(medians, false), false, false)).cost;

  /**
   * Whether some of the target's strokes look unwritten, for ink that otherwise fits it. No real
   * character is "the target minus a stroke", so unfinished ink still beats every rival. Three
   * signs are weighed: how much better the ink fits without the stroke, as a character of its own
   * (`alone`) and in the place it has in the whole (`inPlace`), and how much ink covers it.
   */
  function missesStroke(ink: Shape, target: string, fit: Fit, strict = false): boolean {
    const meds = data[target].medians, whole = ref(target).shape.strokes, last = meds.length - 1;
    if (!last || fit.plain < EXACT) return false;
    let d8: Float32Array | null = null;
    const alone = (part: Pt[][]) => partFit(ink, part) / fit.plain;
    const inPlace = (part: Pt[][]) => {
      if (!d8) d8 = dirMap(fit.strokes, false).d8;
      return (dtw(fit.path, toPath(part, N)) + dirCost(d8, dirMap(part, false).d8)) / Math.max(fit.aligned, EXACT);
    };
    const cover = coverage(fit.strokes, whole);
    // Two strokes short is easier to see than one, so it gets the wider net unless both are well covered.
    // Ink with the full count can't be two short unless two strokes were broken, so a small ending out of place doesn't count.
    const twoThresh = strict ? 0.92 : 0.89;
    if (ink.strokes.length < meds.length && last >= 3 && Math.min(cover[last].covered, cover[last - 1].covered) < 0.85
      && (alone(meds.slice(0, -2)) < twoThresh || inPlace(whole.slice(0, -2)) < twoThresh)) return true;
    const missingLen = strict ? 0.22 : 0.30;
    const lastRatio = strict ? 0.95 : 0.92;
    const lastCov = strict ? 0.42 : 0.32;
    for (let k = 0; k < meds.length; k++) {
      const { covered, len } = cover[k];
      // A well-covered stroke (>=85% ink coverage) is already drawn; skip the expensive leave-one-out fit.
      if (covered >= 0.85) continue;
      const a = alone(without(meds, k));
      if (a < 0.72) return true;
      const needB = (a < 0.85 && covered < 0.65)
        || (covered === 0 && len >= missingLen && a < 0.94)
        || (k === last && ((a < lastRatio && covered < 0.85) || covered < lastCov));
      if (!needB) continue;
      const b = inPlace(without(whole, k));
      if (a < 0.85 && b < 0.88 && covered < 0.65) return true;
      if (covered === 0 && len >= missingLen && a < 0.94 && b < 0.95) return true;
      // The last stroke is the one usually still to come, so it takes less to wait for it.
      if (k === last && ((a < lastRatio && b < lastRatio && covered < 0.85) || (covered < lastCov && Math.min(a, b) < 0.98))) return true;
    }
    return false;
  }

  const wasmGeom = model?.wasmGeom ?? null;
  const refEmbeds = new Map<string, Float32Array>();
  const getRefEmbed = (c: string): Float32Array => {
    let e = refEmbeds.get(c);
    if (!e) {
      e = embedFreehandCnn(model!, data[c].medians.map(s => s.map(([x, y]): Pt => [x, -y])));
      refEmbeds.set(c, e);
    }
    return e;
  };
  const ensureWasmRef = (c: string): number => {
    const cp = c.codePointAt(0) ?? 0;
    if (wasmGeom && !wasmGeom.hasRef(cp)) wasmGeom.setRef(cp, data[c].medians);
    return cp;
  };

  function checkWithCnnWasm(strokes: Pt[][], target: string, cnn: CnnPrediction, needClean: boolean, finishedLimit: number): Verdict | null {
    if (!wasmGeom || !wasmGeom.setInk(strokes)) return null;
    const fitChar = (c: string) => {
      const cp = ensureWasmRef(c);
      return wasmGeom.fitChar(cp);
    };
    const fit = fitChar(target);
    if (!fit) return null;
    const geomTarget = fit.cost * SCORE_SCALE;
    let bestFit = cnn.best === target ? fit : (data[cnn.best] ? (fitChar(cnn.best) ?? fit) : fit);
    const bestGeom = data[cnn.best] ? bestFit.cost * SCORE_SCALE : Infinity;
    const hybridScore = (g: number, l: number) => HYBRID_GEOM_W * g + HYBRID_CNN_W * Math.min(HYBRID_NLL_CAP, cnn.lse - l);

    let rank = cnn.targetRank;
    let best = cnn.best;
    let score = hybridScore(geomTarget, cnn.targetLogit);
    let bestScore = cnn.best === target ? score : hybridScore(bestGeom, cnn.bestLogit);
    let rival = best === target ? cnn.second : best;
    let rivalScore = rival && data[rival]
      ? (rival === cnn.best
          ? bestScore
          : needClean
            ? hybridScore((fitChar(rival)?.cost ?? Infinity) * SCORE_SCALE, cnn.secondLogit)
            : Infinity)
      : Infinity;

    if (cnn.bestProb < HYBRID_GEOM_TIE_PROB) {
      const top3: { c: string; geom: number }[] = [];
      for (const c of [cnn.best, cnn.second, cnn.third]) {
        if (c && data[c] && !top3.some(t => t.c === c)) {
          const fc = fitChar(c);
          if (fc) top3.push({ c, geom: fc.cost * SCORE_SCALE });
        }
      }
      top3.sort((a, b) => a.geom - b.geom);
      if (top3.length > 0 && top3[0].geom <= HYBRID_GEOM_TIE_MAX && top3[0].c !== cnn.best) {
        best = top3[0].c;
        bestFit = fitChar(best) ?? bestFit;
        bestScore = top3[0].geom;
        const tIdx = top3.findIndex(t => t.c === target);
        rank = tIdx >= 0 ? tIdx + 1 : 99;
        score = geomTarget;
        rival = best === target ? (top3[1]?.c ?? "") : best;
        rivalScore = best === target ? (top3[1]?.geom ?? Infinity) : bestScore;
      }
    }

    const meds = data[target].medians;
    const geomSummary: GeomSummary = { geom: geomTarget, plain: fit.plain * SCORE_SCALE, aligned: fit.aligned * SCORE_SCALE };
    const close = geomTarget <= HYBRID_GEOM_MAX && score <= MAX_SCORE
      && (rank === 1 || (rank <= NEAR_RANK && score <= bestScore * NEAR_BEST));
    const targetCp = target.codePointAt(0) ?? 0;
    let incomplete: boolean;
    if (close) {
      const confidentComplete = cnn.pComplete >= 0.92 && cnn.targetProb >= 0.92;
      incomplete = (!confidentComplete && wasmGeom.missesStroke(targetCp, false))
        || (cnn.pComplete < 0.40 && wasmGeom.missesStroke(targetCp, true))
        || (cnn.pComplete < 0.06 && meds.length >= 4 && geomTarget > 0.115);
    } else {
      incomplete = geomTarget <= MAX_SCORE && meds.length > 1 && fit.plain >= EXACT
        && wasmGeom.hasBetterPart(targetCp, Math.min(fit.plain * 0.75, bestFit.aligned * 0.70));
    }
    const okAsFinal = close && !incomplete;
    if (okAsFinal) incomplete = looksUnfinished(strokes, target, meds, cnn, () => getRefEmbed(target), geomSummary);
    const ok = close && !incomplete;
    const finished = !close && best === target && !incomplete && score <= finishedLimit
      && strokes.length <= meds.length * JOINED && !looksUnfinished(strokes, target, meds, cnn, () => getRefEmbed(target), geomSummary);
    const clean = needClean && ok && rank === 1 && score <= CLEAN_SCORE && rivalScore >= score * CLEAN_MARGIN;
    return { ok, okAsFinal, rank, score, geom: geomTarget, best, bestScore, rival, rivalScore, incomplete, finished, clean };
  }

  /**
   * Checks the ink as written. Joined-up ink that fails may have a stroke running backwards after a turn
   * (the middle 横 of 已, written straight on from the 横折), which can't be turned round while it is part
   * of another. So when the CNN reads well joined-up ink as the whole character, it is checked again split at each such turn.
   */
  function checkWithCnn(strokes: Pt[][], target: string, cnn: CnnPrediction, needClean: boolean, finishedLimit = -1): Verdict {
    const v = checkOnce(strokes, target, cnn, needClean, finishedLimit);
    if (v.ok || cnn.best !== target || cnn.pComplete < SPLIT_PCOMP_MIN || strokes.length > data[target].medians.length * JOINED) return v;
    let best = v;
    for (const split of splitAtTurns(strokes)) {
      if (!turnsBack(split.strokes, split.at, ref(target).shape)) continue;
      const again = checkOnce(split.strokes, target, cnn, needClean, finishedLimit);
      if (again.ok && (!best.ok || again.score < best.score)) best = again;
    }
    return best;
  }

  function checkOnce(strokes: Pt[][], target: string, cnn: CnnPrediction, needClean: boolean, finishedLimit: number): Verdict {
    const wasmRes = checkWithCnnWasm(strokes, target, cnn, needClean, finishedLimit);
    if (wasmRes) return wasmRes;
    const shape = shapeOf(normalize(strokes, true), false, false);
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
      ? (rival === cnn.best
          ? bestScore
          : needClean
            ? hybridScore(fitChar(rival).cost * SCORE_SCALE, cnn.secondLogit)
            : Infinity)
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

    const meds = data[target].medians;
    const geomSummary: GeomSummary = { geom: geomTarget, plain: fit.plain * SCORE_SCALE, aligned: fit.aligned * SCORE_SCALE };
    const close = geomTarget <= HYBRID_GEOM_MAX && score <= MAX_SCORE
      && (rank === 1 || (rank <= NEAR_RANK && score <= bestScore * NEAR_BEST));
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
    const okAsFinal = close && !incomplete;
    if (okAsFinal) incomplete = looksUnfinished(strokes, target, meds, cnn, () => getRefEmbed(target), geomSummary);
    const ok = close && !incomplete;
    const finished = !close && best === target && !incomplete && score <= finishedLimit
      && strokes.length <= meds.length * JOINED && !looksUnfinished(strokes, target, meds, cnn, () => getRefEmbed(target), geomSummary);
    const clean = needClean && ok && rank === 1 && score <= CLEAN_SCORE && rivalScore >= score * CLEAN_MARGIN;
    return { ok, okAsFinal, rank, score, geom: geomTarget, best, bestScore, rival, rivalScore, incomplete, finished, clean };
  }

  /** Scores the ink against every known character and decides whether it is `target`. `finishedLimit` asks for `finished`, and is the worst score it may have. */
  function check(ink: Pt[][], target: string, opts?: { needClean?: boolean; finishedLimit?: number }): Verdict {
    const needClean = opts?.needClean !== false;
    const strokes = ink.filter(s => s.length > 0);
    if (!data[target] || !strokes.length) return { ok: false, okAsFinal: false, rank: Infinity, score: Infinity, geom: Infinity, best: "", bestScore: Infinity, rival: "", rivalScore: Infinity, incomplete: false, finished: false, clean: false };
    if (model) {
      const cnn = predictFreehandCnn(model, strokes, target);
      return checkWithCnn(strokes, target, cnn, needClean, opts?.finishedLimit);
    }
    const shape = shapeOf(normalize(strokes, true), false, true);
    const chars = getChars();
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
    return { ok, okAsFinal: ok, rank, score, geom: score, best: scored[0].c, bestScore, rival: rival?.c ?? "", rivalScore, incomplete, finished: false, clean };
  }

  /** Scores a 2-character word together using Batch-2 CNN inference (halves weight memory bandwidth). */
  function checkPair(
    ink0: Pt[][], target0: string, ink1: Pt[][], target1: string, opts?: { needClean?: boolean },
  ): [Verdict, Verdict] {
    const needClean = opts?.needClean !== false;
    const s0 = ink0.filter(s => s.length > 0), s1 = ink1.filter(s => s.length > 0);
    if (!model || !data[target0] || !s0.length || !data[target1] || !s1.length) {
      return [check(ink0, target0, opts), check(ink1, target1, opts)];
    }
    const [cnn0, cnn1] = predictFreehandCnnBatch2(model, s0, target0, s1, target1);
    return [
      checkWithCnn(s0, target0, cnn0, needClean),
      checkWithCnn(s1, target1, cnn1, needClean),
    ];
  }

  /** Builds the references ahead of time, a slice per call, so the first check doesn't stall. */
  function warm(budgetMs = 8): boolean {
    if (model) return true;
    const t = performance.now();
    for (const c of getChars()) {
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
   * target's stroke count by design, be told apart from ink that is still unfinished. `limit` is the
   * worst score that is still plausible.
   */
  function looksFinished(ink: Pt[][], target: string, score: number, limit = MAX_SCORE): boolean {
    const strokes = ink.filter(s => s.length > 0), meds = data[target]?.medians;
    if (!meds || !strokes.length || !(score <= limit)) return false;
    if (meds.length < 2) return true;
    if (wasmGeom && wasmGeom.setInk(strokes)) {
      const cp = ensureWasmRef(target);
      return wasmGeom.looksFinished(cp);
    }
    const shape = shapeOf(normalize(strokes, true)), whole = partFit(shape, meds);
    if (whole < EXACT) return true;
    const parts = meds.map((_, k) => without(meds, k));
    if (meds.length >= 4) parts.push(meds.slice(0, -2));
    return parts.every(p => partFit(shape, p) >= whole * FINISHED_FIT);
  }

  const strokeCount = (c: string) => data[c]?.medians.length ?? 0;

  const medians = (c: string) => data[c]?.medians ?? [];
  return { check, checkPair, looksFinished, strokeCount, warm, medians };
}
