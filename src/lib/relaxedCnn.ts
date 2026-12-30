/* =========================================================
   Compact quantized int8 CNN for local relaxed-mode matching.
   Pure TypeScript with zero Node imports and an optional
   389-byte WebAssembly SIMD128 pointwise/linear kernel
   (automatic 4x-unrolled JS fallback when SIMD is absent).

   Binary format ("XXNN" v1, gzipped in src/data/relaxed-cnn.bin.gz):
     - magic "XXNN" (4B)
     - version u32 (1), numClasses u32, charsUtf8Len u32, charsUtf8
     - numLayers u32
     - per layer: nameLen u32, nameUtf8, ndims u32, dims u32[ndims],
                  scale f32[dims[0]], bias f32[dims[0]], weight i8[prod(dims)]
     Dequantization: w = q * scale[co].
   ========================================================= */
type Pt = [number, number];

const SZ = 48;
const PLANE = SZ * SZ;
const ASPECT_NN = 0.35;
const MIN_SPREAD = 0.25;
const NORM_HALF = 0.65;
const BORDER = 1.5;
const INNER = SZ - 2 * BORDER; // 45.0

// Scratch slots at offset 0 of the shared backing buffer (each 92,160 B = 24*24*40 = 12*12*160 f32).
const BUF_FLOATS = 23040;
const BUF_BYTES = BUF_FLOATS * 4;
const BUF_A_PTR = 0;
const BUF_B_PTR = BUF_BYTES;
const BUF_C_PTR = BUF_BYTES * 2;
const WEIGHTS_START = BUF_BYTES * 3; // 276,480 B (16-byte aligned)

// 389-byte WASM SIMD128 kernel:
//   pw(inPtr, wPtr, bPtr, outPtr, resPtr, N, Cin, Cout, act)
// Uses co-outer ordering and two f32x4 accumulators (requires Cin % 8 === 0, 16B-aligned rows).
// act: 0 = linear, 1 = Hardswish, 2 = linear + res[n * Cout + co] (safe when resPtr === outPtr).
const WASM_PW_B64 =
  "AGFzbQEAAAABDQFgCX9/f39/f39/fwACDAEDZW52A21lbQIAAQMCAQAHBgECcHcAAArRAgHOAgQKfwN7An0Df0MAAAAA/RMhFSAGQQJ0IREgB0ECdCESIAEhDSACIRBBACEKA0AgACEMIAMgCkECdGohDiAEIApBAnRqIQ9BACEJA0AgFSETIBUhFCAMIRggDSEZIAwgEWohGgNAIBMgGP0AAgAgGf0AAgD95gH95AEhEyAUIBj9AAIQIBn9AAIQ/eYB/eQBIRQgGEEgaiIYIBlBIGohGSAaSQ0ACyATIBT95AEiE/0fACAT/R8BkiAT/R8CkiAT/R8DkiAQKgIAkiEWIAhBAUYEQCAWQwAAQECSQwAAAACXQwAAwECWIRcgFiAXlEOrqio+lCEWBSAIQQJGBEAgFiAPKgIAkiEWCwsgDiAWOAIAIAwgEWohDCAOIBJqIQ4gDyASaiEPIAlBAWoiCSAFSQ0ACyANIBFqIQ0gEEEEaiEQIApBAWoiCiAHSQ0ACws=";

type WasmPwFn = (
  inPtr: number, wPtr: number, bPtr: number, outPtr: number, resPtr: number,
  n: number, cin: number, cout: number, act: number,
) => void;

interface DwLayer { w: Float32Array; b: Float32Array; c: number } // w transposed to (9, C) KHWC
interface PwLayer { wPtr: number; bPtr: number; cin: number; cout: number }

export interface RelaxedModel {
  chars: string[];
  charIndex: Map<string, number>;
  numClasses: number;
  stemW: Float32Array; // (40, 7, 3, 3)
  stemB: Float32Array; // (40)
  dw: Record<string, DwLayer>;
  pw: Record<string, PwLayer>;
  f32: Float32Array;
  wasmPw: WasmPwFn | null;
  input: Float32Array; // reusable (7, 48, 48) CHW raster buffer
}

export interface CnnPrediction {
  best: string;
  bestLogit: number;
  second: string;
  secondLogit: number;
  third: string;
  thirdLogit: number;
  targetLogit: number;
  targetRank: number; // 1, 2, 3, or 99
  lse: number;
  targetProb: number;
  bestProb: number;
  compLogit: number;
  pComplete: number;
  logits: Float32Array; // view into scratch buffer, valid until next predictRelaxedCnn call
}

const align16 = (n: number) => (n + 15) & ~15;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const hardswish = (x: number) => x * clamp(x + 3, 0, 6) * (1 / 6);

// Static coordinate planes (ch 5 = x, ch 6 = y) in [-1, 1].
const COORD_X = new Float32Array(PLANE);
const COORD_Y = new Float32Array(PLANE);
for (let y = 0; y < SZ; y++) {
  const yv = (y / (SZ - 1)) * 2 - 1;
  const row = y * SZ;
  for (let x = 0; x < SZ; x++) {
    COORD_X[row + x] = (x / (SZ - 1)) * 2 - 1;
    COORD_Y[row + x] = yv;
  }
}

let cachedWasmBytes: Uint8Array | null | undefined;
let cachedWasmMod: WebAssembly.Module | null = null;

function getWasmPwModule(): WebAssembly.Module | null {
  if (cachedWasmBytes !== undefined) return cachedWasmMod;
  try {
    if (typeof WebAssembly === "undefined" || typeof atob === "undefined") {
      cachedWasmBytes = null;
      return null;
    }
    const bin = atob(WASM_PW_B64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    cachedWasmBytes = bytes;
    if (!WebAssembly.validate(bytes)) return null;
    cachedWasmMod = new WebAssembly.Module(bytes);
    return cachedWasmMod;
  } catch {
    cachedWasmBytes = null;
    cachedWasmMod = null;
    return null;
  }
}

const PW_LAYER_NAMES = new Set([
  "s1_down_pw", "s1_b0_pw1", "s1_b0_pw2",
  "s2_down_pw", "s2_b0_pw1", "s2_b0_pw2", "s2_b1_pw1", "s2_b1_pw2",
  "s3_down_pw", "s3_b0_pw1", "s3_b0_pw2", "s3_b1_pw1", "s3_b1_pw2", "s3_b2_pw1", "s3_b2_pw2",
  "head_fc", "cls", "comp",
]);

const DW_LAYER_NAMES = new Set([
  "s1_down_dw", "s1_b0_dw",
  "s2_down_dw", "s2_b0_dw", "s2_b1_dw",
  "s3_down_dw", "s3_b0_dw", "s3_b1_dw", "s3_b2_dw",
  "np_dw",
]);

interface RawLayer {
  name: string;
  dims: number[];
  scaleOff: number;
  biasOff: number;
  qOff: number;
  total: number;
}

/** Parses an inflated XXNN v1 binary buffer into a ready-to-run RelaxedModel. */
export function parseRelaxedModel(bytes: Uint8Array): RelaxedModel {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || bytes[0] !== 0x58 || bytes[1] !== 0x58 || bytes[2] !== 0x4e || bytes[3] !== 0x4e) {
    throw new Error("Invalid relaxed CNN header (expected XXNN)");
  }
  let off = 4;
  const ver = dv.getUint32(off, true); off += 4;
  if (ver !== 1) throw new Error(`Unsupported relaxed CNN version: ${ver}`);
  const numClasses = dv.getUint32(off, true); off += 4;
  const charsLen = dv.getUint32(off, true); off += 4;
  const charsStr = new TextDecoder().decode(bytes.subarray(off, off + charsLen)); off += charsLen;
  const chars = Array.from(charsStr);
  if (chars.length !== numClasses) {
    throw new Error(`Relaxed CNN char table length mismatch: ${chars.length} != ${numClasses}`);
  }
  const charIndex = new Map<string, number>();
  for (let i = 0; i < chars.length; i++) charIndex.set(chars[i], i);

  const numLayers = dv.getUint32(off, true); off += 4;
  const decoder = new TextDecoder();
  const raws: RawLayer[] = [];
  let pwBytes = 0;
  for (let i = 0; i < numLayers; i++) {
    const nlen = dv.getUint32(off, true); off += 4;
    const name = decoder.decode(bytes.subarray(off, off + nlen)); off += nlen;
    const ndims = dv.getUint32(off, true); off += 4;
    const dims: number[] = [];
    let total = 1;
    for (let d = 0; d < ndims; d++) {
      const v = dv.getUint32(off, true); off += 4;
      dims.push(v);
      total *= v;
    }
    const cout = dims[0];
    const scaleOff = off; off += 4 * cout;
    const biasOff = off; off += 4 * cout;
    const qOff = off; off += total;
    raws.push({ name, dims, scaleOff, biasOff, qOff, total });
    if (PW_LAYER_NAMES.has(name)) {
      pwBytes += align16(total * 4) + align16(cout * 4);
    }
  }
  if (off !== bytes.byteLength) {
    throw new Error(`Relaxed CNN trailing bytes: ${bytes.byteLength - off}`);
  }

  const totalBytes = WEIGHTS_START + pwBytes;
  const wasmMod = getWasmPwModule();
  let buffer: ArrayBuffer;
  let wasmPw: WasmPwFn | null = null;
  if (wasmMod) {
    const pages = Math.ceil(totalBytes / 65536);
    const mem = new WebAssembly.Memory({ initial: pages });
    const inst = new WebAssembly.Instance(wasmMod, { env: { mem } });
    wasmPw = inst.exports.pw as WasmPwFn;
    buffer = mem.buffer;
  } else {
    buffer = new ArrayBuffer(totalBytes);
  }
  const f32 = new Float32Array(buffer);

  let stemW: Float32Array | null = null;
  let stemB: Float32Array | null = null;
  const dw: Record<string, DwLayer> = {};
  const pw: Record<string, PwLayer> = {};
  let cursor = WEIGHTS_START;

  for (const r of raws) {
    const cout = r.dims[0];
    const inner = r.total / cout;
    const scale = new Float32Array(cout);
    const bias = new Float32Array(cout);
    for (let c = 0; c < cout; c++) {
      scale[c] = dv.getFloat32(r.scaleOff + c * 4, true);
      bias[c] = dv.getFloat32(r.biasOff + c * 4, true);
    }
    const q = new Int8Array(bytes.buffer, bytes.byteOffset + r.qOff, r.total);

    if (r.name === "stem") {
      stemW = new Float32Array(r.total);
      for (let co = 0; co < cout; co++) {
        const sc = scale[co];
        const base = co * inner;
        for (let k = 0; k < inner; k++) stemW[base + k] = q[base + k] * sc;
      }
      stemB = bias;
    } else if (DW_LAYER_NAMES.has(r.name)) {
      // Transpose (C, 1, 3, 3) -> (9, C) KHWC for contiguous NHWC depthwise loops.
      const w = new Float32Array(9 * cout);
      for (let c = 0; c < cout; c++) {
        const sc = scale[c];
        const src = c * 9;
        for (let k = 0; k < 9; k++) w[k * cout + c] = q[src + k] * sc;
      }
      dw[r.name] = { w, b: bias, c: cout };
    } else if (PW_LAYER_NAMES.has(r.name)) {
      const cin = r.dims[1];
      const wPtr = cursor;
      const wf = wPtr >> 2;
      for (let co = 0; co < cout; co++) {
        const sc = scale[co];
        const base = co * cin;
        for (let ci = 0; ci < cin; ci++) f32[wf + base + ci] = q[base + ci] * sc;
      }
      cursor += align16(r.total * 4);
      const bPtr = cursor;
      f32.set(bias, bPtr >> 2);
      cursor += align16(cout * 4);
      pw[r.name] = { wPtr, bPtr, cin, cout };
    } else {
      throw new Error(`Unexpected relaxed CNN layer: ${r.name}`);
    }
  }

  if (!stemW || !stemB) throw new Error("Relaxed CNN missing stem layer");
  for (const name of DW_LAYER_NAMES) if (!dw[name]) throw new Error(`Relaxed CNN missing layer: ${name}`);
  for (const name of PW_LAYER_NAMES) if (!pw[name]) throw new Error(`Relaxed CNN missing layer: ${name}`);

  return {
    chars,
    charIndex,
    numClasses,
    stemW,
    stemB,
    dw,
    pw,
    f32,
    wasmPw,
    input: new Float32Array(7 * PLANE),
  };
}

function bilinearSplat(out: Float32Array, planeOff: number, px: number, py: number, val: number): void {
  let ix = Math.floor(px);
  let iy = Math.floor(py);
  if (ix < 0) ix = 0; else if (ix > SZ - 2) ix = SZ - 2;
  if (iy < 0) iy = 0; else if (iy > SZ - 2) iy = SZ - 2;
  const fx = clamp(px - ix, 0, 1);
  const fy = clamp(py - iy, 0, 1);
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  const row0 = planeOff + iy * SZ + ix;
  const row1 = row0 + SZ;
  out[row0] += val * w00;
  out[row0 + 1] += val * w10;
  out[row1] += val * w01;
  out[row1 + 1] += val * w11;
}

/**
 * Rasterizes screen-space strokes (y down) into a (7, 48, 48) CHW tensor matching
 * C_SOURCE in scripts/train-relaxed-cnn.py (flip_y=1, aug_mode=0, cut_mode=0):
 *   ch 0: sqrt-compressed density, normalized by max(ch 0)
 *   ch 1..4: 4 undirected orientation bins, sqrt-compressed and scaled by 1/max(ch 0)
 *   ch 5, 6: coordinate ramps x, y in [-1, 1]
 */
export function rasterizeForCnn(strokes: Pt[][], out: Float32Array): void {
  out.fill(0, 0, 5 * PLANE);

  const nonEmpty: Pt[][] = [];
  for (let s = 0; s < strokes.length && nonEmpty.length < 128; s++) {
    if (strokes[s].length > 0) nonEmpty.push(strokes[s]);
  }
  const nSt = nonEmpty.length;
  const stOff = new Int32Array(nSt + 1);
  let totalPts = 0;
  for (let s = 0; s < nSt; s++) {
    stOff[s] = totalPts;
    totalPts += nonEmpty[s].length;
  }
  stOff[nSt] = totalPts;

  const lx = new Float64Array(totalPts);
  const ly = new Float64Array(totalPts);
  for (let s = 0, p = 0; s < nSt; s++) {
    const st = nonEmpty[s];
    for (let i = 0; i < st.length; i++, p++) {
      lx[p] = st[i][0];
      ly[p] = -st[i][1]; // flip_y = 1 (screen y-down -> math y-up)
    }
  }

  // Moment normalization matching moment_normalize in C_SOURCE.
  let total = 0, cx = 0, cy = 0;
  for (let s = 0; s < nSt; s++) {
    const a = stOff[s], b = stOff[s + 1];
    if (b - a === 1) {
      total += 1e-3;
      cx += lx[a] * 1e-3;
      cy += ly[a] * 1e-3;
    }
    for (let i = a + 1; i < b; i++) {
      const dx = lx[i] - lx[i - 1], dy = ly[i] - ly[i - 1];
      const len = Math.sqrt(dx * dx + dy * dy);
      total += len;
      cx += 0.5 * (lx[i] + lx[i - 1]) * len;
      cy += 0.5 * (ly[i] + ly[i - 1]) * len;
    }
  }
  if (total <= 1e-9) {
    lx.fill(0);
    ly.fill(0);
  } else {
    cx /= total;
    cy /= total;
    let sqx = 0, sqy = 0;
    for (let s = 0; s < nSt; s++) {
      const a = stOff[s], b = stOff[s + 1];
      for (let i = a + 1; i < b; i++) {
        const dx = lx[i] - lx[i - 1], dy = ly[i] - ly[i - 1];
        const len = Math.sqrt(dx * dx + dy * dy);
        const px = lx[i - 1] - cx, qx = lx[i] - cx;
        const py = ly[i - 1] - cy, qy = ly[i] - cy;
        sqx += len * (px * px + px * qx + qx * qx) / 3;
        sqy += len * (py * py + py * qy + qy * qy) / 3;
      }
    }
    const sx = Math.sqrt(sqx / total);
    const sy = Math.sqrt(sqy / total);
    let size = Math.sqrt(0.5 * (sx * sx + sy * sy));
    if (size < 1e-9) size = 1;
    const rx = sx < MIN_SPREAD * size ? MIN_SPREAD * size : sx;
    const ry = sy < MIN_SPREAD * size ? MIN_SPREAD * size : sy;
    const kx = 1 / (Math.sqrt(12) * Math.pow(rx, ASPECT_NN) * Math.pow(size, 1 - ASPECT_NN));
    const ky = 1 / (Math.sqrt(12) * Math.pow(ry, ASPECT_NN) * Math.pow(size, 1 - ASPECT_NN));
    for (let i = 0; i < totalPts; i++) {
      lx[i] = (lx[i] - cx) * kx;
      ly[i] = (ly[i] - cy) * ky;
    }
  }

  // Splat density (ch 0) and 4 undirected orientation bins (ch 1..4).
  for (let s = 0; s < nSt; s++) {
    const a = stOff[s], end = stOff[s + 1];
    const slen = end - a;
    if (slen <= 0) continue;
    if (slen === 1) {
      const px = clamp((lx[a] + NORM_HALF) / (2 * NORM_HALF) * INNER + BORDER, 0, 46.9999);
      const py = clamp((NORM_HALF - ly[a]) / (2 * NORM_HALF) * INNER + BORDER, 0, 46.9999);
      bilinearSplat(out, 0, px, py, 1);
      for (let c = 1; c <= 4; c++) bilinearSplat(out, c * PLANE, px, py, 0.25);
      continue;
    }
    for (let i = a + 1; i < end; i++) {
      const u0 = lx[i - 1], v0 = ly[i - 1];
      const u1 = lx[i], v1 = ly[i];
      const du = u1 - u0, dv = v1 - v0;
      const nlen = Math.sqrt(du * du + dv * dv);
      if (nlen < 1e-6) continue;
      const px0 = clamp((u0 + NORM_HALF) / (2 * NORM_HALF) * INNER + BORDER, 0, 46.9999);
      const py0 = clamp((NORM_HALF - v0) / (2 * NORM_HALF) * INNER + BORDER, 0, 46.9999);
      const px1 = clamp((u1 + NORM_HALF) / (2 * NORM_HALF) * INNER + BORDER, 0, 46.9999);
      const py1 = clamp((NORM_HALF - v1) / (2 * NORM_HALF) * INNER + BORDER, 0, 46.9999);
      const pdx = px1 - px0, pdy = py1 - py0;
      const plen = Math.sqrt(pdx * pdx + pdy * pdy);
      if (plen < 1e-6) continue;
      let ang = Math.atan2(dv, du);
      if (ang < 0) ang += Math.PI;
      const bf = (ang / Math.PI) * 4;
      const bfFloor = Math.floor(bf);
      const b0 = bfFloor & 3;
      const b1 = (b0 + 1) & 3;
      const fb = bf - bfFloor;
      let steps = Math.ceil(plen / 0.4);
      if (steps < 1) steps = 1;
      const w = plen / steps;
      const w0 = w * (1 - fb);
      const w1 = w * fb;
      const p0Off = (1 + b0) * PLANE;
      const p1Off = (1 + b1) * PLANE;
      for (let t = 0; t < steps; t++) {
        const f = (t + 0.5) / steps;
        const px = px0 + pdx * f;
        const py = py0 + pdy * f;
        bilinearSplat(out, 0, px, py, w);
        bilinearSplat(out, p0Off, px, py, w0);
        bilinearSplat(out, p1Off, px, py, w1);
      }
    }
  }

  let maxd = 1e-5;
  for (let i = 0; i < PLANE; i++) {
    const v = Math.sqrt(out[i]);
    out[i] = v;
    if (v > maxd) maxd = v;
  }
  const inv = 1 / maxd;
  for (let i = 0; i < PLANE; i++) out[i] *= inv;
  for (let i = PLANE; i < 5 * PLANE; i++) out[i] = Math.sqrt(out[i]) * inv;

  out.set(COORD_X, 5 * PLANE);
  out.set(COORD_Y, 6 * PLANE);
}

/** Stem: Conv3x3(7 -> 40, s=2, p=1) CHW -> NHWC (24, 24, 40) + Hardswish. */
function runStem(input: Float32Array, w: Float32Array, b: Float32Array, out: Float32Array, outOff: number): void {
  const OH = 24, OW = 24, OC = 40;
  for (let oy = 0; oy < OH; oy++) {
    const iy0 = oy * 2 - 1;
    const kyMin = iy0 < 0 ? 1 : 0;
    const kyMax = iy0 + 2 >= SZ ? 1 : 2;
    for (let ox = 0; ox < OW; ox++) {
      const ix0 = ox * 2 - 1;
      const kxMin = ix0 < 0 ? 1 : 0;
      const kxMax = ix0 + 2 >= SZ ? 1 : 2;
      const dst = outOff + (oy * OW + ox) * OC;
      for (let co = 0; co < OC; co++) {
        let sum = b[co];
        const wCo = co * 63;
        for (let ci = 0; ci < 7; ci++) {
          const iCi = ci * PLANE;
          const wCi = wCo + ci * 9;
          for (let ky = kyMin; ky <= kyMax; ky++) {
            const iRow = iCi + (iy0 + ky) * SZ;
            const wRow = wCi + ky * 3;
            for (let kx = kxMin; kx <= kxMax; kx++) {
              sum += input[iRow + ix0 + kx] * w[wRow + kx];
            }
          }
        }
        out[dst + co] = hardswish(sum);
      }
    }
  }
}

/** Depthwise 3x3 conv (NHWC, p=1) + bias + Hardswish using transposed (9, C) weights. */
function runDw3x3(
  f32: Float32Array, inOff: number, h: number, w: number, layer: DwLayer, stride: number, outOff: number,
): void {
  const c = layer.c;
  const kw = layer.w;
  const kb = layer.b;
  const oh = stride === 2 ? (h + 1) >> 1 : h;
  const ow = stride === 2 ? (w + 1) >> 1 : w;
  for (let oy = 0; oy < oh; oy++) {
    const iy0 = oy * stride - 1;
    const kyMin = iy0 < 0 ? 1 : 0;
    const kyMax = iy0 + 2 >= h ? 1 : 2;
    for (let ox = 0; ox < ow; ox++) {
      const ix0 = ox * stride - 1;
      const kxMin = ix0 < 0 ? 1 : 0;
      const kxMax = ix0 + 2 >= w ? 1 : 2;
      const dst = outOff + (oy * ow + ox) * c;
      for (let ch = 0; ch < c; ch++) f32[dst + ch] = kb[ch];
      for (let ky = kyMin; ky <= kyMax; ky++) {
        const iRow = (iy0 + ky) * w;
        const kRow = ky * 3;
        for (let kx = kxMin; kx <= kxMax; kx++) {
          const src = inOff + (iRow + ix0 + kx) * c;
          const wt = (kRow + kx) * c;
          for (let ch = 0; ch < c; ch++) f32[dst + ch] += f32[src + ch] * kw[wt + ch];
        }
      }
      for (let ch = 0; ch < c; ch++) f32[dst + ch] = hardswish(f32[dst + ch]);
    }
  }
}

/** 4x-unrolled JS fallback for pointwise/linear layers. */
function pwJs(
  f32: Float32Array, inPtr: number, wPtr: number, bPtr: number, outPtr: number, resPtr: number,
  n: number, cin: number, cout: number, act: number,
): void {
  const inF = inPtr >> 2;
  const wF = wPtr >> 2;
  const bF = bPtr >> 2;
  const outF = outPtr >> 2;
  const resF = resPtr >> 2;
  const cin4 = cin & ~3;
  for (let co = 0; co < cout; co++) {
    const wRow = wF + co * cin;
    const bias = f32[bF + co];
    for (let i = 0; i < n; i++) {
      const inRow = inF + i * cin;
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
      let ci = 0;
      for (; ci < cin4; ci += 4) {
        s0 += f32[inRow + ci] * f32[wRow + ci];
        s1 += f32[inRow + ci + 1] * f32[wRow + ci + 1];
        s2 += f32[inRow + ci + 2] * f32[wRow + ci + 2];
        s3 += f32[inRow + ci + 3] * f32[wRow + ci + 3];
      }
      let sum = bias + s0 + s1 + s2 + s3;
      for (; ci < cin; ci++) sum += f32[inRow + ci] * f32[wRow + ci];
      const dst = i * cout + co;
      if (act === 1) sum = hardswish(sum);
      else if (act === 2) sum += f32[resF + dst];
      f32[outF + dst] = sum;
    }
  }
}

function runPw(
  model: RelaxedModel, layer: PwLayer, inPtr: number, outPtr: number, n: number, act: number, resPtr = 0,
): void {
  if (model.wasmPw && (layer.cin & 7) === 0) {
    model.wasmPw(inPtr, layer.wPtr, layer.bPtr, outPtr, resPtr, n, layer.cin, layer.cout, act);
  } else {
    pwJs(model.f32, inPtr, layer.wPtr, layer.bPtr, outPtr, resPtr, n, layer.cin, layer.cout, act);
  }
}

function runInvRes(model: RelaxedModel, h: number, w: number, pfx: string): void {
  const n = h * w;
  runPw(model, model.pw[`${pfx}_pw1`], BUF_A_PTR, BUF_B_PTR, n, 1);
  runDw3x3(model.f32, BUF_B_PTR >> 2, h, w, model.dw[`${pfx}_dw`], 1, BUF_C_PTR >> 2);
  // Residual add safely writes back to BUF_A_PTR while reading BUF_C_PTR and res = BUF_A_PTR.
  runPw(model, model.pw[`${pfx}_pw2`], BUF_C_PTR, BUF_A_PTR, n, 2, BUF_A_PTR);
}

/** Runs rasterization + full RelaxedCNN forward pass for screen-space strokes (y down). */
export function predictRelaxedCnn(model: RelaxedModel, strokes: Pt[][], target: string): CnnPrediction {
  const f32 = model.f32;
  rasterizeForCnn(strokes, model.input);

  // Stem: (7, 48, 48) -> BUF_A (24, 24, 40)
  runStem(model.input, model.stemW, model.stemB, f32, BUF_A_PTR >> 2);

  // Stage 1: (24, 24, 40) -> (12, 12, 80)
  runDw3x3(f32, BUF_A_PTR >> 2, 24, 24, model.dw.s1_down_dw, 2, BUF_B_PTR >> 2);
  runPw(model, model.pw.s1_down_pw, BUF_B_PTR, BUF_A_PTR, 144, 1);
  runInvRes(model, 12, 12, "s1_b0");

  // Stage 2: (12, 12, 80) -> (6, 6, 160)
  runDw3x3(f32, BUF_A_PTR >> 2, 12, 12, model.dw.s2_down_dw, 2, BUF_B_PTR >> 2);
  runPw(model, model.pw.s2_down_pw, BUF_B_PTR, BUF_A_PTR, 36, 1);
  runInvRes(model, 6, 6, "s2_b0");
  runInvRes(model, 6, 6, "s2_b1");

  // Stage 3: (6, 6, 160) -> (3, 3, 384)
  runDw3x3(f32, BUF_A_PTR >> 2, 6, 6, model.dw.s3_down_dw, 2, BUF_B_PTR >> 2);
  runPw(model, model.pw.s3_down_pw, BUF_B_PTR, BUF_A_PTR, 9, 1);
  runInvRes(model, 3, 3, "s3_b0");
  runInvRes(model, 3, 3, "s3_b1");
  runInvRes(model, 3, 3, "s3_b2");

  // Nine-palace head on BUF_A (3, 3, 384) -> BUF_B[0..767]:
  //   Branch A (0..383): valid 3x3 depthwise conv + bias + Hardswish
  //   Branch B (384..767): global spatial mean across all 9 positions
  const np = model.dw.np_dw;
  const aOff = BUF_A_PTR >> 2;
  const bOff = BUF_B_PTR >> 2;
  const C = np.c;
  const npW = np.w;
  const npB = np.b;
  for (let ch = 0; ch < C; ch++) {
    let convSum = npB[ch];
    let meanSum = 0;
    for (let k = 0; k < 9; k++) {
      const v = f32[aOff + k * C + ch];
      convSum += v * npW[k * C + ch];
      meanSum += v;
    }
    f32[bOff + ch] = hardswish(convSum);
    f32[bOff + C + ch] = meanSum * (1 / 9);
  }

  // head_fc (768 -> 448) -> BUF_C, cls (448 -> numClasses) -> BUF_A, comp (448 -> 1) -> BUF_B
  runPw(model, model.pw.head_fc, BUF_B_PTR, BUF_C_PTR, 1, 1);
  runPw(model, model.pw.cls, BUF_C_PTR, BUF_A_PTR, 1, 0);
  runPw(model, model.pw.comp, BUF_C_PTR, BUF_B_PTR, 1, 0);

  const logits = f32.subarray(aOff, aOff + model.numClasses);
  let i0 = 0, i1 = 1, i2 = 2;
  let l0 = -Infinity, l1 = -Infinity, l2 = -Infinity;
  for (let i = 0; i < model.numClasses; i++) {
    const v = logits[i];
    if (v > l0) {
      l2 = l1; i2 = i1;
      l1 = l0; i1 = i0;
      l0 = v; i0 = i;
    } else if (v > l1) {
      l2 = l1; i2 = i1;
      l1 = v; i1 = i;
    } else if (v > l2) {
      l2 = v; i2 = i;
    }
  }

  let sumExp = 0;
  for (let i = 0; i < model.numClasses; i++) sumExp += Math.exp(logits[i] - l0);
  const lse = l0 + Math.log(sumExp);

  const targetIdx = model.charIndex.get(target) ?? -1;
  const targetLogit = targetIdx >= 0 ? logits[targetIdx] : -Infinity;
  const targetRank = targetIdx === i0 ? 1 : targetIdx === i1 ? 2 : targetIdx === i2 ? 3 : 99;
  const targetProb = targetIdx >= 0 ? Math.exp(targetLogit - lse) : 0;
  const bestProb = Math.exp(l0 - lse);
  const compLogit = f32[bOff];
  const pComplete = 1 / (1 + Math.exp(-compLogit));

  return {
    best: model.chars[i0],
    bestLogit: l0,
    second: model.chars[i1],
    secondLogit: l1,
    third: model.chars[i2],
    thirdLogit: l2,
    targetLogit,
    targetRank,
    lse,
    targetProb,
    bestProb,
    compLogit,
    pComplete,
    logits,
  };
}
