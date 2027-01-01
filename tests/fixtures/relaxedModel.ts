// The handwriting model read from disk, for tests and benchmarks. The app's own loader is src/lib/relaxedModel.ts.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { parseRelaxedModel, wasmBuild } from "../../src/lib/relaxedCnn.ts";

export const ENGINES = ["rsimd", "simd128", "js"] as const;
export type Engine = typeof ENGINES[number];

export function readRelaxedModel(engine: Engine = wasmBuild()) {
  if (!ENGINES.includes(engine)) throw new Error(`Unknown engine ${engine}: use ${ENGINES.join(", ")}`);
  const wasm = engine === "js" ? null : new WebAssembly.Module(readFileSync(`src/data/relaxed-${engine}.wasm`));
  return parseRelaxedModel(new Uint8Array(gunzipSync(readFileSync("src/data/relaxed-cnn.bin.gz"))), wasm);
}
