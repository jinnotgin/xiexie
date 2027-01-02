import type { Pt } from "./freehand.ts";
import type { CnnPrediction } from "../../../lib/freehandCnn.ts";

const COVER_RADIUS = 0.09;

export interface GeomSummary {
  geom: number;
  plain: number;
  aligned: number;
}

// Compare the trajectory, global stroke coverage, geometric fit, and pen-up tail
// against the target reference medians. Resampled by distance so device sampling
// rates do not become features.
function describe(strokes: Pt[][], ySign: number) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const stroke of strokes) for (const [x, y] of stroke) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const scale = Math.hypot(right - left, bottom - top) || 1;
  const points: Pt[] = [];
  let length = 0;
  const paths = strokes.map(stroke => {
    const start = points.length;
    const path = stroke.map(([x, y]): Pt => [(x - left) / scale, (ySign > 0 ? y - top : bottom - y) / scale]);
    let len = 0;
    points.push(path[0]);
    for (let j = 1; j < path.length; j++) {
      const [x, y] = path[j - 1], dx = path[j][0] - x, dy = path[j][1] - y;
      const dist = Math.hypot(dx, dy);
      for (let d = Math.floor(len * 50) + 1; d <= (len + dist) * 50; d++) {
        const t = (d / 50 - len) / dist;
        points.push([x + t * dx, y + t * dy]);
      }
      len += dist;
    }
    length += len;
    const end = path[path.length - 1];
    points.push(end);
    return { start, endIdx: points.length, end, len, first: path[0], samples: points.slice(start) };
  });
  return { points, paths, length, width: (right - left) / scale };
}

function distance([x, y]: Pt, [a, b]: Pt) {
  return Math.hypot(x - a, y - b);
}

function gaps(from: Pt[], to: Pt[]): [number, number] {
  let sum = 0, max = 0;
  for (const [x, y] of from) {
    let min = Infinity;
    for (const [a, b] of to) {
      const d2 = (x - a) ** 2 + (y - b) ** 2;
      if (d2 < min) min = d2;
    }
    sum += Math.sqrt(min);
    if (min > max) max = min;
  }
  return [sum / from.length, Math.sqrt(max)];
}

function covGap(from: Pt[], to: Pt[]): [number, number, number] {
  let sum = 0, max = 0, hit = 0;
  const r2 = COVER_RADIUS * COVER_RADIUS;
  for (const [x, y] of from) {
    let min = Infinity;
    for (const [a, b] of to) {
      const d2 = (x - a) ** 2 + (y - b) ** 2;
      if (d2 < min) min = d2;
    }
    sum += Math.sqrt(min);
    if (min > max) max = min;
    if (min <= r2) hit++;
  }
  return [sum / from.length, Math.sqrt(max), hit / from.length];
}

export function qualityFeatures(
  strokes: Pt[][], medians: Pt[][], cnn: CnnPrediction,
  refEmbedDist: number, refEmbedCos: number, fit: GeomSummary,
) {
  const ink = describe(strokes, 1), ref = describe(medians, -1);
  const last = ink.paths.at(-1)!;

  // Single pass computing distance from every resampled reference point to ink.
  const nRefPts = ref.points.length;
  const refMinDist = new Float64Array(nRefPts);
  let refSum = 0, refMax = 0, refHit = 0;
  for (let i = 0; i < nRefPts; i++) {
    const [x, y] = ref.points[i];
    let min = Infinity;
    for (const [a, b] of ink.points) {
      const d2 = (x - a) ** 2 + (y - b) ** 2;
      if (d2 < min) min = d2;
    }
    const d = Math.sqrt(min);
    refMinDist[i] = d;
    refSum += d;
    if (d > refMax) refMax = d;
    if (d <= COVER_RADIUS) refHit++;
  }

  // Order-invariant per-stroke reference coverage stats.
  let minStrokeCov = 1, lowCovCount = 0;
  const strokeStats = ref.paths.map(part => {
    let sum = 0, max = 0, hit = 0;
    const count = part.endIdx - part.start;
    for (let k = part.start; k < part.endIdx; k++) {
      const d = refMinDist[k];
      sum += d;
      if (d > max) max = d;
      if (d <= COVER_RADIUS) hit++;
    }
    const cov = hit / count;
    if (cov < minStrokeCov) minStrokeCov = cov;
    if (cov < 0.35) lowCovCount++;
    return { mean: sum / count, max, cov, endDist: refMinDist[part.endIdx - 1] };
  });

  const features = [
    cnn.targetLogit, cnn.lse - cnn.targetLogit, cnn.compLogit, refEmbedDist, refEmbedCos,
    fit.geom, fit.plain, fit.aligned,
    medians.length, strokes.length / medians.length, ink.length / Math.max(0.1, ref.length),
    ink.width, ref.width, last.len, ...last.first, ...last.end,
    refSum / nRefPts, refMax, refHit / nRefPts,
    ...covGap(ink.points, ref.points),
    minStrokeCov, lowCovCount / ref.paths.length,
  ];
  for (let i = 1; i <= 3; i++) {
    const idx = ref.paths.length >= i ? ref.paths.length - i : 0;
    const part = ref.paths[idx];
    const st = strokeStats[idx];
    features.push(part.len, ...part.first, ...part.end,
      distance(last.first, part.first), distance(last.end, part.end),
      st.mean, st.max, st.cov, ...gaps(part.samples, last.samples), st.endDist);
  }
  // Sample backwards from pen-up to distinguish a missing final stroke
  // from a final stroke that was joined to its predecessor.
  for (const shape of [ink, ref]) {
    for (let j = 1; j <= 2; j++) {
      const path = shape.paths.at(-j) ?? shape.paths[0];
      features.push(path.len, ...path.first, ...path.end);
      for (const offset of [3, 7, 14]) {
        const point = path.samples.at(-offset) ?? path.first;
        features.push(point[0] - path.end[0], point[1] - path.end[1]);
      }
    }
  }
  for (let i = 1; i <= 2; i++) {
    const part = ref.paths.at(-i) ?? ref.paths[0];
    const tail = last.samples.slice(-part.samples.length);
    features.push(...gaps(part.samples, tail), ...gaps(tail, part.samples),
      ...gaps([last.end], part.samples));
  }
  return features;
}
