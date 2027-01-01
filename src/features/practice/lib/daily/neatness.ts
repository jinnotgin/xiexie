// How neat a right character is, 0 to 1. A small model fitted on CASIA's real handwriting, where neat, casual and
// readable cursive count as equally good (docs/daily-scoring.md). It runs on the device: part of it is the recognition network's view.
import fit from "../../../../data/daily-neatness.json";
import { embedRelaxedCnn, embedSimilarity, predictRelaxedCnn, type RelaxedModel } from "../../../../lib/relaxedCnn";
import type { Ink } from "../../../../lib/daily";
import { closeness } from "../closeness";
import { shapeKept } from "./strokeShape";

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
type Fit = typeof fit.server;
const weigh = (x: number[], p: Fit) => x.reduce((sum, v, i) => sum + clamp((v - p.mean[i]) / p.scale[i], -4, 4) * p.weights[i], p.bias);
/** The model's mark, spread over 51 to 100. */
const mark = (x: number[], p: Fit) => clamp(Math.round(51 + 49 / (1 + Math.exp(-(Math.log(29 / 20) + 1.0145 * (weigh(x, p) - p.middle) / p.spread)))), 51, 100);

/** `model` is null on a device that couldn't load the network: the shape alone then decides. */
export function neatnessOf(ink: Ink, ch: string, ref: Ink, model: RelaxedModel | null): number {
  const a = outline(ink), b = outline(ref), lines = residuals(ink, ref);
  const shape = [closeness(ink, ref), Math.abs(a.length / (b.length || 1) - 1), a.width, Math.abs(a.width - b.width), Math.abs(a.diagonal - b.diagonal)];
  let n = mark([...shape, ...lines], fit.server);
  if (model) {
    const p = predictRelaxedCnn(model, ink, ch), target = embedRelaxedCnn(model, ref.map(s => s.map(([x, y]) => [x, -y])));
    const view = [p.targetLogit, p.compLogit, p.targetProb, p.targetLogit - (p.best === ch ? p.secondLogit : p.bestLogit), ...Object.values(embedSimilarity(p.embed, target))];
    n = clamp(n + clamp(mark([...shape, ...Object.values(structure(ink, ref)), ...view, ...embedding(p.embed, target), ...lines], fit.device) - n, -20, 5), 51, 100);
  }
  return (n - 51) / 49 * shapeKept(ink, ref);
}

/** The ink's length, width and share of diagonal lines, for its size. */
function outline(ink: Ink) {
  const xs = ink.flatMap(s => s.map(p => p[0])), ys = ink.flatMap(s => s.map(p => p[1]));
  const width = Math.max(...xs) - Math.min(...xs), size = Math.hypot(width, Math.max(...ys) - Math.min(...ys)) || 1;
  let length = 0, diagonal = 0;
  for (const s of ink) for (let i = 1; i < s.length; i++) {
    const dx = s[i][0] - s[i - 1][0], dy = s[i][1] - s[i - 1][1];
    length += Math.hypot(dx, dy);
    diagonal += Math.min(Math.abs(dx), Math.abs(dy));
  }
  return { length: length / size, width: width / size, diagonal: diagonal / (length || 1) };
}

// Register the centre and spread of the drawn lines, rather than their
// bounding box. A single long tail should not resize every other stroke.
const count = 144;
function describe(ink: Ink, flip: boolean) {
  let length = 0;
  const segments = [];
  for (const stroke of ink) {
    for (let i = 1; i < stroke.length; i++) {
      const [x,y] = stroke[i-1], dx = stroke[i][0]-x, dy = stroke[i][1]-y;
      const size = Math.hypot(dx,dy);
      if (size) segments.push({x,y,dx,dy,size});
      length += size;
    }
  }
  if (!length) return [];
  const points = [];
  let cx=0, cy=0;
  let i=0, start=0;
  for (let k=0; k<count; k++) {
    const at = (k+0.5)*length/count;
    while (start+segments[i].size < at) start += segments[i++].size;
    const s = segments[i], t=(at-start)/s.size;
    const x=s.x+t*s.dx, y=(s.y+t*s.dy)*(flip?-1:1);
    points.push({x,y});
    cx+=x; cy+=y;
  }
  cx/=count; cy/=count;
  let variance=0;
  for (const p of points) {
    p.x-=cx; p.y-=cy;
    variance+=p.x*p.x+p.y*p.y;
  }
  const scale = 1/(Math.sqrt(variance/count)||1);
  for (const p of points) { p.x*=scale; p.y*=scale; }
  return points;
}

type Cloud = ReturnType<typeof describe>;
function residual(a: Cloud, b: Cloud) {
  const distances = a.map(p=>{
    let nearest=Infinity;
    for (const q of b) {
      const dx=p.x-q.x,dy=p.y-q.y;
      nearest=Math.min(nearest,dx*dx+dy*dy);
    }
    return Math.sqrt(nearest);
  }).sort((x,y)=>x-y);
  const at=(share: number)=>distances[Math.round(share)];
  return [distances.reduce((a,b)=>a+b,0)/a.length,at(135),at(142)];
}

/** How far the drawn lines stray from the character, and how much of it they leave uncovered: average, 94th and 99th percentile. */
function residuals(ink: Ink, ref: Ink): number[] {
  const a=describe(ink,false), b=describe(ref,true);
  return a.length&&b.length ? [...residual(a,b),...residual(b,a)] : [];
}

// Deposit line length on a small grid. A stroke contributes to its four
// nearest cells so crossing a cell boundary doesn't cause a jump in score.
const N = 9, AREA = N * N;
const MASS = 0, AXIS = AREA, TILT = 2 * AREA, END = 3 * AREA;
const inkGrid = new Float64Array(4 * AREA), refGrid = new Float64Array(4 * AREA);

function add(grid: Float64Array, i: number, w: number, axis: number, tilt: number, end: boolean) {
  if (end) grid[END + i] += w;
  else {
    grid[MASS + i] += w;
    grid[AXIS + i] += w * axis;
    grid[TILT + i] += w * tilt;
  }
}

function deposit(grid: Float64Array, x: number, y: number, w: number, axis: number, tilt: number, end: boolean) {
  const col = Math.min(N - 2, Math.max(0, Math.floor(x)));
  const row = Math.min(N - 2, Math.max(0, Math.floor(y)));
  const i = row * N + col, u = x - col, v = y - row;
  add(grid, i, w * (1 - u) * (1 - v), axis, tilt, end);
  add(grid, i + 1, w * u * (1 - v), axis, tilt, end);
  add(grid, i + N, w * (1 - u) * v, axis, tilt, end);
  add(grid, i + N + 1, w * u * v, axis, tilt, end);
}

function raster(ink: Ink, grid: Float64Array, flip: boolean) {
  grid.fill(0);
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const s of ink) for (const [x, y] of s) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  // Aspect ratio is scored separately. Compare layout in a common square.
  const sx = (N - 1) / (right - left || 1), sy = (N - 1) / (bottom - top || 1);
  let length = 0;
  for (const s of ink) {
    let x = 0, y = 0;
    for (let i = 0; i < s.length; i++) {
      const a = (s[i][0] - left) * sx, b = (flip ? bottom - s[i][1] : s[i][1] - top) * sy;
      if (!i || i === s.length - 1) {
        deposit(grid, a, b, (s.length === 1 ? 1 : 0.5) / ink.length, 0, 0, true);
      }
      if (i) {
        const dx = a - x, dy = b - y, d2 = dx * dx + dy * dy;
        if (d2 > 0) {
          // cos(2θ), sin(2θ) represent orientation independently of direction.
          const axis = (dx * dx - dy * dy) / d2, tilt = 2 * dx * dy / d2;
          const d = Math.sqrt(d2), steps = Math.ceil(d * 2);
          length += d;
          for (let j = 0; j < steps; j++) {
            const t = (j + 0.5) / steps;
            deposit(grid, x + t * dx, y + t * dy, d / steps, axis, tilt, false);
          }
        }
      }
      x = a;
      y = b;
    }
  }
  return 1 / (length || 1);
}

// Called synchronously. Scratch grids are overwritten on every call.
function structure(ink: Ink, medians: Ink): Record<string, number> {
  const a = raster(ink, inkGrid, false), b = raster(medians, refGrid, true);
  let layout = 0, orientation = 0, junctions = 0, endpoints = 0, worstCell = 0;
  let colShift = 0, rowShift = 0, horizontal = 0, vertical = 0, spacing = 0;
  for (let r = 0; r < N; r++) {
    let row = 0, col = 0;
    for (let c = 0; c < N; c++) {
      const i = r * N + c, j = c * N + r;
      const mass = a * inkGrid[i] - b * refGrid[i];
      row += mass;
      col += a * inkGrid[j] - b * refGrid[j];
      layout += Math.abs(mass);
      worstCell = Math.max(worstCell, Math.abs(mass));
      endpoints += Math.abs(inkGrid[END + i] - refGrid[END + i]);
      const ax = a * inkGrid[AXIS + i], ay = a * inkGrid[TILT + i];
      const bx = b * refGrid[AXIS + i], by = b * refGrid[TILT + i];
      orientation += Math.sqrt((ax - bx) ** 2 + (ay - by) ** 2);
      // At crossings and tight bends, opposing doubled orientations cancel.
      // Compare the mass lost to cancellation, a proxy for junction placement.
      junctions += Math.abs(mass - Math.sqrt(ax * ax + ay * ay) + Math.sqrt(bx * bx + by * by));
    }
    spacing += Math.abs(row) + Math.abs(col);
    colShift += col;
    rowShift += row;
    horizontal += Math.abs(colShift);
    vertical += Math.abs(rowShift);
  }
  return { layout, orientation, endpoints, junctions, worstCell, horizontal, vertical, spacing };
}

// The network's 448 channels are learned, not a grid on the page, so this sums up
// how they differ from the printed character's instead of weighing each one.
function embedding(a: Float32Array, b: Float32Array): number[] {
  if (a.length !== 448 || b.length !== a.length) throw Error("Expected two 448-channel embeddings");
  let aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) {
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  const ra = Math.sqrt(aa / a.length) || 1;
  const rb = Math.sqrt(bb / b.length) || 1;
  let mass = 0, refMass = 0, peak = 0, refPeak = 0, l1 = 0, maxDiff = 0;
  let lost = 0, gained = 0, strong = 0, refStrong = 0, shared = 0;
  let high = 0, refHigh = 0, commonHigh = 0, excess = 0, missing = 0;
  for (let i = 0; i < a.length; i++) {
    // Normalize each vector before assessing which positive activations agree.
    const x = a[i] / ra, y = b[i] / rb, d = Math.abs(x - y);
    mass += Math.max(0, x);
    refMass += Math.max(0, y);
    peak = Math.max(peak, x);
    refPeak = Math.max(refPeak, y);
    l1 += d;
    maxDiff = Math.max(maxDiff, d);
    if (x > 1) {
      strong++;
      gained += Math.max(0, x - y);
    }
    if (y > 1) {
      refStrong++;
      lost += Math.max(0, y - x);
    }
    if (x > 1 && y > 1) shared++;
    if (x > 2) high++;
    if (y > 2) refHigh++;
    if (x > 2 && y > 2) commonHigh++;
    if (x > 2) excess += Math.max(0, x - y);
    if (y > 2) missing += Math.max(0, y - x);
  }
  return [
    ra, ra / rb, mass / a.length, (mass - refMass) / a.length,
    peak, peak - refPeak, l1 / a.length, maxDiff,
    lost / (refStrong || 1), gained / (strong || 1),
    shared / (strong + refStrong - shared || 1),
    commonHigh / (high + refHigh - commonHigh || 1),
    excess / (high || 1), missing / (refHigh || 1),
  ];
}
