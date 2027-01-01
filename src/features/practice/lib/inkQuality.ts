import type { Pt } from "./relaxed.ts";
import type { CnnPrediction } from "../../../lib/relaxedCnn.ts";

// Compare the end of the trajectory and the ink covering the expected final
// strokes. Resample by distance so device sampling rates don't become features.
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
    return { end, len, first: path[0], samples: points.slice(start) };
  });
  return { points, paths, length, width: (right - left) / scale };
}

function distance([x, y]: Pt, [a, b]: Pt) {
  return Math.hypot(x - a, y - b);
}

function gaps(from: Pt[], to: Pt[]) {
  let sum = 0, max = 0;
  for (const [x, y] of from) {
    let min = Infinity;
    for (const [a, b] of to) min = Math.min(min, (x - a) ** 2 + (y - b) ** 2);
    sum += Math.sqrt(min);
    max = Math.max(max, min);
  }
  return [sum / from.length, Math.sqrt(max)];
}

export function qualityFeatures(strokes: Pt[][], medians: Pt[][], cnn: CnnPrediction) {
  const ink = describe(strokes, 1), ref = describe(medians, -1);
  const last = ink.paths.at(-1)!;
  const features = [
    cnn.targetLogit, cnn.lse - cnn.targetLogit, cnn.compLogit,
    medians.length, strokes.length / medians.length, ink.length / Math.max(0.1, ref.length),
    ink.width, ref.width, last.len, ...last.first, ...last.end,
    ...gaps(ref.points, ink.points), ...gaps(ink.points, ref.points),
  ];
  for (let i = 1; i <= 3; i++) {
    const part = ref.paths.at(-i) ?? ref.paths[0];
    features.push(part.len, ...part.first, ...part.end,
      distance(last.first, part.first), distance(last.end, part.end),
      ...gaps(part.samples, ink.points), ...gaps(part.samples, last.samples),
      gaps([part.end], ink.points)[0]);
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
