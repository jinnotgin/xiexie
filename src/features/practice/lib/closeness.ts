/* =========================================================
   How closely ink follows one character's shape: the daily's
   marks out of 100 (`matchOf` in src/lib/daily.ts), worked out
   on the device and again on the server.

   Kept apart from the practice checker (freehand.ts), which
   decides right or wrong: changing that must not move
   everyone's scores, and this is light enough for the server's
   time limit. The two share no code on purpose.
   ========================================================= */
import type { Pt } from "./freehand";

const N = 64;          // points per path
const BAND = 0.25;     // DTW warping window, as a fraction of the path
const BAND_W = Math.ceil(N * BAND);
const ANGLE_WEIGHT = 0.15;
const SPLIT_STEP = 0.025;             // corner detection works on points this far apart (unit box)
const SPLIT_STEP2 = SPLIT_STEP * SPLIT_STEP;
const SPLIT_SPAN = 2;                 // ...comparing the heading this many points before and after
const SPLIT_TURN = Math.PI * 0.3;     // a turn sharper than 54° splits the stroke
const PI = Math.PI;
const TWO_PI = 2 * Math.PI;
const HALF_PI = Math.PI * 0.5;

/** A resampled path: x, y, heading at each point, and the reference stroke it belongs to (-1 = pen in the air). */
interface Path { x: Float32Array; y: Float32Array; a: Float32Array; s: Int16Array }

const makePath = (): Path => ({
  x: new Float32Array(N),
  y: new Float32Array(N),
  a: new Float32Array(N),
  s: new Int16Array(N),
});

// Module-level scratch buffers reused across calls to eliminate per-point JS object/array allocations.
let flatX = new Float64Array(4096);
let flatY = new Float64Array(4096);
let flatSeg = new Float64Array(4096);
let spX = new Float64Array(4096);
let spY = new Float64Array(4096);
let spSeg = new Float64Array(4096);
let pxBuf = new Float64Array(8192);
let pyBuf = new Float64Array(8192);
let cumBuf = new Float64Array(8192);
let psBuf = new Int16Array(8192);
let turnBuf = new Float64Array(1024);

let normStarts = new Int32Array(256);
let normEnds = new Int32Array(256);
let spStarts = new Int32Array(512);
let spEnds = new Int32Array(512);
let orderBuf = new Int32Array(512);
let keyBuf = new Int32Array(512);
let revBuf = new Uint8Array(512);
let ksBuf = new Int32Array(64);

const refPath = makePath();
const asWrittenPath = makePath();
const sortedPath = makePath();
const refVX = new Float32Array(N);
const refVY = new Float32Array(N);
const refVA = new Float32Array(N);
const refVJ = new Int16Array(N);
const dtwTableBuf = new Float64Array(N * N);

function ensureFlat(cap: number): void {
  if (flatX.length >= cap) return;
  let n = flatX.length;
  while (n < cap) n *= 2;
  flatX = new Float64Array(n);
  flatY = new Float64Array(n);
  flatSeg = new Float64Array(n);
  spX = new Float64Array(n);
  spY = new Float64Array(n);
  spSeg = new Float64Array(n);
}

function ensureScratch(cap: number): void {
  if (pxBuf.length >= cap) return;
  let n = pxBuf.length;
  while (n < cap) n *= 2;
  pxBuf = new Float64Array(n);
  pyBuf = new Float64Array(n);
  cumBuf = new Float64Array(n);
  psBuf = new Int16Array(n);
}

function ensureStrokes(nSt: number, nSp: number): void {
  if (normStarts.length < nSt) {
    let n = normStarts.length;
    while (n < nSt) n *= 2;
    normStarts = new Int32Array(n);
    normEnds = new Int32Array(n);
  }
  const need = Math.max(nSt, nSp);
  if (spStarts.length < need) {
    let n = spStarts.length;
    while (n < need) n *= 2;
    const oldS = spStarts, oldE = spEnds;
    spStarts = new Int32Array(n);
    spEnds = new Int32Array(n);
    spStarts.set(oldS);
    spEnds.set(oldE);
    orderBuf = new Int32Array(n);
    keyBuf = new Int32Array(n);
    revBuf = new Uint8Array(n);
  }
}

function resampleScratch(m: number, out: Path): void {
  const total = cumBuf[m - 1] || 1;
  const stepD = total / (N - 1);
  const ox = out.x, oy = out.y, oa = out.a, os = out.s;
  let j = 0;
  const m2 = m - 2, m1 = m - 1;
  for (let k = 0; k < N; k++) {
    const d = stepD * k;
    while (j < m2 && cumBuf[j + 1] < d) j++;
    const j1 = j + 1 < m1 ? j + 1 : m1;
    const denom = (cumBuf[j1] - cumBuf[j]) || 1;
    const r = (d - cumBuf[j]) / denom;
    const px = pxBuf[j], py = pyBuf[j];
    const ddx = pxBuf[j1] - px, ddy = pyBuf[j1] - py;
    ox[k] = px + ddx * r;
    oy[k] = py + ddy * r;
    oa[k] = Math.atan2(ddy, ddx);
    os[k] = psBuf[j] === -1 || psBuf[j1] === -1 ? -1 : psBuf[j1];
  }
}

/** Normalizes reference medians into a unit box centred on 0 and resamples to N points. */
function buildRefPath(medians: Pt[][], out: Path): number {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  let totalPts = 0;
  for (let s = 0; s < medians.length; s++) {
    const st = medians[s];
    const len = st.length;
    if (!len) continue;
    totalPts += len + 2;
    for (let i = 0; i < len; i++) {
      const x = st[i][0], y = st[i][1];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  ensureScratch(totalPts + 16);
  const dx0 = x1 - x0, dy0 = y1 - y0;
  const inv = 1 / ((dx0 > dy0 ? dx0 : dy0) || 1);
  const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5;

  let m = 0, cum = 0;
  for (let s = 0; s < medians.length; s++) {
    const st = medians[s];
    const len = st.length;
    if (!len) continue;
    const fx = (st[0][0] - cx) * inv;
    const fy = (st[0][1] - cy) * inv;
    if (m > 0) {
      const lx = pxBuf[m - 1], ly = pyBuf[m - 1];
      pxBuf[m] = lx; pyBuf[m] = ly; psBuf[m] = -1; cumBuf[m] = cum; m++;
      const jdx = fx - lx, jdy = fy - ly;
      cum += Math.sqrt(jdx * jdx + jdy * jdy);
      pxBuf[m] = fx; pyBuf[m] = fy; psBuf[m] = -1; cumBuf[m] = cum; m++;
    }
    pxBuf[m] = fx; pyBuf[m] = fy; psBuf[m] = s; cumBuf[m] = cum; m++;
    for (let i = 1; i < len; i++) {
      const x = (st[i][0] - cx) * inv;
      const y = (st[i][1] - cy) * inv;
      const dx = x - pxBuf[m - 1], dy = y - pyBuf[m - 1];
      cum += Math.sqrt(dx * dx + dy * dy);
      pxBuf[m] = x; pyBuf[m] = y; psBuf[m] = s; cumBuf[m] = cum; m++;
    }
  }
  resampleScratch(m, out);

  // Compact non-air reference points so canonicalize skips air jumps branchlessly.
  let rvLen = 0;
  for (let j = 0; j < N; j++) {
    if (out.s[j] >= 0) {
      refVX[rvLen] = out.x[j];
      refVY[rvLen] = out.y[j];
      refVA[rvLen] = out.a[j];
      refVJ[rvLen] = j;
      rvLen++;
    }
  }
  return rvLen;
}

/** Builds a resampled Path from flat stroke buffers, reusing precomputed segment lengths. */
function buildInkPath(
  X: Float64Array, Y: Float64Array, Seg: Float64Array,
  starts: Int32Array, ends: Int32Array,
  order: Int32Array | null, rev: Uint8Array | null,
  nSt: number, renormalize: boolean, out: Path,
): void {
  let inv = 1, cx = 0, cy = 0;
  if (renormalize) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let oi = 0; oi < nSt; oi++) {
      const s = order ? order[oi] : oi;
      for (let i = starts[s], e = ends[s]; i < e; i++) {
        const x = X[i], y = Y[i];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    const dx0 = x1 - x0, dy0 = y1 - y0;
    inv = 1 / ((dx0 > dy0 ? dx0 : dy0) || 1);
    cx = (x0 + x1) * 0.5;
    cy = (y0 + y1) * 0.5;
  }

  let m = 0, cum = 0;
  for (let oi = 0; oi < nSt; oi++) {
    const s = order ? order[oi] : oi;
    const a = starts[s], b = ends[s];
    if (a >= b) continue;
    const isRev = rev ? rev[s] : 0;
    const firstIdx = isRev ? b - 1 : a;
    const fx = renormalize ? (X[firstIdx] - cx) * inv : X[firstIdx];
    const fy = renormalize ? (Y[firstIdx] - cy) * inv : Y[firstIdx];
    if (m > 0) {
      const lx = pxBuf[m - 1], ly = pyBuf[m - 1];
      pxBuf[m] = lx; pyBuf[m] = ly; psBuf[m] = -1; cumBuf[m] = cum; m++;
      const jdx = fx - lx, jdy = fy - ly;
      cum += Math.sqrt(jdx * jdx + jdy * jdy);
      pxBuf[m] = fx; pyBuf[m] = fy; psBuf[m] = -1; cumBuf[m] = cum; m++;
    }
    pxBuf[m] = fx; pyBuf[m] = fy; psBuf[m] = oi; cumBuf[m] = cum; m++;
    if (!isRev) {
      if (!renormalize) {
        for (let i = a + 1; i < b; i++) {
          cum += Seg[i];
          pxBuf[m] = X[i]; pyBuf[m] = Y[i]; psBuf[m] = oi; cumBuf[m] = cum; m++;
        }
      } else {
        for (let i = a + 1; i < b; i++) {
          cum += Seg[i] * inv;
          pxBuf[m] = (X[i] - cx) * inv; pyBuf[m] = (Y[i] - cy) * inv; psBuf[m] = oi; cumBuf[m] = cum; m++;
        }
      }
    } else if (!renormalize) {
      for (let i = b - 2; i >= a; i--) {
        cum += Seg[i + 1];
        pxBuf[m] = X[i]; pyBuf[m] = Y[i]; psBuf[m] = oi; cumBuf[m] = cum; m++;
      }
    } else {
      for (let i = b - 2; i >= a; i--) {
        cum += Seg[i + 1] * inv;
        pxBuf[m] = (X[i] - cx) * inv; pyBuf[m] = (Y[i] - cy) * inv; psBuf[m] = oi; cumBuf[m] = cum; m++;
      }
    }
  }
  resampleScratch(m, out);
}

/** Banded DTW alignment cost between two N-point paths. */
function dtw(A: Path, B: Path, band = BAND_W): number {
  const Ax = A.x, Ay = A.y, Aa = A.a;
  const Bx = B.x, By = B.y, Ba = B.a;
  const D = dtwTableBuf;
  D.fill(Infinity);
  for (let i = 0; i < N; i++) {
    const jMin = i > band ? i - band : 0;
    const jMax = i + band < N ? i + band : N - 1;
    const axi = Ax[i], ayi = Ay[i], aai = Aa[i];
    const row = i * N, prevRow = row - N;
    for (let j = jMin; j <= jMax; j++) {
      let prev: number;
      if (i === 0 && j === 0) {
        prev = 0;
      } else {
        prev = i > 0 ? D[prevRow + j] : Infinity;
        if (j > 0) {
          const left = D[row + j - 1];
          if (left < prev) prev = left;
          if (i > 0) {
            const diag = D[prevRow + j - 1];
            if (diag < prev) prev = diag;
          }
        }
      }
      let da = aai - Ba[j];
      if (da < 0) da = -da;
      if (da > PI) da = TWO_PI - da;
      const dx = axi - Bx[j], dy = ayi - By[j];
      D[row + j] = prev + Math.sqrt(dx * dx + dy * dy) + ANGLE_WEIGHT * da;
    }
  }
  return D[N * N - 1] / (2 * N);
}

/**
 * Matches each stroke in flat buffers to the compacted reference points and fills
 * `orderBuf` (sorted stroke indices) and `revBuf` (1 = drawn backwards).
 * Uses exact squared-distance lower-bound pruning before sqrt/angle math.
 */
function canonicalizeFlat(
  X: Float64Array, Y: Float64Array,
  starts: Int32Array, ends: Int32Array,
  nSt: number, rvLen: number,
): void {
  for (let s = 0; s < nSt; s++) {
    const a = starts[s], b = ends[s], len = b - a;
    const step = len >= 24 ? (len / 12) | 0 : 1;
    const maxK = Math.ceil(len / step) + 1;
    if (ksBuf.length < maxK) ksBuf = new Int32Array(maxK * 2);
    let klen = 0;
    for (let i = a; i + step < b; i += step) {
      const px = X[i], py = Y[i];
      const ang = Math.atan2(Y[i + step] - py, X[i + step] - px);
      let best = 0, bestC = Infinity, bestC2 = Infinity;
      for (let j = 0; j < rvLen; j++) {
        const dx = px - refVX[j], dy = py - refVY[j];
        const d2 = dx * dx + dy * dy;
        if (d2 >= bestC2) continue;
        let da = ang - refVA[j];
        if (da < 0) da = -da;
        if (da >= PI) da -= PI;
        if (da > HALF_PI) da = PI - da;
        const c = Math.sqrt(d2) + ANGLE_WEIGHT * da;
        if (c < bestC) { bestC = c; bestC2 = c * c; best = refVJ[j]; }
      }
      ksBuf[klen++] = best;
    }
    if (klen === 0) {
      const px = X[a], py = Y[a];
      let best = 0, bestC = Infinity, bestC2 = Infinity;
      for (let j = 0; j < rvLen; j++) {
        const dx = px - refVX[j], dy = py - refVY[j];
        const d2 = dx * dx + dy * dy;
        if (d2 >= bestC2) continue;
        let da = refVA[j];
        if (da < 0) da = -da;
        if (da >= PI) da -= PI;
        if (da > HALF_PI) da = PI - da;
        const c = Math.sqrt(d2) + ANGLE_WEIGHT * da;
        if (c < bestC) { bestC = c; bestC2 = c * c; best = refVJ[j]; }
      }
      ksBuf[klen++] = best;
    }
    let sum = 0;
    for (let i = 0; i < klen; i++) sum += ksBuf[i];
    const mean = sum / klen, mid = (klen - 1) * 0.5;
    let slope = 0;
    for (let i = 0; i < klen; i++) slope += (i - mid) * (ksBuf[i] - mean);
    revBuf[s] = slope < 0 ? 1 : 0;
    // Insertion sort small ksBuf (typically <= 13 entries).
    for (let i = 1; i < klen; i++) {
      const v = ksBuf[i];
      let j = i - 1;
      while (j >= 0 && ksBuf[j] > v) { ksBuf[j + 1] = ksBuf[j]; j--; }
      ksBuf[j + 1] = v;
    }
    keyBuf[s] = ksBuf[klen >> 1];
    orderBuf[s] = s;
  }
  // Stable insertion sort on orderBuf by keyBuf (matches Array.prototype.sort stability).
  for (let i = 1; i < nSt; i++) {
    const idx = orderBuf[i], k = keyBuf[idx];
    let j = i - 1;
    while (j >= 0 && keyBuf[orderBuf[j]] > k) { orderBuf[j + 1] = orderBuf[j]; j--; }
    orderBuf[j + 1] = idx;
  }
}

/**
 * How closely the ink follows one character's shape, lower = closer: without comparing any other character.
 * Cheap enough for the daily's server to score everyone's ink again.
 */
export function closeness(ink: Pt[][], medians: Pt[][]): number {
  return measure(ink, medians);
}

// For a monotone cutoff only. Restricting the alignment window and using just
// one stroke order gives an upper bound on the minimum cost. If that passes,
// no other alignment can change the verdict. Otherwise run the exact search.
export function passesCloseness(ink: Pt[][], medians: Pt[][], passes: (cost: number) => boolean) {
  return passes(measure(ink, medians, passes));
}

function measure(ink: Pt[][], medians: Pt[][], passes?: (cost: number) => boolean): number {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  let totalPts = 0, nSt = 0;
  for (let s = 0; s < ink.length; s++) {
    const st = ink[s];
    const len = st.length;
    if (!len) continue;
    nSt++;
    totalPts += len;
    for (let i = 0; i < len; i++) {
      const x = st[i][0], y = -st[i][1];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (!nSt) return Infinity;

  ensureFlat(totalPts + nSt + 16);
  ensureStrokes(nSt, nSt * 4 + 16);

  const dx0 = x1 - x0, dy0 = y1 - y0;
  const inv = 1 / ((dx0 > dy0 ? dx0 : dy0) || 1);
  const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5;

  // Normalize ink strokes into flat typed arrays and precompute per-segment lengths in one pass.
  let fp = 0, si = 0;
  for (let s = 0; s < ink.length; s++) {
    const st = ink[s];
    const len = st.length;
    if (!len) continue;
    normStarts[si] = fp;
    for (let i = 0; i < len; i++) {
      const x = (st[i][0] - cx) * inv;
      const y = (-st[i][1] - cy) * inv;
      flatX[fp] = x;
      flatY[fp] = y;
      if (i > 0) {
        const dx = x - flatX[fp - 1], dy = y - flatY[fp - 1];
        flatSeg[fp] = Math.sqrt(dx * dx + dy * dy);
      } else {
        flatSeg[fp] = 0;
      }
      fp++;
    }
    normEnds[si++] = fp;
  }

  if (passes) {
    buildRefPath(medians, refPath);
    ensureScratch(fp + nSt * 2 + 16);
    buildInkPath(flatX, flatY, flatSeg, normStarts, normEnds, null, null, nSt, false, asWrittenPath);
    const upper = dtw(asWrittenPath, refPath, 3);
    if (passes(upper)) return upper;
  }

  // Split normalized strokes at sharp corners directly into flat spX/spY/spSeg buffers.
  let spP = 0, nSp = 0;
  const w = SPLIT_SPAN;
  for (let s = 0; s < nSt; s++) {
    const a = normStarts[s], b = normEnds[s];
    const base = spP;
    let lx = flatX[a], ly = flatY[a];
    spX[spP] = lx; spY[spP] = ly; spSeg[spP] = 0; spP++;
    for (let i = a; i < b; i++) {
      const x = flatX[i], y = flatY[i];
      const dx = x - lx, dy = y - ly;
      const d2 = dx * dx + dy * dy;
      if (d2 >= SPLIT_STEP2) {
        spX[spP] = x; spY[spP] = y; spSeg[spP] = Math.sqrt(d2); spP++;
        lx = x; ly = y;
      }
    }
    const plen = spP - base;
    if (plen < 2 * w + 1) {
      spP = base;
      for (let i = a; i < b; i++) {
        spX[spP] = flatX[i]; spY[spP] = flatY[i]; spSeg[spP] = flatSeg[i]; spP++;
      }
      ensureStrokes(nSt, nSp + 1);
      spStarts[nSp] = base; spEnds[nSp] = spP; nSp++;
      continue;
    }
    if (turnBuf.length < plen) turnBuf = new Float64Array(plen * 2);
    for (let i = 0; i < w; i++) turnBuf[i] = 0;
    for (let i = plen - w; i < plen; i++) turnBuf[i] = 0;
    for (let i = w; i < plen - w; i++) {
      const idx = base + i;
      const a1 = Math.atan2(spY[idx] - spY[idx - w], spX[idx] - spX[idx - w]);
      const b1 = Math.atan2(spY[idx + w] - spY[idx], spX[idx + w] - spX[idx]);
      let t = a1 - b1;
      if (t < 0) t = -t;
      if (t > PI) t = TWO_PI - t;
      turnBuf[i] = t;
    }
    let start = 0;
    for (let i = w; i < plen - w; i++) {
      const ti = turnBuf[i];
      if (ti <= SPLIT_TURN || ti < turnBuf[i - 1] || ti < turnBuf[i + 1] || i - start < w) continue;
      ensureStrokes(nSt, nSp + 2);
      spStarts[nSp] = base + start; spEnds[nSp] = base + i + 1; nSp++;
      start = i;
    }
    ensureStrokes(nSt, nSp + 1);
    spStarts[nSp] = base + start; spEnds[nSp] = base + plen; nSp++;
  }

  const rvLen = buildRefPath(medians, refPath);
  ensureScratch(Math.max(fp, spP) + Math.max(nSt, nSp) * 2 + 16);

  buildInkPath(flatX, flatY, flatSeg, normStarts, normEnds, null, null, nSt, false, asWrittenPath);
  let best = dtw(asWrittenPath, refPath);

  const split = nSp > nSt;
  canonicalizeFlat(spX, spY, spStarts, spEnds, nSp, rvLen);
  buildInkPath(spX, spY, spSeg, spStarts, spEnds, orderBuf, revBuf, nSp, true, sortedPath);
  const c1 = dtw(sortedPath, refPath);
  if (c1 < best) best = c1;

  if (split) {
    canonicalizeFlat(flatX, flatY, normStarts, normEnds, nSt, rvLen);
    buildInkPath(flatX, flatY, flatSeg, normStarts, normEnds, orderBuf, revBuf, nSt, false, sortedPath);
    const c2 = dtw(sortedPath, refPath);
    if (c2 < best) best = c2;
  }

  return best;
}
