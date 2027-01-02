import rawPayload from "../../../data/ink-quality.json" with { type: "json" };
import { qualityFeatures, type GeomSummary } from "./inkQuality.ts";
import type { Pt } from "./freehand.ts";
import type { CnnPrediction } from "../../../lib/freehandCnn.ts";

interface QuantLayer {
  outDim: number;
  inDim: number;
  scale: Float32Array;
  bias: Float32Array;
  q: Int8Array;
}

interface ParsedModel {
  featDim: number;
  mean: Float32Array;
  std: Float32Array;
  layers: QuantLayer[];
  fontOffsets: Record<string, number>;
}

let cached: ParsedModel | null = null;

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function loadModel(): ParsedModel {
  if (cached) return cached;
  const payload = rawPayload as { b64: string; fo?: Record<string, number> };
  const bytes = decodeBase64(payload.b64);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;
  const featDim = dv.getUint16(off, true); off += 2;
  const nLayers = bytes[off++]; off++; // reserved
  const readF32 = (n: number) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) { out[i] = dv.getFloat32(off, true); off += 4; }
    return out;
  };
  const mean = readF32(featDim);
  const std = readF32(featDim);
  const layers: QuantLayer[] = [];
  for (let li = 0; li < nLayers; li++) {
    const outDim = dv.getUint16(off, true); off += 2;
    const inDim = dv.getUint16(off, true); off += 2;
    const scale = readF32(outDim);
    const bias = readF32(outDim);
    const count = outDim * inDim;
    const q = new Int8Array(bytes.buffer, bytes.byteOffset + off, count);
    off += count;
    layers.push({ outDim, inDim, scale, bias, q });
  }
  cached = { featDim, mean, std, layers, fontOffsets: payload.fo ?? {} };
  return cached;
}

export function inkQualityFeatureCount(): number {
  return loadModel().featDim;
}

/** Per-character print-vs-handwriting embedding offset estimated from Pot1.1Train (0 for standard glyphs). */
export function refEmbedOffset(ch: string): number {
  return loadModel().fontOffsets[ch] ?? 0;
}

/** Returns probability in [0, 1] that the ink is missing a stroke or cut short. */
export function classifyUnfinished(
  strokes: Pt[][], medians: Pt[][], cnn: CnnPrediction,
  refEmbedDist: number, refEmbedCos: number, fit: GeomSummary,
): number {
  const m = loadModel();
  const feats = qualityFeatures(strokes, medians, cnn, refEmbedDist, refEmbedCos, fit);
  let cur = new Float32Array(m.featDim);
  for (let i = 0; i < m.featDim; i++) {
    const v = (feats[i] - m.mean[i]) / m.std[i];
    cur[i] = v < -6 ? -6 : v > 6 ? 6 : v;
  }
  const lastIdx = m.layers.length - 1;
  for (let li = 0; li <= lastIdx; li++) {
    const { outDim, inDim, scale, bias, q } = m.layers[li];
    const next = new Float32Array(outDim);
    const isLast = li === lastIdx;
    for (let r = 0; r < outDim; r++) {
      let acc = 0;
      const base = r * inDim;
      for (let c = 0; c < inDim; c++) acc += q[base + c] * cur[c];
      const val = bias[r] + acc * scale[r];
      next[r] = isLast ? val : (val > 0 ? val : 0);
    }
    cur = next;
  }
  const logit = cur[0];
  return 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, logit))));
}
