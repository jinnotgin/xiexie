// The handwriting model read from disk, for tests and benchmarks. The app's own loader is src/lib/freehandModel.ts.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { parseFreehandModel, wasmBuild } from "../../src/lib/freehandCnn.ts";

export const ENGINES = ["rsimd", "simd128", "js"] as const;
export type Engine = typeof ENGINES[number];

export function readFreehandModel(engine: Engine = wasmBuild()) {
  if (!ENGINES.includes(engine)) throw new Error(`Unknown engine ${engine}: use ${ENGINES.join(", ")}`);
  const wasm = engine === "js" ? null : new WebAssembly.Module(readFileSync(`src/data/freehand-${engine}.wasm`));
  return parseFreehandModel(new Uint8Array(gunzipSync(readFileSync("src/data/freehand-cnn.bin.gz"))), wasm);
}
