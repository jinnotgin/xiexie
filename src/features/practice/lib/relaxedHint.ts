import type { Pt } from "./relaxed";

// Sample both paths at the same spacing in HanziWriter's 1024-unit square.
// Keep absolute position: normalising a lone radical would stretch it across the pad.
function samples(strokes: Pt[][]) {
  const points: { x: number; y: number; angle: number }[] = [];
  for (const stroke of strokes) {
    for (let i = 1; i < stroke.length; i++) {
      const [x, y] = stroke[i - 1], dx = stroke[i][0] - x, dy = stroke[i][1] - y;
      const n = Math.ceil(Math.hypot(dx, dy) / 20);
      for (let j = 0; j < n; j++) {
        const t = (j + 0.5) / n;
        points.push({ x: x + dx * t, y: y + dy * t, angle: Math.atan2(dy, dx) });
      }
    }
  }
  return points;
}

/** A stroke may be reversed, split across pen lifts, or joined to another stroke. */
export function relaxedHint(ink: Pt[][], medians: Pt[][], size: number) {
  const padding = Math.round(size * 0.07);
  const scale = 1024 / (size - 2 * padding);
  const drawn = samples(ink.map(s => s.map(([x, y]): Pt => [(x - padding) * scale, 900 - (y - padding) * scale])));
  const refs = medians.map(s => samples([s]));
  type Samples = ReturnType<typeof samples>;
  function coverage(from: Samples, to: Samples) {
    const hits = from.filter(p => to.some(q =>
      (p.x - q.x) ** 2 + (p.y - q.y) ** 2 < 65 ** 2 && Math.abs(Math.cos(p.angle - q.angle)) > 0.8));
    return hits.length / (from.length || 1);
  }
  const all = refs.flat();
  if (!drawn.length || coverage(drawn, all) < 0.75) return { next: 0, partial: false };
  // A clear empty half must stay writable even if the whole-shape checker
  // recognises a smaller character, or split strokes exceed the normal count.
  const partial = (["x", "y"] as const).some(axis => {
    const center = axis === "x" ? 512 : 388; // y ranges from -124 to 900
    return all.some(p => p[axis] < center - 210) && all.some(p => p[axis] > center + 210) &&
      (drawn.every(p => p[axis] < center + 30) || drawn.every(p => p[axis] > center - 30));
  });
  const next = refs.findIndex(s => coverage(s, drawn) < 0.8);
  return { next: Math.max(0, next), partial };
}
