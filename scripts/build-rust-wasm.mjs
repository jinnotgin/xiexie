// Compiles the Rust crate in wasm/freehand-kernels into:
//   - src/data/freehand-rsimd.wasm: Relaxed SIMD, for browsers that have it
//   - src/data/freehand-simd128.wasm: standard SIMD, for the rest (such as older Safari)
//   - with --server, server/freehand-model.wasm and .json: Relaxed SIMD with the model's weights inside, for Cloudflare
// Run it after changing the crate: node scripts/build-rust-wasm.mjs.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const align16 = n => (n + 15) & ~15;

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

function packWeights(gzBytes) {
  const raw = gunzipSync(gzBytes);
  const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 4;
  const ver = dv.getUint32(off, true); off += 4;
  if (ver !== 1) throw new Error(`Unsupported version ${ver}`);
  const numClasses = dv.getUint32(off, true); off += 4;
  const charsLen = dv.getUint32(off, true); off += 4;
  const charsStr = new TextDecoder().decode(bytes.subarray(off, off + charsLen)); off += charsLen;
  const numLayers = dv.getUint32(off, true); off += 4;
  const dec = new TextDecoder();
  const raws = [];
  let weightBytes = 0;
  for (let i = 0; i < numLayers; i++) {
    const nlen = dv.getUint32(off, true); off += 4;
    const name = dec.decode(bytes.subarray(off, off + nlen)); off += nlen;
    const ndims = dv.getUint32(off, true); off += 4;
    const dims = [];
    let total = 1;
    for (let d = 0; d < ndims; d++) { const v = dv.getUint32(off, true); off += 4; dims.push(v); total *= v; }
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

  const weightBuf = new Uint8Array(weightBytes);
  const wf32 = new Float32Array(weightBuf.buffer);
  const wi8 = new Int8Array(weightBuf.buffer);
  let cursor = 0;
  // Relative offsets from Rust's weights_base()!
  const manifest = { numClasses, charsStr, weightBytes, stemWOff: 0, stemBOff: 0, dw: {}, pw: {} };

  for (const r of raws) {
    const cout = r.dims[0];
    const scale = new Float32Array(cout);
    const bias = new Float32Array(cout);
    for (let c = 0; c < cout; c++) {
      scale[c] = dv.getFloat32(r.scaleOff + c * 4, true);
      bias[c] = dv.getFloat32(r.biasOff + c * 4, true);
    }
    const q = new Int8Array(bytes.buffer, bytes.byteOffset + r.qOff, r.total);
    if (r.name === "stem") {
      manifest.stemWOff = cursor;
      const wf = cursor >> 2;
      for (let co = 0; co < cout; co++) {
        const sc = scale[co], base = co * 63;
        for (let k = 0; k < 63; k++) wf32[wf + k * cout + co] = q[base + k] * sc;
      }
      cursor += align16(r.total * 4);
      manifest.stemBOff = cursor;
      wf32.set(bias, cursor >> 2);
      cursor += align16(cout * 4);
    } else if (DW_LAYER_NAMES.has(r.name)) {
      const wOff = cursor;
      const wf = cursor >> 2;
      for (let c = 0; c < cout; c++) {
        const sc = scale[c], src = c * 9;
        for (let k = 0; k < 9; k++) wf32[wf + k * cout + c] = q[src + k] * sc;
      }
      cursor += align16(r.total * 4);
      const bOff = cursor;
      wf32.set(bias, cursor >> 2);
      cursor += align16(cout * 4);
      manifest.dw[r.name] = { wOff, bOff, c: cout };
    } else if (PW_LAYER_NAMES.has(r.name)) {
      const cin = r.dims[1], cinPad = align16(cin);
      const qOff = cursor;
      const sumW = new Float32Array(cout);
      for (let co = 0; co < cout; co++) {
        const src = co * cin, dst = cursor + co * cinPad;
        let sw = 0;
        for (let ci = 0; ci < cin; ci++) { const v = q[src + ci]; wi8[dst + ci] = v; sw += v; }
        sumW[co] = sw;
      }
      cursor += align16(cout * cinPad);
      const sOff = cursor;
      wf32.set(scale, cursor >> 2);
      cursor += align16(cout * 4);
      const bOff = cursor;
      wf32.set(bias, cursor >> 2);
      cursor += align16(cout * 4);
      const swOff = cursor;
      wf32.set(sumW, cursor >> 2);
      cursor += align16(cout * 4);
      manifest.pw[r.name] = { qOff, sOff, bOff, swOff, cin, cinPad, cout };
    }
  }
  return { weightBuf, manifest };
}

const cargoBin = join(homedir(), ".cargo", "bin", "cargo");
const envPath = `${join(homedir(), ".cargo", "bin")}:${process.env.PATH ?? ""}`;
const crateDir = new URL("../wasm/freehand-kernels/", import.meta.url).pathname;
const wasmOutPath = join(crateDir, "target", "wasm32-unknown-unknown", "release", "freehand_kernels.wasm");

function cargoBuild(features, rustflags) {
  execFileSync(
    cargoBin,
    [
      "build",
      "--manifest-path", join(crateDir, "Cargo.toml"),
      "--release",
      "--target", "wasm32-unknown-unknown",
      "--no-default-features",
      "--features", features,
    ],
    {
      stdio: "inherit",
      env: { ...process.env, PATH: envPath, RUSTFLAGS: rustflags },
    },
  );
  const bytes = new Uint8Array(readFileSync(wasmOutPath));
  if (!WebAssembly.validate(bytes)) {
    throw new Error(`Invalid WASM built for features=${features}`);
  }
  return bytes;
}

// 1. The two builds the app picks from (src/lib/freehandModel.ts)
for (const [kind, flags] of [["rsimd", "+simd128,+relaxed-simd"], ["simd128", "+simd128"]]) {
  const bytes = cargoBuild(kind, `-C target-feature=${flags}`);
  writeFileSync(new URL(`../src/data/freehand-${kind}.wasm`, import.meta.url), bytes);
  console.log(`src/data/freehand-${kind}.wasm: ${bytes.length} bytes`);
}

// 2. The server's build, with the model's weights inside
if (process.argv.includes("--server")) {
  const { weightBuf, manifest } = packWeights(readFileSync(new URL("../src/data/freehand-cnn.bin.gz", import.meta.url)));
  writeFileSync(join(crateDir, "packed-weights.bin"), weightBuf);
  writeFileSync(new URL("../server/freehand-model.json", import.meta.url), JSON.stringify(manifest));
  const bytes = cargoBuild("rsimd,embedded", "-C target-feature=+simd128,+relaxed-simd");
  writeFileSync(new URL("../server/freehand-model.wasm", import.meta.url), bytes);
  console.log(`server/freehand-model.wasm: ${bytes.length} bytes`);
}
