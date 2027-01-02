import type { Pt } from "./freehand";

interface Sample { x: number; y: number; angle: number }

const HINT_RADIUS = 155;       // ~15% of the 1024-unit pad: tolerates natural proportion/position drift
const SHIFT_RADIUS = 140;      // radius after applying a clamped whole-writing translation offset
const MAX_SHIFT = 110;         // max translation alignment (~11% of pad) so unrelated ink can't stretch to match
const STROKE_COVER = 0.55;     // fraction of a reference stroke needed to count it as already drawn
const SHORT_STROKE = 150;      // dots & short ticks have noisy angles
const PARTIAL_RADIUS = 95;     // conservative match radius for anti-early-reject partial detection

// Sample paths at even spacing in HanziWriter's 1024-unit square.
function sampleStroke(stroke: Pt[]): { points: Sample[]; length: number } {
  const points: Sample[] = [];
  let length = 0;
  for (let i = 1; i < stroke.length; i++) {
    const [x, y] = stroke[i - 1], dx = stroke[i][0] - x, dy = stroke[i][1] - y;
    const seg = Math.hypot(dx, dy);
    if (!seg) continue;
    length += seg;
    const n = Math.ceil(seg / 20);
    const angle = Math.atan2(dy, dx);
    for (let j = 0; j < n; j++) {
      const t = (j + 0.5) / n;
      points.push({ x: x + dx * t, y: y + dy * t, angle });
    }
  }
  return { points, length };
}

function samples(strokes: Pt[][]): Sample[] {
  return strokes.flatMap(s => sampleStroke(s).points);
}

function coverage(from: Sample[], to: Sample[], radius: number, minCos: number): number {
  const r2 = radius * radius;
  const hits = from.filter(p => to.some(q =>
    (p.x - q.x) ** 2 + (p.y - q.y) ** 2 < r2 && Math.abs(Math.cos(p.angle - q.angle)) > minCos));
  return hits.length / (from.length || 1);
}

/**
 * Matches drawn ink against each reference stroke by assigning every drawn point to its single
 * nearest compatible reference stroke. That tolerates position/proportion drift, split/joined
 * strokes, and out-of-order writing without double-counting parallel strokes (like 三 or 目).
 */
function matchStrokes(drawn: Sample[], refs: { points: Sample[]; length: number }[], radius: number, dx = 0, dy = 0) {
  const r2 = radius * radius;
  const covered = refs.map(r => new Uint8Array(r.points.length));
  let matchedDrawn = 0;
  let sumDx = 0;
  let sumDy = 0;

  for (const p of drawn) {
    const px = p.x + dx, py = p.y + dy;
    let bestStroke = -1;
    let bestD2 = r2;
    let bestQ: Sample | null = null;

    for (let s = 0; s < refs.length; s++) {
      const minCos = refs[s].length < SHORT_STROKE ? 0.35 : 0.55;
      for (const q of refs[s].points) {
        const d2 = (px - q.x) ** 2 + (py - q.y) ** 2;
        if (d2 < bestD2 && Math.abs(Math.cos(p.angle - q.angle)) > minCos) {
          bestD2 = d2;
          bestStroke = s;
          bestQ = q;
        }
      }
    }

    if (bestStroke < 0 || !bestQ) continue;
    matchedDrawn++;
    sumDx += bestQ.x - p.x;
    sumDy += bestQ.y - p.y;

    const minCos = refs[bestStroke].length < SHORT_STROKE ? 0.35 : 0.55;
    const pts = refs[bestStroke].points;
    for (let i = 0; i < pts.length; i++) {
      const q = pts[i];
      if ((px - q.x) ** 2 + (py - q.y) ** 2 < r2 && Math.abs(Math.cos(p.angle - q.angle)) > minCos) {
        covered[bestStroke][i] = 1;
      }
    }
  }

  const matched = refs.map((r, s) => {
    if (!r.points.length) return true;
    let hits = 0;
    for (const v of covered[s]) hits += v;
    return hits / r.points.length >= STROKE_COVER;
  });

  return { matched, matchedDrawn, sumDx, sumDy };
}

/**
 * Full hint plan for freehand mode: the ordered list of strokes not yet drawn (`missing`),
 * the first suggested stroke (`next`), and whether the ink sits cleanly in one half of a
 * split character (`partial`).
 */
export function freehandHintPlan(ink: Pt[][], medians: Pt[][], size: number) {
  if (!medians.length) return { next: -1, missing: [] as number[], partial: false };
  const padding = Math.round(size * 0.07);
  const scale = 1024 / (size - 2 * padding);
  const drawn = samples(ink.map(s => s.map(([x, y]): Pt => [(x - padding) * scale, 900 - (y - padding) * scale])));
  const refs = medians.map(sampleStroke);
  const allIndices = medians.map((_, i) => i);
  if (!drawn.length) return { next: 0, missing: allIndices, partial: false };

  const all = refs.flatMap(r => r.points);
  // Conservative partial check: a clear empty half stays writable during active writing so a
  // smaller component isn't rejected mid-character.
  const partial = coverage(drawn, all, PARTIAL_RADIUS, 0.7) >= 0.65 && (["x", "y"] as const).some(axis => {
    const center = axis === "x" ? 512 : 388; // y ranges from -124 to 900
    return all.some(p => p[axis] < center - 210) && all.some(p => p[axis] > center + 210) &&
      (drawn.every(p => p[axis] < center + 30) || drawn.every(p => p[axis] > center - 30));
  });

  const first = matchStrokes(drawn, refs, HINT_RADIUS);
  let { matched, matchedDrawn } = first;

  // If the learner started writing slightly off-centre, apply the clamped average offset of
  // matched points so neighbouring strokes in the shifted writing also line up.
  if (matchedDrawn >= Math.max(2, drawn.length * 0.25)) {
    const clamp = (v: number) => Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, v));
    const dx = clamp(first.sumDx / matchedDrawn);
    const dy = clamp(first.sumDy / matchedDrawn);
    if (Math.hypot(dx, dy) > 25) {
      const shifted = matchStrokes(drawn, refs, SHIFT_RADIUS, dx, dy);
      const count = (arr: boolean[]) => arr.filter(Boolean).length;
      if (count(shifted.matched) > count(matched)) {
        matched = shifted.matched;
        matchedDrawn = Math.max(matchedDrawn, shifted.matchedDrawn);
      }
    }
  }

  // Mostly unrelated ink (over 65% nowhere near the character) restarts from stroke 0.
  if (matchedDrawn / drawn.length < 0.35) return { next: 0, missing: allIndices, partial: false };

  const missing = allIndices.filter(i => !matched[i]);
  return { next: missing[0] ?? 0, missing, partial };
}

/** A stroke may be reversed, split across pen lifts, joined, or written slightly off-proportion. */
export function freehandHint(ink: Pt[][], medians: Pt[][], size: number) {
  const { next, partial } = freehandHintPlan(ink, medians, size);
  return { next, partial };
}
