// Optional quantized int8 CNN for freehand-mode handwriting recognition, loaded after stroke data.
import modelUrl from "../data/freehand-cnn.bin.gz?url";
import rsimdUrl from "../data/freehand-rsimd.wasm?url";
import simd128Url from "../data/freehand-simd128.wasm?url";
import { fetchHosted } from "./hosted";
import { parseFreehandModel, wasmBuild, type FreehandModel } from "./freehandCnn";

let MODEL: FreehandModel | null = null;
let loading: Promise<FreehandModel | null> | null = null;

/** Fetches and compiles the one kernel build this browser needs, off the main thread. Null on any failure: the model then runs in plain JS. */
async function loadKernels(): Promise<WebAssembly.Module | null> {
  try {
    const res = await fetch(wasmBuild() === "rsimd" ? rsimdUrl : simd128Url);
    return res.ok ? await WebAssembly.compile(await res.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/** Fetches, inflates, and parses the freehand CNN once. Resolves to null on any failure (heuristic fallback). */
export function loadFreehandModel(url: string = modelUrl): Promise<FreehandModel | null> {
  if (MODEL) return Promise.resolve(MODEL);
  if (loading) return loading;
  loading = (async () => {
    try {
      const kernels = loadKernels();
      const res = await fetchHosted(url);
      if (!res.ok) return null;
      const bin = new Uint8Array(await res.arrayBuffer());
      // Some static hosts serve .gz with Content-Encoding: gzip, in which case fetch has already inflated it.
      const gzipped = bin[0] === 0x1f && bin[1] === 0x8b;
      const raw = gzipped
        ? new Uint8Array(await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())
        : bin;
      MODEL = parseFreehandModel(raw, await kernels);
      return MODEL;
    } catch {
      return null;
    } finally {
      if (!MODEL) loading = null;
    }
  })();
  return loading;
}

/** The loaded FreehandModel, or null while still loading or unavailable. */
export const freehandModel = () => MODEL;
