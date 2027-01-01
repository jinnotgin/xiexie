// Optional quantized int8 CNN for relaxed-mode handwriting recognition, loaded after stroke data.
import modelUrl from "../data/relaxed-cnn.bin.gz?url";
import rsimdUrl from "../data/relaxed-rsimd.wasm?url";
import simd128Url from "../data/relaxed-simd128.wasm?url";
import { fetchHosted } from "./hosted";
import { parseRelaxedModel, wasmBuild, type RelaxedModel } from "./relaxedCnn";

let MODEL: RelaxedModel | null = null;
let loading: Promise<RelaxedModel | null> | null = null;

/** Fetches and compiles the one kernel build this browser needs, off the main thread. Null on any failure: the model then runs in plain JS. */
async function loadKernels(): Promise<WebAssembly.Module | null> {
  try {
    const res = await fetch(wasmBuild() === "rsimd" ? rsimdUrl : simd128Url);
    return res.ok ? await WebAssembly.compile(await res.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/** Fetches, inflates, and parses the relaxed CNN once. Resolves to null on any failure (heuristic fallback). */
export function loadRelaxedModel(url: string = modelUrl): Promise<RelaxedModel | null> {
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
      MODEL = parseRelaxedModel(raw, await kernels);
      return MODEL;
    } catch {
      return null;
    } finally {
      if (!MODEL) loading = null;
    }
  })();
  return loading;
}

/** The loaded RelaxedModel, or null while still loading or unavailable. */
export const relaxedModel = () => MODEL;
