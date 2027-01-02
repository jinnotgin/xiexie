/* =========================================================
   Compact quantized int8 CNN for local freehand-mode matching.
   Uses Rust-compiled WebAssembly SIMD kernels (Relaxed SIMD
   with automatic fallback to standard SIMD128 and pure JS).

   Binary format ("XXNN" v1, gzipped in src/data/freehand-cnn.bin.gz):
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

// Scratch slot offsets relative to `scratchBase` (matches SCRATCH_BYTES = 422,080 in wasm/freehand-kernels/src/lib.rs):
const BUF_FLOATS = 23040;
const BUF_BYTES = BUF_FLOATS * 4;              // 92,160 B
const BUF_A_OFF = 0;
const BUF_B_OFF = BUF_BYTES;                   // 92,160 B
const BUF_C_OFF = BUF_BYTES * 2;               // 184,320 B
const INPUT_OFF = BUF_BYTES * 3;               // 276,480 B
const INPUT_BYTES = 7 * PLANE * 4;             // 64,512 B
const QIN_OFF = INPUT_OFF + INPUT_BYTES;       // 340,992 B
const QIN_BYTES = 144 * 160 * 2;               // 46,080 B
const QSCALE_OFF = QIN_OFF + QIN_BYTES;        // 387,072 B
const QSCALE_BYTES = 144 * 4;                  // 576 B
const QMIN_OFF = QSCALE_OFF + QSCALE_BYTES;    // 387,648 B
const QMIN_BYTES = 144 * 4;                    // 576 B
const IO_XY_OFF = QMIN_OFF + QMIN_BYTES;       // 388,224 B (4,096 (x,y) f32 pairs)
const IO_XY_MAX_PTS = 4096;
const IO_OFF_OFF = IO_XY_OFF + IO_XY_MAX_PTS * 8; // 420,992 B (256 i32 offsets)
const IO_MAX_STROKES = 255;
const OUT_F64_OFF = IO_OFF_OFF + 256 * 4;      // 422,016 B (8 f64 return slots)
const SCRATCH_BYTES = OUT_F64_OFF + 64;        // 422,080 B

type WasmStemFn = (inPtr: number, wPtr: number, bPtr: number, outPtr: number) => void;
type WasmDwFn = (inPtr: number, wPtr: number, bPtr: number, outPtr: number, h: number, w: number, c: number, stride: number) => void;
type WasmNpFn = (inPtr: number, wPtr: number, bPtr: number, outPtr: number, c: number) => void;
type WasmPwI16Fn = (
  inPtr: number, qPtr: number, sPtr: number, bPtr: number, outPtr: number, resPtr: number,
  qInPtr: number, qScalePtr: number, n: number, cin: number, cout: number, act: number,
) => void;
type WasmPwRsimdFn = (
  inPtr: number, qPtr: number, sPtr: number, bPtr: number, swPtr: number, outPtr: number, resPtr: number,
  qU7Ptr: number, qScalePtr: number, qMinPtr: number, n: number, cin: number, cinPad: number, cout: number, act: number,
) => void;
type WasmRasterFn = (xyPtr: number, offPtr: number, nStrokes: number, outPtr: number) => void;

interface WasmKernels {
  stem: WasmStemFn;
  dw3x3: WasmDwFn;
  npHead: WasmNpFn;
  pwI16: WasmPwI16Fn | null;
  pwRsimd: WasmPwRsimdFn | null;
  rasterize: WasmRasterFn;
}

export interface WasmGeomEngine {
  hasRef(cp: number): boolean;
  setRef(cp: number, medians: Pt[][]): void;
  setInk(strokes: Pt[][]): boolean;
  fitChar(cp: number): { plain: number; cost: number; aligned: number } | null;
  missesStroke(cp: number, strict: boolean): boolean;
  hasBetterPart(cp: number, thresh: number): boolean;
  looksFinished(cp: number): boolean;
}

interface DwLayer { wPtr: number; bPtr: number; c: number }
interface PwLayer { qPtr: number; sPtr: number; bPtr: number; swPtr: number; cin: number; cinPad: number; cout: number }

export interface EmbeddedFreehandManifest {
  numClasses: number;
  charsStr: string;
  weightBytes: number;
  stemWOff: number;
  stemBOff: number;
  dw: Record<string, { wOff: number; bOff: number; c: number }>;
  pw: Record<string, { qOff: number; sOff: number; bOff: number; swOff: number; cin: number; cinPad: number; cout: number }>;
}

export interface FreehandModel {
  chars: string[];
  charIndex: Map<string, number>;
  numClasses: number;
  stemWPtr: number; // (63, 40) f32 transposed for SIMD
  stemBPtr: number; // (40) f32
  dw: Record<string, DwLayer>;
  pw: Record<string, PwLayer>;
  memory: WebAssembly.Memory | null;
  scratchBase: number;
  f32: Float32Array;
  i8: Int8Array;
  i32: Int32Array;
  f64: Float64Array;
  wasmPw: WasmPwI16Fn | WasmPwRsimdFn | null; // kept for telemetry/compat checks
  wasmKind: "rsimd" | "simd128" | "js";
  wasm: WasmKernels | null;
  wasmGeom: WasmGeomEngine | null;
  input: Float32Array; // reusable (7, 48, 48) CHW raster view inside backing buffer
  batch2Stash: Float32Array; // reusable 36*80 f32 stash for Batch-2 s2_down_dw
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
  logits: Float32Array; // view into scratch buffer, valid until next predictFreehandCnn call
  embed: Float32Array;  // 448-dim penultimate representation (copied out of scratch)
}

const EMBED_DIM = 448;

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

// The smallest module that uses a Relaxed SIMD instruction: it only validates where the browser has them.
const RSIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11]);

/** Which build of wasm/freehand-kernels this engine can run fastest: src/data/freehand-<kind>.wasm. */
export const wasmBuild = (): "rsimd" | "simd128" =>
  typeof WebAssembly !== "undefined" && WebAssembly.validate(RSIMD_PROBE) ? "rsimd" : "simd128";

/** Refreshes typed array views if Rust's WASM allocator grew linear memory. */
function syncViews(m: FreehandModel): void {
  if (!m.memory || m.f32.buffer === m.memory.buffer) return;
  const buf = m.memory.buffer;
  m.f32 = new Float32Array(buf);
  m.i8 = new Int8Array(buf);
  m.i32 = new Int32Array(buf);
  m.f64 = new Float64Array(buf);
  const inOff = (m.scratchBase + INPUT_OFF) >> 2;
  m.input = m.f32.subarray(inOff, inOff + 7 * PLANE);
}

/** Packs screen/median strokes into the WASM IO_XY / IO_OFF scratch area. Returns stroke count, or -1 if too big. */
function packStrokesToScratch(m: FreehandModel, strokes: Pt[][]): number {
  syncViews(m);
  const xyF = (m.scratchBase + IO_XY_OFF) >> 2;
  const offI = (m.scratchBase + IO_OFF_OFF) >> 2;
  const f32 = m.f32;
  const i32 = m.i32;
  let nSt = 0;
  let ptIdx = 0;
  for (let s = 0; s < strokes.length; s++) {
    const st = strokes[s];
    if (!st.length) continue;
    if (nSt >= IO_MAX_STROKES || ptIdx + st.length > IO_XY_MAX_PTS) return -1;
    i32[offI + nSt] = ptIdx;
    for (let i = 0; i < st.length; i++) {
      f32[xyF + ptIdx * 2] = st[i][0];
      f32[xyF + ptIdx * 2 + 1] = st[i][1];
      ptIdx++;
    }
    nSt++;
  }
  i32[offI + nSt] = ptIdx;
  return nSt;
}

function buildGeomEngine(
  ex: WebAssembly.Exports,
  getModel: () => FreehandModel,
): WasmGeomEngine | null {
  if (typeof ex.geom_fit_char !== "function") return null;
  const gHasRef = ex.geom_has_ref as (cp: number) => number;
  const gSetRef = ex.geom_set_ref as (cp: number, xyPtr: number, offPtr: number, nSt: number) => void;
  const gSetInk = ex.geom_set_ink as (xyPtr: number, offPtr: number, nSt: number) => void;
  const gFitChar = ex.geom_fit_char as (cp: number, outPtr: number) => number;
  const gMisses = ex.geom_misses_stroke as (cp: number, strict: number) => number;
  const gHasBetter = ex.geom_has_better_part as (cp: number, thresh: number) => number;
  const gLooksFin = ex.geom_looks_finished as (cp: number) => number;

  return {
    hasRef(cp: number): boolean {
      return gHasRef(cp) !== 0;
    },
    setRef(cp: number, medians: Pt[][]): void {
      const m = getModel();
      const nSt = packStrokesToScratch(m, medians);
      if (nSt < 0) return;
      gSetRef(cp, m.scratchBase + IO_XY_OFF, m.scratchBase + IO_OFF_OFF, nSt);
      syncViews(m);
    },
    setInk(strokes: Pt[][]): boolean {
      const m = getModel();
      const nSt = packStrokesToScratch(m, strokes);
      if (nSt < 0) return false;
      gSetInk(m.scratchBase + IO_XY_OFF, m.scratchBase + IO_OFF_OFF, nSt);
      syncViews(m);
      return true;
    },
    fitChar(cp: number): { plain: number; cost: number; aligned: number } | null {
      const m = getModel();
      const outPtr = m.scratchBase + OUT_F64_OFF;
      const ok = gFitChar(cp, outPtr);
      syncViews(m);
      if (!ok) return null;
      const o = outPtr >> 3;
      return { plain: m.f64[o], cost: m.f64[o + 1], aligned: m.f64[o + 2] };
    },
    missesStroke(cp: number, strict: boolean): boolean {
      const m = getModel();
      const r = gMisses(cp, strict ? 1 : 0);
      syncViews(m);
      return r !== 0;
    },
    hasBetterPart(cp: number, thresh: number): boolean {
      const m = getModel();
      const r = gHasBetter(cp, thresh);
      syncViews(m);
      return r !== 0;
    },
    looksFinished(cp: number): boolean {
      const m = getModel();
      const r = gLooksFin(cp);
      syncViews(m);
      return r !== 0;
    },
  };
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

/** Parses an inflated XXNN v1 binary buffer into a ready-to-run FreehandModel. Without a compiled kernel module it runs in plain JS, several times slower. */
export function parseFreehandModel(bytes: Uint8Array, wasmMod: WebAssembly.Module | null): FreehandModel {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || bytes[0] !== 0x58 || bytes[1] !== 0x58 || bytes[2] !== 0x4e || bytes[3] !== 0x4e) {
    throw new Error("Invalid freehand CNN header (expected XXNN)");
  }
  let off = 4;
  const ver = dv.getUint32(off, true); off += 4;
  if (ver !== 1) throw new Error(`Unsupported freehand CNN version: ${ver}`);
  const numClasses = dv.getUint32(off, true); off += 4;
  const charsLen = dv.getUint32(off, true); off += 4;
  const charsStr = new TextDecoder().decode(bytes.subarray(off, off + charsLen)); off += charsLen;
  const chars = Array.from(charsStr);
  if (chars.length !== numClasses) {
    throw new Error(`Freehand CNN char table length mismatch: ${chars.length} != ${numClasses}`);
  }
  const charIndex = new Map<string, number>();
  for (let i = 0; i < chars.length; i++) charIndex.set(chars[i], i);

  const numLayers = dv.getUint32(off, true); off += 4;
  const decoder = new TextDecoder();
  const raws: RawLayer[] = [];
  let weightBytes = 0;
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
    if (name === "stem" || DW_LAYER_NAMES.has(name)) {
      weightBytes += align16(total * 4) + align16(cout * 4);
    } else if (PW_LAYER_NAMES.has(name)) {
      const cinPad = align16(dims[1]);
      weightBytes += align16(cout * cinPad) + align16(cout * 4) * 3;
    }
  }
  if (off !== bytes.byteLength) {
    throw new Error(`Freehand CNN trailing bytes: ${bytes.byteLength - off}`);
  }

  let memory: WebAssembly.Memory | null = null;
  let buffer: ArrayBuffer;
  let scratchBase = 0;
  let weightsStart = SCRATCH_BYTES;
  let wasm: WasmKernels | null = null;
  let wasmKind: "rsimd" | "simd128" | "js" = "js";
  let ex: WebAssembly.Exports | null = null;

  if (wasmMod) {
    const inst = new WebAssembly.Instance(wasmMod);
    ex = inst.exports;
    memory = ex.memory as WebAssembly.Memory;
    const scratchBaseFn = ex.scratch_base as () => number;
    const allocAlignedFn = ex.alloc_aligned as (n: number) => number;
    scratchBase = scratchBaseFn();
    weightsStart = allocAlignedFn(weightBytes);
    buffer = memory.buffer;
    const pwRsimd = typeof ex.pw_rsimd === "function" ? (ex.pw_rsimd as WasmPwRsimdFn) : null;
    const pwI16 = typeof ex.pw_i16 === "function" ? (ex.pw_i16 as WasmPwI16Fn) : null;
    wasmKind = pwRsimd ? "rsimd" : pwI16 ? "simd128" : "js";
    wasm = {
      stem: ex.stem as WasmStemFn,
      dw3x3: ex.dw3x3 as WasmDwFn,
      npHead: ex.np_head as WasmNpFn,
      pwI16,
      pwRsimd,
      rasterize: ex.rasterize_cnn as WasmRasterFn,
    };
  } else {
    buffer = new ArrayBuffer(SCRATCH_BYTES + weightBytes);
  }

  const f32 = new Float32Array(buffer);
  const i8 = new Int8Array(buffer);
  const u8 = new Uint8Array(buffer);
  const i32 = new Int32Array(buffer);
  const f64 = new Float64Array(buffer);

  let stemWPtr = -1;
  let stemBPtr = -1;
  const dw: Record<string, DwLayer> = {};
  const pw: Record<string, PwLayer> = {};
  let cursor = weightsStart;

  for (const r of raws) {
    const cout = r.dims[0];
    const scale = new Float32Array(cout);
    const bias = new Float32Array(cout);
    for (let c = 0; c < cout; c++) {
      scale[c] = dv.getFloat32(r.scaleOff + c * 4, true);
      bias[c] = dv.getFloat32(r.biasOff + c * 4, true);
    }

    if (r.name === "stem") {
      const q = new Int8Array(bytes.buffer, bytes.byteOffset + r.qOff, r.total);
      stemWPtr = cursor;
      const wf = stemWPtr >> 2;
      for (let co = 0; co < cout; co++) {
        const sc = scale[co];
        const base = co * 63;
        for (let k = 0; k < 63; k++) f32[wf + k * cout + co] = q[base + k] * sc;
      }
      cursor += align16(r.total * 4);
      stemBPtr = cursor;
      f32.set(bias, stemBPtr >> 2);
      cursor += align16(cout * 4);
    } else if (DW_LAYER_NAMES.has(r.name)) {
      const q = new Int8Array(bytes.buffer, bytes.byteOffset + r.qOff, r.total);
      const wPtr = cursor;
      const wf = wPtr >> 2;
      for (let c = 0; c < cout; c++) {
        const sc = scale[c];
        const src = c * 9;
        for (let k = 0; k < 9; k++) f32[wf + k * cout + c] = q[src + k] * sc;
      }
      cursor += align16(r.total * 4);
      const bPtr = cursor;
      f32.set(bias, bPtr >> 2);
      cursor += align16(cout * 4);
      dw[r.name] = { wPtr, bPtr, c: cout };
    } else if (PW_LAYER_NAMES.has(r.name)) {
      const cin = r.dims[1];
      const cinPad = wasmKind === "rsimd" ? align16(cin) : cin;
      const qPtr = cursor;
      const q = new Int8Array(bytes.buffer, bytes.byteOffset + r.qOff, r.total);
      const sumW = new Float32Array(cout);
      if (cinPad === cin) {
        u8.set(bytes.subarray(r.qOff, r.qOff + r.total), qPtr);
        if (wasmKind === "rsimd") {
          for (let co = 0; co < cout; co++) {
            const base = co * cin;
            let sw = 0;
            for (let ci = 0; ci < cin; ci++) sw += q[base + ci];
            sumW[co] = sw;
          }
        }
      } else {
        for (let co = 0; co < cout; co++) {
          const src = co * cin, dst = qPtr + co * cinPad;
          let sw = 0;
          for (let ci = 0; ci < cin; ci++) { const v = q[src + ci]; i8[dst + ci] = v; sw += v; }
          sumW[co] = sw;
        }
      }
      cursor += align16(cout * cinPad);
      const sPtr = cursor;
      f32.set(scale, sPtr >> 2);
      cursor += align16(cout * 4);
      const bPtr = cursor;
      f32.set(bias, bPtr >> 2);
      cursor += align16(cout * 4);
      const swPtr = cursor;
      f32.set(sumW, swPtr >> 2);
      cursor += align16(cout * 4);
      pw[r.name] = { qPtr, sPtr, bPtr, swPtr, cin, cinPad, cout };
    } else {
      throw new Error(`Unexpected freehand CNN layer: ${r.name}`);
    }
  }

  if (stemWPtr < 0 || stemBPtr < 0) throw new Error("Freehand CNN missing stem layer");
  for (const name of DW_LAYER_NAMES) if (!dw[name]) throw new Error(`Freehand CNN missing layer: ${name}`);
  for (const name of PW_LAYER_NAMES) if (!pw[name]) throw new Error(`Freehand CNN missing layer: ${name}`);

  const inOff = (scratchBase + INPUT_OFF) >> 2;
  const input = f32.subarray(inOff, inOff + 7 * PLANE);
  input.set(COORD_X, 5 * PLANE);
  input.set(COORD_Y, 6 * PLANE);

  const model: FreehandModel = {
    chars,
    charIndex,
    numClasses,
    stemWPtr,
    stemBPtr,
    dw,
    pw,
    memory,
    scratchBase,
    f32,
    i8,
    i32,
    f64,
    wasmPw: wasm ? (wasm.pwRsimd ?? wasm.pwI16) : null,
    wasmKind,
    wasm,
    wasmGeom: null,
    input,
    batch2Stash: new Float32Array(36 * 80),
  };
  if (ex) model.wasmGeom = buildGeomEngine(ex, () => model);
  return model;
}

/** Instantiates a pre-packed Rust embedded-weights WASM module (zero fetch/gunzip/parse). */
export function loadEmbeddedFreehandModel(
  wasmMod: WebAssembly.Module,
  manifest: EmbeddedFreehandManifest,
): FreehandModel {
  const inst = new WebAssembly.Instance(wasmMod);
  const ex = inst.exports;
  const memory = ex.memory as WebAssembly.Memory;
  const scratchBase = (ex.scratch_base as () => number)();
  const wBase = (ex.weights_base as () => number)();
  const buffer = memory.buffer;
  const f32 = new Float32Array(buffer);
  const i8 = new Int8Array(buffer);
  const i32 = new Int32Array(buffer);
  const f64 = new Float64Array(buffer);
  const pwRsimd = typeof ex.pw_rsimd === "function" ? (ex.pw_rsimd as WasmPwRsimdFn) : null;
  const pwI16 = typeof ex.pw_i16 === "function" ? (ex.pw_i16 as WasmPwI16Fn) : null;
  const wasm: WasmKernels = {
    stem: ex.stem as WasmStemFn,
    dw3x3: ex.dw3x3 as WasmDwFn,
    npHead: ex.np_head as WasmNpFn,
    pwI16,
    pwRsimd,
    rasterize: ex.rasterize_cnn as WasmRasterFn,
  };

  const dw: Record<string, DwLayer> = {};
  for (const [k, l] of Object.entries(manifest.dw)) {
    dw[k] = { wPtr: wBase + l.wOff, bPtr: wBase + l.bOff, c: l.c };
  }
  const pw: Record<string, PwLayer> = {};
  for (const [k, l] of Object.entries(manifest.pw)) {
    pw[k] = {
      qPtr: wBase + l.qOff,
      sPtr: wBase + l.sOff,
      bPtr: wBase + l.bOff,
      swPtr: wBase + l.swOff,
      cin: l.cin,
      cinPad: l.cinPad,
      cout: l.cout,
    };
  }

  const chars = Array.from(manifest.charsStr);
  const charIndex = new Map<string, number>();
  for (let i = 0; i < chars.length; i++) charIndex.set(chars[i], i);
  const inOff = (scratchBase + INPUT_OFF) >> 2;
  const input = f32.subarray(inOff, inOff + 7 * PLANE);
  input.set(COORD_X, 5 * PLANE);
  input.set(COORD_Y, 6 * PLANE);

  const model: FreehandModel = {
    chars,
    charIndex,
    numClasses: manifest.numClasses,
    stemWPtr: wBase + manifest.stemWOff,
    stemBPtr: wBase + manifest.stemBOff,
    dw,
    pw,
    memory,
    scratchBase,
    f32,
    i8,
    i32,
    f64,
    wasmPw: pwRsimd ?? pwI16,
    wasmKind: pwRsimd ? "rsimd" : pwI16 ? "simd128" : "js",
    wasm,
    wasmGeom: null,
    input,
    batch2Stash: new Float32Array(36 * 80),
  };
  model.wasmGeom = buildGeomEngine(ex, () => model);
  return model;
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
 * C_SOURCE in scripts/train-freehand-cnn.py (flip_y=1, aug_mode=0, cut_mode=0).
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
      ly[p] = -st[i][1];
    }
  }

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

function rasterizeIntoModel(model: FreehandModel, strokes: Pt[][]): void {
  syncViews(model);
  if (model.wasm) {
    const nSt = packStrokesToScratch(model, strokes);
    if (nSt >= 0) {
      model.wasm.rasterize(
        model.scratchBase + IO_XY_OFF,
        model.scratchBase + IO_OFF_OFF,
        nSt,
        model.scratchBase + INPUT_OFF,
      );
      syncViews(model);
      return;
    }
  }
  rasterizeForCnn(strokes, model.input);
}

/** JS fallback for Stem: Conv3x3(7 -> 40, s=2, p=1) CHW -> NHWC (24, 24, 40) + Hardswish. */
function runStemJs(f32: Float32Array, inOff: number, wOff: number, bOff: number, outOff: number): void {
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
      for (let co = 0; co < OC; co++) f32[dst + co] = f32[bOff + co];
      for (let ci = 0; ci < 7; ci++) {
        const iCi = inOff + ci * PLANE;
        for (let ky = kyMin; ky <= kyMax; ky++) {
          const iRow = iCi + (iy0 + ky) * SZ;
          for (let kx = kxMin; kx <= kxMax; kx++) {
            const v = f32[iRow + ix0 + kx];
            if (v === 0) continue;
            const wt = wOff + (ci * 9 + ky * 3 + kx) * OC;
            for (let co = 0; co < OC; co++) f32[dst + co] += v * f32[wt + co];
          }
        }
      }
      for (let co = 0; co < OC; co++) f32[dst + co] = hardswish(f32[dst + co]);
    }
  }
}

/** JS fallback for depthwise 3x3 conv (NHWC, p=1) + bias + Hardswish using (9, C) KHWC weights. */
function runDw3x3Js(
  f32: Float32Array, inOff: number, h: number, w: number, layer: DwLayer, stride: number, outOff: number,
): void {
  const c = layer.c;
  const wOff = layer.wPtr >> 2;
  const bOff = layer.bPtr >> 2;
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
      for (let ch = 0; ch < c; ch++) f32[dst + ch] = f32[bOff + ch];
      for (let ky = kyMin; ky <= kyMax; ky++) {
        const iRow = (iy0 + ky) * w;
        const kRow = ky * 3;
        for (let kx = kxMin; kx <= kxMax; kx++) {
          const src = inOff + (iRow + ix0 + kx) * c;
          const wt = wOff + (kRow + kx) * c;
          for (let ch = 0; ch < c; ch++) f32[dst + ch] += f32[src + ch] * f32[wt + ch];
        }
      }
      for (let ch = 0; ch < c; ch++) f32[dst + ch] = hardswish(f32[dst + ch]);
    }
  }
}

/** 4x-unrolled JS fallback for int8-weight pointwise/linear layers. */
function pwI8Js(
  f32: Float32Array, i8: Int8Array, inPtr: number, qPtr: number, sPtr: number, bPtr: number,
  outPtr: number, resPtr: number, n: number, cin: number, cout: number, act: number,
): void {
  const inF = inPtr >> 2;
  const sF = sPtr >> 2;
  const bF = bPtr >> 2;
  const outF = outPtr >> 2;
  const resF = resPtr >> 2;
  const cin4 = cin & ~3;
  for (let co = 0; co < cout; co++) {
    const qRow = qPtr + co * cin;
    const sc = f32[sF + co];
    const bias = f32[bF + co];
    for (let i = 0; i < n; i++) {
      const inRow = inF + i * cin;
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
      let ci = 0;
      for (; ci < cin4; ci += 4) {
        s0 += f32[inRow + ci] * i8[qRow + ci];
        s1 += f32[inRow + ci + 1] * i8[qRow + ci + 1];
        s2 += f32[inRow + ci + 2] * i8[qRow + ci + 2];
        s3 += f32[inRow + ci + 3] * i8[qRow + ci + 3];
      }
      let dot = s0 + s1 + s2 + s3;
      for (; ci < cin; ci++) dot += f32[inRow + ci] * i8[qRow + ci];
      let sum = bias + dot * sc;
      const dst = i * cout + co;
      if (act === 1) sum = hardswish(sum);
      else if (act === 2) sum += f32[resF + dst];
      f32[outF + dst] = sum;
    }
  }
}

function runDw(model: FreehandModel, inPtr: number, h: number, w: number, layer: DwLayer, stride: number, outPtr: number): void {
  if (model.wasm) {
    model.wasm.dw3x3(inPtr, layer.wPtr, layer.bPtr, outPtr, h, w, layer.c, stride);
  } else {
    runDw3x3Js(model.f32, inPtr >> 2, h, w, layer, stride, outPtr >> 2);
  }
}

function runPw(
  model: FreehandModel, layer: PwLayer, inPtr: number, outPtr: number, n: number, act: number, resPtr = 0,
): void {
  const sb = model.scratchBase;
  if (model.wasm?.pwRsimd && (layer.cin & 7) === 0) {
    model.wasm.pwRsimd(
      inPtr, layer.qPtr, layer.sPtr, layer.bPtr, layer.swPtr, outPtr, resPtr,
      sb + QIN_OFF, sb + QSCALE_OFF, sb + QMIN_OFF, n, layer.cin, layer.cinPad, layer.cout, act,
    );
  } else if (model.wasm?.pwI16 && (layer.cin & 7) === 0) {
    model.wasm.pwI16(
      inPtr, layer.qPtr, layer.sPtr, layer.bPtr, outPtr, resPtr,
      sb + QIN_OFF, sb + QSCALE_OFF, n, layer.cin, layer.cout, act,
    );
  } else {
    pwI8Js(model.f32, model.i8, inPtr, layer.qPtr, layer.sPtr, layer.bPtr, outPtr, resPtr, n, layer.cin, layer.cout, act);
  }
}

function runInvRes(model: FreehandModel, h: number, w: number, pfx: string): void {
  const sb = model.scratchBase;
  const n = h * w;
  runPw(model, model.pw[`${pfx}_pw1`], sb + BUF_A_OFF, sb + BUF_B_OFF, n, 1);
  runDw(model, sb + BUF_B_OFF, h, w, model.dw[`${pfx}_dw`], 1, sb + BUF_C_OFF);
  runPw(model, model.pw[`${pfx}_pw2`], sb + BUF_C_OFF, sb + BUF_A_OFF, n, 2, sb + BUF_A_OFF);
}

function runBackboneToEmbed(model: FreehandModel, strokes: Pt[][]): void {
  const sb = model.scratchBase;
  const bufA = sb + BUF_A_OFF;
  const bufB = sb + BUF_B_OFF;
  const bufC = sb + BUF_C_OFF;
  const inPtr = sb + INPUT_OFF;

  rasterizeIntoModel(model, strokes);

  if (model.wasm) {
    model.wasm.stem(inPtr, model.stemWPtr, model.stemBPtr, bufA);
  } else {
    runStemJs(model.f32, inPtr >> 2, model.stemWPtr >> 2, model.stemBPtr >> 2, bufA >> 2);
  }

  // Stage 1: (24, 24, 40) -> (12, 12, 80)
  runDw(model, bufA, 24, 24, model.dw.s1_down_dw, 2, bufB);
  runPw(model, model.pw.s1_down_pw, bufB, bufA, 144, 1);
  runInvRes(model, 12, 12, "s1_b0");

  // Stage 2: (12, 12, 80) -> (6, 6, 160)
  runDw(model, bufA, 12, 12, model.dw.s2_down_dw, 2, bufB);
  runPw(model, model.pw.s2_down_pw, bufB, bufA, 36, 1);
  runInvRes(model, 6, 6, "s2_b0");
  runInvRes(model, 6, 6, "s2_b1");

  // Stage 3: (6, 6, 160) -> (3, 3, 384)
  runDw(model, bufA, 6, 6, model.dw.s3_down_dw, 2, bufB);
  runPw(model, model.pw.s3_down_pw, bufB, bufA, 9, 1);
  runInvRes(model, 3, 3, "s3_b0");
  runInvRes(model, 3, 3, "s3_b1");
  runInvRes(model, 3, 3, "s3_b2");

  // Nine-palace head on BUF_A (3, 3, 384) -> BUF_B[0..767]
  const np = model.dw.np_dw;
  if (model.wasm) {
    model.wasm.npHead(bufA, np.wPtr, np.bPtr, bufB, np.c);
  } else {
    const f32 = model.f32;
    const aOff = bufA >> 2;
    const bOff = bufB >> 2;
    const wOff = np.wPtr >> 2;
    const nbOff = np.bPtr >> 2;
    const C = np.c;
    for (let ch = 0; ch < C; ch++) {
      let convSum = f32[nbOff + ch];
      let meanSum = 0;
      for (let k = 0; k < 9; k++) {
        const v = f32[aOff + k * C + ch];
        convSum += v * f32[wOff + k * C + ch];
        meanSum += v;
      }
      f32[bOff + ch] = hardswish(convSum);
      f32[bOff + C + ch] = meanSum * (1 / 9);
    }
  }

  // head_fc (768 -> 448) -> BUF_C
  runPw(model, model.pw.head_fc, bufB, bufC, 1, 1);
}

/** Runs the backbone only (skipping the 3,502-class head) and returns the 448-dim embedding for screen-space strokes (y down). */
export function embedFreehandCnn(model: FreehandModel, strokes: Pt[][]): Float32Array {
  runBackboneToEmbed(model, strokes);
  syncViews(model);
  const cOff = (model.scratchBase + BUF_C_OFF) >> 2;
  return new Float32Array(model.f32.subarray(cOff, cOff + EMBED_DIM));
}

/** Computes L2 distance and cosine similarity between two 448-dim embeddings. */
export function embedSimilarity(a: Float32Array, b: Float32Array): { l2: number; cos: number } {
  let diffSq = 0, dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i], bi = b[i], d = ai - bi;
    diffSq += d * d;
    dot += ai * bi;
    na += ai * ai;
    nb += bi * bi;
  }
  const denom = Math.sqrt(na * nb);
  return { l2: Math.sqrt(diffSq), cos: denom > 1e-8 ? dot / denom : 0 };
}

/** Runs rasterization + full FreehandCNN forward pass for screen-space strokes (y down). */
export function predictFreehandCnn(model: FreehandModel, strokes: Pt[][], target: string): CnnPrediction {
  const sb = model.scratchBase;
  const bufA = sb + BUF_A_OFF;
  const bufB = sb + BUF_B_OFF;
  const bufC = sb + BUF_C_OFF;

  runBackboneToEmbed(model, strokes);
  // cls (448 -> numClasses) -> BUF_A, comp (448 -> 1) -> BUF_B
  runPw(model, model.pw.cls, bufC, bufA, 1, 0);
  runPw(model, model.pw.comp, bufC, bufB, 1, 0);

  syncViews(model);
  const aOff = bufA >> 2;
  const bOff = bufB >> 2;
  const cOff = bufC >> 2;
  const embed = new Float32Array(model.f32.subarray(cOff, cOff + EMBED_DIM));
  return buildPrediction(model, model.f32.subarray(aOff, aOff + model.numClasses), model.f32[bOff], target, embed);
}

function buildPrediction(
  model: FreehandModel, logits: Float32Array, compLogit: number, target: string, embed: Float32Array,
): CnnPrediction {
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
    embed,
  };
}

const S2_DOWN_BYTES = 36 * 80 * 4;
const S2_MID_BYTES = 36 * 320 * 4;
const S2_OUT_BYTES = 36 * 160 * 4;
const S3_DOWN_BYTES = 9 * 160 * 4;
const S3_MID_BYTES = 9 * 768 * 4;
const S3_OUT_BYTES = 9 * 384 * 4;
const NP_OUT_BYTES = 768 * 4;

function runStemAndS1ToS2Down(model: FreehandModel, strokes: Pt[][], dstPtr: number): void {
  const sb = model.scratchBase;
  const bufA = sb + BUF_A_OFF;
  const bufB = sb + BUF_B_OFF;
  const inPtr = sb + INPUT_OFF;
  rasterizeIntoModel(model, strokes);
  if (model.wasm) {
    model.wasm.stem(inPtr, model.stemWPtr, model.stemBPtr, bufA);
  } else {
    runStemJs(model.f32, inPtr >> 2, model.stemWPtr >> 2, model.stemBPtr >> 2, bufA >> 2);
  }
  runDw(model, bufA, 24, 24, model.dw.s1_down_dw, 2, bufB);
  runPw(model, model.pw.s1_down_pw, bufB, bufA, 144, 1);
  runInvRes(model, 12, 12, "s1_b0");
  runDw(model, bufA, 12, 12, model.dw.s2_down_dw, 2, dstPtr);
}

/**
 * Runs two characters (e.g. a 2-character word) together through Stage 2, Stage 3, head_fc, cls, and comp.
 * Bit-identical to calling predictFreehandCnn twice while halving DRAM weight streaming (92.4% of model weights).
 */
export function predictFreehandCnnBatch2(
  model: FreehandModel,
  strokes0: Pt[][], target0: string,
  strokes1: Pt[][], target1: string,
): [CnnPrediction, CnnPrediction] {
  if (!model.wasm?.pwRsimd) {
    const p0 = predictFreehandCnn(model, strokes0, target0);
    const p0Copy: CnnPrediction = { ...p0, logits: new Float32Array(p0.logits) };
    const p1 = predictFreehandCnn(model, strokes1, target1);
    return [p0Copy, p1];
  }
  const sb = model.scratchBase;
  const bufA = sb + BUF_A_OFF;
  const bufB = sb + BUF_B_OFF;
  const bufC = sb + BUF_C_OFF;

  runStemAndS1ToS2Down(model, strokes0, bufB);
  syncViews(model);
  model.batch2Stash.set(model.f32.subarray(bufB >> 2, (bufB + S2_DOWN_BYTES) >> 2));
  runStemAndS1ToS2Down(model, strokes1, bufB + S2_DOWN_BYTES);
  syncViews(model);
  model.f32.set(model.batch2Stash, bufB >> 2);

  // Stage 2 batched (N = 72)
  runPw(model, model.pw.s2_down_pw, bufB, bufA, 72, 1);
  for (const b of ["s2_b0", "s2_b1"] as const) {
    runPw(model, model.pw[`${b}_pw1`], bufA, bufB, 72, 1);
    runDw(model, bufB, 6, 6, model.dw[`${b}_dw`], 1, bufC);
    runDw(model, bufB + S2_MID_BYTES, 6, 6, model.dw[`${b}_dw`], 1, bufC + S2_MID_BYTES);
    runPw(model, model.pw[`${b}_pw2`], bufC, bufA, 72, 2, bufA);
  }

  // Stage 3 batched (N = 18)
  runDw(model, bufA, 6, 6, model.dw.s3_down_dw, 2, bufB);
  runDw(model, bufA + S2_OUT_BYTES, 6, 6, model.dw.s3_down_dw, 2, bufB + S3_DOWN_BYTES);
  runPw(model, model.pw.s3_down_pw, bufB, bufA, 18, 1);
  for (const b of ["s3_b0", "s3_b1", "s3_b2"] as const) {
    runPw(model, model.pw[`${b}_pw1`], bufA, bufB, 18, 1);
    runDw(model, bufB, 3, 3, model.dw[`${b}_dw`], 1, bufC);
    runDw(model, bufB + S3_MID_BYTES, 3, 3, model.dw[`${b}_dw`], 1, bufC + S3_MID_BYTES);
    runPw(model, model.pw[`${b}_pw2`], bufC, bufA, 18, 2, bufA);
  }

  const np = model.dw.np_dw;
  model.wasm.npHead(bufA, np.wPtr, np.bPtr, bufB, np.c);
  model.wasm.npHead(bufA + S3_OUT_BYTES, np.wPtr, np.bPtr, bufB + NP_OUT_BYTES, np.c);

  // Head + Cls + Comp batched (N = 2): 1.57 MB cls weights streamed ONCE!
  runPw(model, model.pw.head_fc, bufB, bufC, 2, 1);
  runPw(model, model.pw.cls, bufC, bufA, 2, 0);
  runPw(model, model.pw.comp, bufC, bufB, 2, 0);

  syncViews(model);
  const aOff = bufA >> 2;
  const bOff = bufB >> 2;
  const cOff = bufC >> 2;
  const nc = model.numClasses;
  const embed0 = new Float32Array(model.f32.subarray(cOff, cOff + EMBED_DIM));
  const embed1 = new Float32Array(model.f32.subarray(cOff + EMBED_DIM, cOff + EMBED_DIM * 2));
  return [
    buildPrediction(model, model.f32.subarray(aOff, aOff + nc), model.f32[bOff], target0, embed0),
    buildPrediction(model, model.f32.subarray(aOff + nc, aOff + nc * 2), model.f32[bOff + 1], target1, embed1),
  ];
}
