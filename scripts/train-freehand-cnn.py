"""Train and export a compact int8 CNN for local freehand-mode handwriting recognition.

Strictly trains on ~/.cache/xiexie/Pot1.1Train.zip (first 225 writers train, last 15 val)
plus synthetic Make Me a Hanzi samples from src/data/chardata.json.gz covering all 3,502
classes (including the 121 characters absent from Pot1.1Train.zip).
NEVER reads Pot1.1Test.zip, casia-test.jsonl, or casia-holdout.jsonl.
"""
import argparse
import ctypes
import gzip
import hashlib
import json
import math
import os
import random
import struct
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

CACHE = Path.home() / ".cache/xiexie"
TRAIN_ZIP = CACHE / "Pot1.1Train.zip"
STROKES_CACHE = CACHE / "train_strokes_v1.npz"
BEST_CKPT = CACHE / "freehand-cnn-best.pt"
PARITY_OUT = CACHE / "cnn_parity.json"
EXPORT_PATH = Path("src/data/freehand-cnn.bin.gz")
CHARDATA_PATH = Path("src/data/chardata.json.gz")

SIZE = 48
ASPECT_NN = 0.35
MIN_SPREAD = 0.25
NORM_HALF = 0.65
BORDER = 1.5
INNER = SIZE - 2.0 * BORDER  # 45.0

C_SOURCE = r"""
#include <math.h>
#include <stdint.h>
#include <stdlib.h>

#define SZ 48
#define PLANE (SZ * SZ)
#define ASPECT_NN 0.35f
#define MIN_SPREAD 0.25f
#define NORM_HALF 0.65f
#define BORDER 1.5f
#define INNER 45.0f
#define PI_F 3.14159265358979323846f

static inline uint64_t next_u64(uint64_t *s) {
    uint64_t z = (*s += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
}

static inline float rand_f(uint64_t *s) {
    return (float)((next_u64(s) >> 40) * (1.0 / 16777216.0));
}

static inline float rand_sym(uint64_t *s, float amp) {
    return (rand_f(s) * 2.0f - 1.0f) * amp;
}

static inline float clampf(float v, float lo, float hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

static void bilinear_splat(float *plane, float px, float py, float val) {
    int ix = (int)floorf(px);
    int iy = (int)floorf(py);
    if (ix < 0) ix = 0; else if (ix > SZ - 2) ix = SZ - 2;
    if (iy < 0) iy = 0; else if (iy > SZ - 2) iy = SZ - 2;
    float fx = px - (float)ix;
    float fy = py - (float)iy;
    if (fx < 0.0f) fx = 0.0f; else if (fx > 1.0f) fx = 1.0f;
    if (fy < 0.0f) fy = 0.0f; else if (fy > 1.0f) fy = 1.0f;
    float w00 = (1.0f - fx) * (1.0f - fy);
    float w10 = fx * (1.0f - fy);
    float w01 = (1.0f - fx) * fy;
    float w11 = fx * fy;
    int row0 = iy * SZ + ix;
    int row1 = row0 + SZ;
    plane[row0]     += val * w00;
    plane[row0 + 1] += val * w10;
    plane[row1]     += val * w01;
    plane[row1 + 1] += val * w11;
}

static void moment_normalize(float *x, float *y, const int32_t *st_off, int n_st) {
    double total = 0.0, cx = 0.0, cy = 0.0;
    for (int s = 0; s < n_st; s++) {
        int a = st_off[s], b = st_off[s + 1];
        int len_pts = b - a;
        if (len_pts <= 0) continue;
        if (len_pts == 1) {
            total += 1e-3;
            cx += x[a] * 1e-3;
            cy += y[a] * 1e-3;
        }
        for (int i = a + 1; i < b; i++) {
            double dx = (double)x[i] - x[i - 1];
            double dy = (double)y[i] - y[i - 1];
            double len = sqrt(dx * dx + dy * dy);
            total += len;
            cx += 0.5 * ((double)x[i] + x[i - 1]) * len;
            cy += 0.5 * ((double)y[i] + y[i - 1]) * len;
        }
    }
    if (total <= 1e-9) {
        for (int i = 0; i < st_off[n_st]; i++) { x[i] = 0.0f; y[i] = 0.0f; }
        return;
    }
    cx /= total;
    cy /= total;
    double sqx = 0.0, sqy = 0.0;
    for (int s = 0; s < n_st; s++) {
        int a = st_off[s], b = st_off[s + 1];
        for (int i = a + 1; i < b; i++) {
            double dx = (double)x[i] - x[i - 1];
            double dy = (double)y[i] - y[i - 1];
            double len = sqrt(dx * dx + dy * dy);
            double px = x[i - 1] - cx, qx = x[i] - cx;
            double py = y[i - 1] - cy, qy = y[i] - cy;
            sqx += len * (px * px + px * qx + qx * qx) / 3.0;
            sqy += len * (py * py + py * qy + qy * qy) / 3.0;
        }
    }
    double sx = sqrt(sqx / total);
    double sy = sqrt(sqy / total);
    double size = sqrt(0.5 * (sx * sx + sy * sy));
    if (size < 1e-9) size = 1.0;
    double rx = sx < MIN_SPREAD * size ? MIN_SPREAD * size : sx;
    double ry = sy < MIN_SPREAD * size ? MIN_SPREAD * size : sy;
    float kx = (float)(1.0 / (sqrt(12.0) * pow(rx, ASPECT_NN) * pow(size, 1.0 - ASPECT_NN)));
    float ky = (float)(1.0 / (sqrt(12.0) * pow(ry, ASPECT_NN) * pow(size, 1.0 - ASPECT_NN)));
    for (int i = 0; i < st_off[n_st]; i++) {
        x[i] = (float)((x[i] - cx) * kx);
        y[i] = (float)((y[i] - cy) * ky);
    }
}

void rasterize_batch(
    const float *coords,           // flat [total_pts, 2]
    const int32_t *stroke_starts,  // [total_strokes + 1]
    const int32_t *sample_s0,      // [B] starting stroke index
    const int32_t *sample_ns,      // [B] stroke count
    const uint8_t *flip_y,         // [B] 1 for CASIA y-down, 0 for Hanzi y-up
    const uint8_t *aug_mode,       // [B] 0=clean, 1=real_aug, 2=synth_aug
    const uint8_t *cut_mode,       // [B] 0=full, 1=drop_last1, 2=drop_last2, 3=drop_interior
    const uint64_t *seeds,         // [B]
    int32_t B,
    float *out                     // [B, 7, 48, 48]
) {
    for (int b = 0; b < B; b++) {
        float *dst = out + (size_t)b * 7 * PLANE;
        for (int i = 0; i < 5 * PLANE; i++) dst[i] = 0.0f;

        uint64_t rng = seeds[b] ^ 0xd1b54a32d192ed03ULL;
        int s0 = sample_s0[b];
        int ns_orig = sample_ns[b];
        int keep[128];
        int n_keep = 0;
        int drop_idx = -1;
        int cm = cut_mode[b];
        if (ns_orig > 128) ns_orig = 128;
        if (cm == 1 && ns_orig >= 2) {
            ns_orig -= 1;
        } else if (cm == 2 && ns_orig >= 3) {
            ns_orig -= 2;
        } else if (cm == 3 && ns_orig >= 4) {
            drop_idx = 1 + (int)(next_u64(&rng) % (uint64_t)(ns_orig - 2));
        }
        for (int s = 0; s < ns_orig; s++) {
            if (s != drop_idx) keep[n_keep++] = s0 + s;
        }

        // Copy points into local buffers (grow if large).
        int cap = 1024;
        float lx_stack[1024], ly_stack[1024];
        int32_t st_off[129];
        float *lx = lx_stack, *ly = ly_stack;
        int tot = 0;
        for (int k = 0; k < n_keep; k++) {
            int gs = keep[k];
            tot += stroke_starts[gs + 1] - stroke_starts[gs];
        }
        if (tot + 256 > cap) {
            cap = tot + 256;
            lx = (float *)malloc((size_t)cap * sizeof(float));
            ly = (float *)malloc((size_t)cap * sizeof(float));
        }

        int fy = flip_y[b];
        int pos = 0;
        int cur_st = 0;
        int am = aug_mode[b];
        float join_prob = am == 1 ? 0.15f : (am == 2 ? 0.35f : 0.0f);
        int joins_left = (am > 0 && n_keep >= 2) ? (1 + (int)(next_u64(&rng) % 2)) : 0;

        for (int k = 0; k < n_keep; k++) {
            int gs = keep[k];
            int pa = stroke_starts[gs], pb = stroke_starts[gs + 1];
            int do_join = 0;
            if (k > 0 && joins_left > 0 && rand_f(&rng) < join_prob) {
                do_join = 1;
                joins_left--;
            }
            if (!do_join) {
                st_off[cur_st++] = pos;
            } else if (pos > 0 && pb > pa) {
                // Insert a gently bowed ligature midpoint between previous stroke end and new start.
                float x0 = lx[pos - 1], y0 = ly[pos - 1];
                float x1 = coords[pa * 2], y1 = fy ? -coords[pa * 2 + 1] : coords[pa * 2 + 1];
                float dx = x1 - x0, dy = y1 - y0;
                float bow = rand_sym(&rng, 0.12f);
                lx[pos] = 0.5f * (x0 + x1) - dy * bow;
                ly[pos] = 0.5f * (y0 + y1) + dx * bow;
                pos++;
            }
            for (int i = pa; i < pb; i++) {
                lx[pos] = coords[i * 2];
                ly[pos] = fy ? -coords[i * 2 + 1] : coords[i * 2 + 1];
                pos++;
            }
        }
        st_off[cur_st] = pos;
        int n_st = cur_st;

        moment_normalize(lx, ly, st_off, n_st);

        if (am > 0) {
            float sx_a = 0.85f + rand_f(&rng) * 0.33f;
            float sy_a = 0.85f + rand_f(&rng) * 0.33f;
            float ang = rand_sym(&rng, am == 2 ? 0.21f : 0.175f); // ~10 deg real, ~12 deg synth
            float ca = cosf(ang), sa = sinf(ang);
            float shx = rand_sym(&rng, am == 2 ? 0.24f : 0.20f);
            float shy = rand_sym(&rng, 0.10f);
            float tx = rand_sym(&rng, 0.05f);
            float ty = rand_sym(&rng, 0.05f);
            // Smooth 2x2 corner elastic warp offsets.
            float e00x = rand_sym(&rng, 0.04f), e00y = rand_sym(&rng, 0.04f);
            float e10x = rand_sym(&rng, 0.04f), e10y = rand_sym(&rng, 0.04f);
            float e01x = rand_sym(&rng, 0.04f), e01y = rand_sym(&rng, 0.04f);
            float e11x = rand_sym(&rng, 0.04f), e11y = rand_sym(&rng, 0.04f);
            float st_shift = am == 2 ? 0.045f : 0.02f;
            float pt_wobble = am == 2 ? 0.022f : 0.004f;
            float bow_amp = am == 2 ? 0.05f : 0.0f;

            for (int s = 0; s < n_st; s++) {
                float dsx = rand_sym(&rng, st_shift);
                float dsy = rand_sym(&rng, st_shift);
                float s_bow = bow_amp > 0.0f ? rand_sym(&rng, bow_amp) : 0.0f;
                int a = st_off[s], end = st_off[s + 1];
                int slen = end - a;
                float x_first = lx[a], y_first = ly[a], x_last = lx[end - 1], y_last = ly[end - 1];
                float vdx = x_last - x_first, vdy = y_last - y_first;
                for (int i = a; i < end; i++) {
                    float px = lx[i], py = ly[i];
                    if (bow_amp > 0.0f && slen >= 2) {
                        float t = (float)(i - a) / (float)(slen - 1);
                        float bell = 4.0f * t * (1.0f - t);
                        px += -vdy * s_bow * bell;
                        py +=  vdx * s_bow * bell;
                    }
                    // Affine: scale -> shear -> rotate -> shift
                    float u = px * sx_a + py * shx;
                    float v = py * sy_a + px * shy;
                    float ru = u * ca - v * sa + tx + dsx;
                    float rv = u * sa + v * ca + ty + dsy;
                    // Smooth bilinear warp over [-0.5, 0.5]^2
                    float wu = clampf(ru + 0.5f, 0.0f, 1.0f);
                    float wv = clampf(rv + 0.5f, 0.0f, 1.0f);
                    float wx = (1-wu)*(1-wv)*e00x + wu*(1-wv)*e10x + (1-wu)*wv*e01x + wu*wv*e11x;
                    float wy = (1-wu)*(1-wv)*e00y + wu*(1-wv)*e10y + (1-wu)*wv*e01y + wu*wv*e11y;
                    lx[i] = ru + wx + rand_sym(&rng, pt_wobble);
                    ly[i] = rv + wy + rand_sym(&rng, pt_wobble);
                }
            }
            moment_normalize(lx, ly, st_off, n_st);
        }

        // Rasterize into ch 0..4 (density + 4 undirected orientation bins).
        for (int s = 0; s < n_st; s++) {
            int a = st_off[s], end = st_off[s + 1];
            int slen = end - a;
            if (slen <= 0) continue;
            if (slen == 1) {
                float px = clampf((lx[a] + NORM_HALF) / (2.0f * NORM_HALF) * INNER + BORDER, 0.0f, 46.9999f);
                float py = clampf((NORM_HALF - ly[a]) / (2.0f * NORM_HALF) * INNER + BORDER, 0.0f, 46.9999f);
                bilinear_splat(dst, px, py, 1.0f);
                for (int c = 1; c <= 4; c++) bilinear_splat(dst + c * PLANE, px, py, 0.25f);
                continue;
            }
            for (int i = a + 1; i < end; i++) {
                float u0 = lx[i - 1], v0 = ly[i - 1];
                float u1 = lx[i],     v1 = ly[i];
                float du = u1 - u0, dv = v1 - v0;
                float nlen = sqrtf(du * du + dv * dv);
                if (nlen < 1e-6f) continue;
                float px0 = clampf((u0 + NORM_HALF) / (2.0f * NORM_HALF) * INNER + BORDER, 0.0f, 46.9999f);
                float py0 = clampf((NORM_HALF - v0) / (2.0f * NORM_HALF) * INNER + BORDER, 0.0f, 46.9999f);
                float px1 = clampf((u1 + NORM_HALF) / (2.0f * NORM_HALF) * INNER + BORDER, 0.0f, 46.9999f);
                float py1 = clampf((NORM_HALF - v1) / (2.0f * NORM_HALF) * INNER + BORDER, 0.0f, 46.9999f);
                float pdx = px1 - px0, pdy = py1 - py0;
                float plen = sqrtf(pdx * pdx + pdy * pdy);
                if (plen < 1e-6f) continue;
                float ang = atan2f(dv, du);
                if (ang < 0.0f) ang += PI_F;
                float bf = (ang / PI_F) * 4.0f;
                int b0 = ((int)floorf(bf)) & 3;
                int b1 = (b0 + 1) & 3;
                float fb = bf - floorf(bf);
                int steps = (int)ceilf(plen / 0.4f);
                if (steps < 1) steps = 1;
                float w = plen / (float)steps;
                float w0 = w * (1.0f - fb);
                float w1 = w * fb;
                for (int t = 0; t < steps; t++) {
                    float f = ((float)t + 0.5f) / (float)steps;
                    float px = px0 + pdx * f;
                    float py = py0 + pdy * f;
                    bilinear_splat(dst, px, py, w);
                    bilinear_splat(dst + (1 + b0) * PLANE, px, py, w0);
                    bilinear_splat(dst + (1 + b1) * PLANE, px, py, w1);
                }
            }
        }

        // Square-root compress ch 0..4 and normalize by max(ch 0).
        float maxd = 1e-5f;
        for (int i = 0; i < PLANE; i++) {
            float v = sqrtf(dst[i]);
            dst[i] = v;
            if (v > maxd) maxd = v;
        }
        float inv = 1.0f / maxd;
        for (int i = 0; i < PLANE; i++) dst[i] *= inv;
        for (int i = PLANE; i < 5 * PLANE; i++) dst[i] = sqrtf(dst[i]) * inv;

        // Coordinate channels ch 5 (x) and ch 6 (y).
        float *cxp = dst + 5 * PLANE;
        float *cyp = dst + 6 * PLANE;
        for (int y = 0; y < SZ; y++) {
            float yv = ((float)y / (float)(SZ - 1)) * 2.0f - 1.0f;
            int row = y * SZ;
            for (int x = 0; x < SZ; x++) {
                cxp[row + x] = ((float)x / (float)(SZ - 1)) * 2.0f - 1.0f;
                cyp[row + x] = yv;
            }
        }

        if (lx != lx_stack) { free(lx); free(ly); }
    }
}
"""


def build_raster_lib():
    digest = hashlib.sha256(C_SOURCE.encode("utf8")).hexdigest()[:12]
    src_path = CACHE / f"raster_{digest}.c"
    lib_path = CACHE / f"raster_{digest}.dylib"
    if not lib_path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        src_path.write_text(C_SOURCE, encoding="utf8")
        subprocess.run(
            ["/usr/bin/clang", "-O3", "-shared", "-fPIC", str(src_path), "-lm", "-o", str(lib_path)],
            check=True,
        )
    lib = ctypes.CDLL(str(lib_path))
    lib.rasterize_batch.argtypes = [
        ctypes.POINTER(ctypes.c_float),
        ctypes.POINTER(ctypes.c_int32),
        ctypes.POINTER(ctypes.c_int32),
        ctypes.POINTER(ctypes.c_int32),
        ctypes.POINTER(ctypes.c_uint8),
        ctypes.POINTER(ctypes.c_uint8),
        ctypes.POINTER(ctypes.c_uint8),
        ctypes.POINTER(ctypes.c_uint64),
        ctypes.c_int32,
        ctypes.POINTER(ctypes.c_float),
    ]
    lib.rasterize_batch.restype = None
    return lib


def ptr_f32(a):
    return a.ctypes.data_as(ctypes.POINTER(ctypes.c_float))


def ptr_i32(a):
    return a.ctypes.data_as(ctypes.POINTER(ctypes.c_int32))


def ptr_u8(a):
    return a.ctypes.data_as(ctypes.POINTER(ctypes.c_uint8))


def ptr_u64(a):
    return a.ctypes.data_as(ctypes.POINTER(ctypes.c_uint64))


def load_or_parse_pot_train(chars):
    char_to_id = {c: i for i, c in enumerate(chars)}
    if STROKES_CACHE.exists():
        print(f"Loading cached training strokes from {STROKES_CACHE}...")
        d = np.load(STROKES_CACHE)
        return (
            d["coords"].astype(np.float32),
            d["stroke_starts"],
            d["sample_stroke_starts"],
            d["labels"],
            d["splits"],
        )

    print(f"Parsing {TRAIN_ZIP} (first 225 train writers, last 15 val writers)...")
    t0 = time.time()
    coords_chunks = []
    stroke_lens = []
    sample_ns = []
    labels = []
    splits = []
    with zipfile.ZipFile(TRAIN_ZIP) as z:
        names = sorted(n for n in z.namelist() if n.lower().endswith(".pot"))
        assert len(names) == 240, f"Expected 240 train writers, got {len(names)}"
        for wi, name in enumerate(names):
            split = 0 if wi < 225 else 1
            data = z.read(name)
            off = 0
            w_coords = []
            while off < len(data):
                size, tag, count = struct.unpack_from("<HIH", data, off)
                end = off + size
                ch = (tag & 0xFFFF).to_bytes(2, "big").decode("gbk", errors="replace")
                cid = char_to_id.get(ch)
                if cid is not None:
                    payload = data[off + 8:end]
                    arr = np.frombuffer(payload, dtype="<i2").reshape(-1, 2)
                    # Find stroke breaks (-1, 0) and terminator (-1, -1).
                    neg = np.nonzero(arr[:, 0] == -1)[0]
                    cur_strokes = []
                    start = 0
                    valid = True
                    for pos in neg:
                        y_tag = int(arr[pos, 1])
                        if y_tag == 0 and pos > start:
                            cur_strokes.append(arr[start:pos])
                            start = pos + 1
                        elif y_tag == -1 and pos == start and len(cur_strokes) == count and pos == len(arr) - 1:
                            break
                        else:
                            valid = False
                            break
                    if valid and len(cur_strokes) > 0:
                        for st in cur_strokes:
                            w_coords.append(st)
                            stroke_lens.append(len(st))
                        sample_ns.append(len(cur_strokes))
                        labels.append(cid)
                        splits.append(split)
                off = end
            if w_coords:
                coords_chunks.append(np.concatenate(w_coords, axis=0))
            if (wi + 1) % 60 == 0:
                print(f"  parsed {wi + 1}/240 writers ({time.time() - t0:.1f}s)")

    coords_i16 = np.concatenate(coords_chunks, axis=0).astype(np.int16)
    stroke_starts = np.zeros(len(stroke_lens) + 1, dtype=np.int32)
    stroke_starts[1:] = np.cumsum(stroke_lens, dtype=np.int32)
    sample_stroke_starts = np.zeros(len(sample_ns) + 1, dtype=np.int32)
    sample_stroke_starts[1:] = np.cumsum(sample_ns, dtype=np.int32)
    labels_arr = np.array(labels, dtype=np.int16)
    splits_arr = np.array(splits, dtype=np.uint8)
    np.savez(
        STROKES_CACHE,
        coords=coords_i16,
        stroke_starts=stroke_starts,
        sample_stroke_starts=sample_stroke_starts,
        labels=labels_arr,
        splits=splits_arr,
    )
    print(f"Cached {len(labels_arr)} samples ({int(coords_i16.shape[0])} pts) in {time.time() - t0:.1f}s")
    return coords_i16.astype(np.float32), stroke_starts, sample_stroke_starts, labels_arr, splits_arr


def build_synth_arrays(data, chars):
    coords_list = []
    stroke_lens = []
    sample_ns = []
    for c in chars:
        meds = data[c]["medians"]
        for st in meds:
            arr = np.array(st, dtype=np.float32)
            coords_list.append(arr)
            stroke_lens.append(len(arr))
        sample_ns.append(len(meds))
    coords = np.concatenate(coords_list, axis=0).astype(np.float32)
    stroke_starts = np.zeros(len(stroke_lens) + 1, dtype=np.int32)
    stroke_starts[1:] = np.cumsum(stroke_lens, dtype=np.int32)
    sample_stroke_starts = np.zeros(len(sample_ns) + 1, dtype=np.int32)
    sample_stroke_starts[1:] = np.cumsum(sample_ns, dtype=np.int32)
    return coords, stroke_starts, sample_stroke_starts


def merge_datasets(real_tuple, synth_tuple):
    r_c, r_ss, r_sss, r_lbl, r_spl = real_tuple
    s_c, s_ss, s_sss = synth_tuple
    n_real_pts = len(r_c)
    n_real_st = len(r_ss) - 1
    coords = np.ascontiguousarray(np.concatenate([r_c, s_c], axis=0), dtype=np.float32)
    stroke_starts = np.ascontiguousarray(
        np.concatenate([r_ss, s_ss[1:] + n_real_pts], axis=0), dtype=np.int32
    )
    sample_stroke_starts = np.ascontiguousarray(
        np.concatenate([r_sss, s_sss[1:] + n_real_st], axis=0), dtype=np.int32
    )
    return coords, stroke_starts, sample_stroke_starts, r_lbl, r_spl


class DWBlock(nn.Module):
    def __init__(self, cin, cout, stride=1):
        super().__init__()
        self.dw = nn.Conv2d(cin, cin, 3, stride=stride, padding=1, groups=cin, bias=False)
        self.bn1 = nn.BatchNorm2d(cin)
        self.act1 = nn.Hardswish()
        self.pw = nn.Conv2d(cin, cout, 1, bias=False)
        self.bn2 = nn.BatchNorm2d(cout)
        self.act2 = nn.Hardswish()

    def forward(self, x):
        x = self.act1(self.bn1(self.dw(x)))
        return self.act2(self.bn2(self.pw(x)))


class InvRes(nn.Module):
    def __init__(self, c, expand):
        super().__init__()
        self.pw1 = nn.Conv2d(c, expand, 1, bias=False)
        self.bn1 = nn.BatchNorm2d(expand)
        self.act1 = nn.Hardswish()
        self.dw = nn.Conv2d(expand, expand, 3, stride=1, padding=1, groups=expand, bias=False)
        self.bn2 = nn.BatchNorm2d(expand)
        self.act2 = nn.Hardswish()
        self.pw2 = nn.Conv2d(expand, c, 1, bias=False)
        self.bn3 = nn.BatchNorm2d(c)

    def forward(self, x):
        h = self.act1(self.bn1(self.pw1(x)))
        h = self.act2(self.bn2(self.dw(h)))
        h = self.bn3(self.pw2(h))
        return x + h


class FreehandCNN(nn.Module):
    def __init__(self, num_classes=3502):
        super().__init__()
        self.stem_conv = nn.Conv2d(7, 40, 3, stride=2, padding=1, bias=False)
        self.stem_bn = nn.BatchNorm2d(40)
        self.stem_act = nn.Hardswish()

        self.s1_down = DWBlock(40, 80, stride=2)
        self.s1_b0 = InvRes(80, 160)

        self.s2_down = DWBlock(80, 160, stride=2)
        self.s2_b0 = InvRes(160, 320)
        self.s2_b1 = InvRes(160, 320)

        self.s3_down = DWBlock(160, 384, stride=2)
        self.s3_b0 = InvRes(384, 768)
        self.s3_b1 = InvRes(384, 768)
        self.s3_b2 = InvRes(384, 768)

        self.np_dw = nn.Conv2d(384, 384, 3, stride=1, padding=0, groups=384, bias=False)
        self.np_bn = nn.BatchNorm2d(384)
        self.np_act = nn.Hardswish()

        self.head_fc = nn.Linear(768, 448, bias=False)
        self.head_bn = nn.BatchNorm1d(448)
        self.head_act = nn.Hardswish()
        self.drop = nn.Dropout(0.15)

        self.cls = nn.Linear(448, num_classes, bias=True)
        self.comp = nn.Linear(448, 1, bias=True)

    def forward(self, x):
        x = self.stem_act(self.stem_bn(self.stem_conv(x)))
        x = self.s1_b0(self.s1_down(x))
        x = self.s2_b1(self.s2_b0(self.s2_down(x)))
        x = self.s3_b2(self.s3_b1(self.s3_b0(self.s3_down(x))))
        a = self.np_act(self.np_bn(self.np_dw(x))).flatten(1)
        b = x.mean(dim=(2, 3))
        h = self.drop(self.head_act(self.head_bn(self.head_fc(torch.cat([a, b], dim=1)))))
        return self.cls(h), self.comp(h).squeeze(1)


def fold_bn(conv_or_linear, bn):
    w = conv_or_linear.weight.detach().float().cpu().numpy()
    b = (
        conv_or_linear.bias.detach().float().cpu().numpy()
        if conv_or_linear.bias is not None
        else np.zeros(w.shape[0], dtype=np.float32)
    )
    gamma = bn.weight.detach().float().cpu().numpy()
    beta = bn.bias.detach().float().cpu().numpy()
    mean = bn.running_mean.detach().float().cpu().numpy()
    var = bn.running_var.detach().float().cpu().numpy()
    inv = gamma / np.sqrt(var + bn.eps)
    shape = (w.shape[0],) + (1,) * (w.ndim - 1)
    w_folded = w * inv.reshape(shape)
    b_folded = (b - mean) * inv + beta
    return w_folded.astype(np.float32), b_folded.astype(np.float32)


def named_folded_layers(model):
    # Exact canonical forward order for the TS/WASM engine.
    pairs = [
        ("stem", model.stem_conv, model.stem_bn),
        ("s1_down_dw", model.s1_down.dw, model.s1_down.bn1),
        ("s1_down_pw", model.s1_down.pw, model.s1_down.bn2),
        ("s1_b0_pw1", model.s1_b0.pw1, model.s1_b0.bn1),
        ("s1_b0_dw", model.s1_b0.dw, model.s1_b0.bn2),
        ("s1_b0_pw2", model.s1_b0.pw2, model.s1_b0.bn3),
        ("s2_down_dw", model.s2_down.dw, model.s2_down.bn1),
        ("s2_down_pw", model.s2_down.pw, model.s2_down.bn2),
        ("s2_b0_pw1", model.s2_b0.pw1, model.s2_b0.bn1),
        ("s2_b0_dw", model.s2_b0.dw, model.s2_b0.bn2),
        ("s2_b0_pw2", model.s2_b0.pw2, model.s2_b0.bn3),
        ("s2_b1_pw1", model.s2_b1.pw1, model.s2_b1.bn1),
        ("s2_b1_dw", model.s2_b1.dw, model.s2_b1.bn2),
        ("s2_b1_pw2", model.s2_b1.pw2, model.s2_b1.bn3),
        ("s3_down_dw", model.s3_down.dw, model.s3_down.bn1),
        ("s3_down_pw", model.s3_down.pw, model.s3_down.bn2),
        ("s3_b0_pw1", model.s3_b0.pw1, model.s3_b0.bn1),
        ("s3_b0_dw", model.s3_b0.dw, model.s3_b0.bn2),
        ("s3_b0_pw2", model.s3_b0.pw2, model.s3_b0.bn3),
        ("s3_b1_pw1", model.s3_b1.pw1, model.s3_b1.bn1),
        ("s3_b1_dw", model.s3_b1.dw, model.s3_b1.bn2),
        ("s3_b1_pw2", model.s3_b1.pw2, model.s3_b1.bn3),
        ("s3_b2_pw1", model.s3_b2.pw1, model.s3_b2.bn1),
        ("s3_b2_dw", model.s3_b2.dw, model.s3_b2.bn2),
        ("s3_b2_pw2", model.s3_b2.pw2, model.s3_b2.bn3),
        ("np_dw", model.np_dw, model.np_bn),
        ("head_fc", model.head_fc, model.head_bn),
    ]
    out = []
    for name, layer, bn in pairs:
        w, b = fold_bn(layer, bn)
        out.append((name, w, b))
    out.append(("cls", model.cls.weight.detach().float().cpu().numpy(), model.cls.bias.detach().float().cpu().numpy()))
    out.append(("comp", model.comp.weight.detach().float().cpu().numpy(), model.comp.bias.detach().float().cpu().numpy()))
    return out


def export_int8(model, chars, out_path):
    layers = named_folded_layers(model)
    chars_bytes = "".join(chars).encode("utf8")
    buf = bytearray()
    buf += b"XXNN"
    buf += struct.pack("<III", 1, len(chars), len(chars_bytes))
    buf += chars_bytes
    buf += struct.pack("<I", len(layers))
    for name, w, b in layers:
        nb = name.encode("utf8")
        buf += struct.pack("<I", len(nb)) + nb
        buf += struct.pack("<I", w.ndim)
        buf += struct.pack("<" + "I" * w.ndim, *w.shape)
        flat = w.reshape(w.shape[0], -1)
        scale = np.maximum(np.max(np.abs(flat), axis=1), 1e-12) / 127.0
        q = np.clip(np.rint(flat / scale[:, None]), -127, 127).astype(np.int8)
        buf += scale.astype("<f4").tobytes()
        buf += b.astype("<f4").tobytes()
        buf += q.tobytes()
    raw = bytes(buf)
    gz = gzip.compress(raw, compresslevel=9, mtime=0)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(gz)
    return len(raw), len(gz)


def load_dequantized_layers(gz_path):
    raw = gzip.decompress(gz_path.read_bytes())
    assert raw[:4] == b"XXNN"
    off = 4
    ver, ncls, clen = struct.unpack_from("<III", raw, off)
    off += 12
    assert ver == 1
    chars = list(raw[off:off + clen].decode("utf8"))
    off += clen
    (n_layers,) = struct.unpack_from("<I", raw, off)
    off += 4
    layers = {}
    for _ in range(n_layers):
        (nlen,) = struct.unpack_from("<I", raw, off)
        off += 4
        name = raw[off:off + nlen].decode("utf8")
        off += nlen
        (ndims,) = struct.unpack_from("<I", raw, off)
        off += 4
        dims = struct.unpack_from("<" + "I" * ndims, raw, off)
        off += 4 * ndims
        cout = dims[0]
        total = math.prod(dims)
        scale = np.frombuffer(raw, dtype="<f4", count=cout, offset=off).copy()
        off += 4 * cout
        bias = np.frombuffer(raw, dtype="<f4", count=cout, offset=off).copy()
        off += 4 * cout
        q = np.frombuffer(raw, dtype=np.int8, count=total, offset=off).copy().reshape(dims)
        off += total
        w = (q.astype(np.float32) * scale.reshape((cout,) + (1,) * (ndims - 1)))
        layers[name] = (w, bias)
    assert off == len(raw), f"Trailing bytes: {len(raw) - off}"
    return chars, layers


class ExportedFreehandCNN(nn.Module):
    def __init__(self, layers):
        super().__init__()
        self.layers = layers

    def _conv(self, x, name, stride=1, padding=1, groups=1):
        w, b = self.layers[name]
        wt = torch.from_numpy(w).to(x.device)
        bt = torch.from_numpy(b).to(x.device)
        return F.conv2d(x, wt, bt, stride=stride, padding=padding, groups=groups)

    def _lin(self, x, name):
        w, b = self.layers[name]
        wt = torch.from_numpy(w).to(x.device)
        bt = torch.from_numpy(b).to(x.device)
        return F.linear(x, wt, bt)

    def _dw_block(self, x, pfx):
        x = F.hardswish(self._conv(x, f"{pfx}_dw", stride=2, padding=1, groups=x.shape[1]))
        return F.hardswish(self._conv(x, f"{pfx}_pw", stride=1, padding=0))

    def _inv(self, x, pfx):
        exp_c = self.layers[f"{pfx}_pw1"][0].shape[0]
        h = F.hardswish(self._conv(x, f"{pfx}_pw1", stride=1, padding=0))
        h = F.hardswish(self._conv(h, f"{pfx}_dw", stride=1, padding=1, groups=exp_c))
        h = self._conv(h, f"{pfx}_pw2", stride=1, padding=0)
        return x + h

    def forward(self, x):
        x = F.hardswish(self._conv(x, "stem", stride=2, padding=1))
        x = self._inv(self._dw_block(x, "s1_down"), "s1_b0")
        x = self._inv(self._inv(self._dw_block(x, "s2_down"), "s2_b0"), "s2_b1")
        x = self._inv(self._inv(self._inv(self._dw_block(x, "s3_down"), "s3_b0"), "s3_b1"), "s3_b2")
        a = F.hardswish(self._conv(x, "np_dw", stride=1, padding=0, groups=384)).flatten(1)
        b = x.mean(dim=(2, 3))
        h = F.hardswish(self._lin(torch.cat([a, b], dim=1), "head_fc"))
        return self._lin(h, "cls"), self._lin(h, "comp").squeeze(1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--epochs", type=int, default=18)
    ap.add_argument("--batch", type=int, default=256)
    ap.add_argument("--cut-batch", type=int, default=96)
    ap.add_argument("--lr", type=float, default=3e-3)
    ap.add_argument("--resume", type=Path, default=None, help="Resume weights from checkpoint path")
    ap.add_argument("--limit-writers", type=int, default=0, help="Debug smoke test subset")
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)

    device = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
    print(f"Device: {device}")

    lib = build_raster_lib()
    with gzip.open(CHARDATA_PATH) as f:
        chardata = json.load(f)
    chars = sorted(chardata.keys())
    num_classes = len(chars)
    print(f"Characters: {num_classes}")

    real_tuple = load_or_parse_pot_train(chars)
    synth_tuple = build_synth_arrays(chardata, chars)
    n_real = len(real_tuple[3])
    coords, stroke_starts, sample_stroke_starts, real_labels, real_splits = merge_datasets(real_tuple, synth_tuple)
    sample_ns_all = np.diff(sample_stroke_starts).astype(np.int32)

    train_idx = np.nonzero(real_splits == 0)[0]
    val_idx = np.nonzero(real_splits == 1)[0]
    if args.limit_writers > 0:
        # Take deterministic slices for fast smoke tests.
        train_idx = train_idx[:min(len(train_idx), args.limit_writers * 3000)]
        val_idx = val_idx[:min(len(val_idx), 2000)]

    seen_cls = np.zeros(num_classes, dtype=bool)
    seen_cls[real_labels[real_splits == 0]] = True
    seen_cls[real_labels[real_splits == 1]] = True
    missing_ids = np.nonzero(~seen_cls)[0]
    present_ids = np.nonzero(seen_cls)[0]
    print(f"Real train: {len(train_idx)} | Real val: {len(val_idx)} | Missing classes in Pot1.1Train: {len(missing_ids)}")

    # Pre-build synthetic 121-missing validation set (121 * 5 unseen seeds = 605).
    miss_val_ids = np.repeat(missing_ids, 5).astype(np.int32)
    miss_val_sample_idx = n_real + miss_val_ids
    miss_val_seeds = (np.arange(len(miss_val_ids), dtype=np.uint64) + 900001)
    miss_val_buf = np.empty((len(miss_val_ids), 7, SIZE, SIZE), dtype=np.float32)
    lib.rasterize_batch(
        ptr_f32(coords), ptr_i32(stroke_starts),
        ptr_i32(sample_stroke_starts[miss_val_sample_idx].astype(np.int32)),
        ptr_i32(sample_ns_all[miss_val_sample_idx]),
        ptr_u8(np.zeros(len(miss_val_ids), dtype=np.uint8)),
        ptr_u8(np.full(len(miss_val_ids), 2, dtype=np.uint8)),
        ptr_u8(np.zeros(len(miss_val_ids), dtype=np.uint8)),
        ptr_u64(miss_val_seeds), len(miss_val_ids), ptr_f32(miss_val_buf),
    )

    # Helper to rasterize a batch by global sample indices.
    def rasterize(idxs, flip_y, aug_mode, cut_mode, seeds, out_buf):
        s0 = np.ascontiguousarray(sample_stroke_starts[idxs], dtype=np.int32)
        ns = np.ascontiguousarray(sample_ns_all[idxs], dtype=np.int32)
        lib.rasterize_batch(
            ptr_f32(coords), ptr_i32(stroke_starts),
            ptr_i32(s0), ptr_i32(ns),
            ptr_u8(flip_y), ptr_u8(aug_mode), ptr_u8(cut_mode), ptr_u64(seeds),
            len(idxs), ptr_f32(out_buf),
        )

    # Pre-rasterize a fixed 4,000-sample subset of val for completeness accuracy.
    val_comp_idx = val_idx[::max(1, len(val_idx) // 4000)][:4000]
    val_comp_multi = val_comp_idx[sample_ns_all[val_comp_idx] >= 3]
    val_comp_cut2 = val_comp_multi[sample_ns_all[val_comp_multi] >= 5]

    model = FreehandCNN(num_classes)
    if args.resume is not None:
        print(f"Resuming weights from {args.resume}...")
        model.load_state_dict(torch.load(args.resume, map_location="cpu", weights_only=True))
    model = model.to(device)
    n_params = sum(p.numel() for p in model.parameters())
    print(f"Model parameters: {n_params:,} ({n_params / 1e6:.2f}M)")

    B = args.batch
    CB = args.cut_batch
    out_buf = np.empty((B + CB, 7, SIZE, SIZE), dtype=np.float32)
    val_buf = np.empty((512, 7, SIZE, SIZE), dtype=np.float32)

    # Build per-epoch synthetic sample pools.
    synth_miss_mult = 120 if args.limit_writers == 0 else 20
    synth_pres_mult = 8 if args.limit_writers == 0 else 1

    steps_per_epoch = (
        len(train_idx) + len(missing_ids) * synth_miss_mult + len(present_ids) * synth_pres_mult
    ) // B
    total_steps = max(1, steps_per_epoch * args.epochs)
    warmup_steps = max(1, int(steps_per_epoch * (0.25 if args.resume is not None else 1.0)))

    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    pos_weight = torch.tensor([CB / B], dtype=torch.float32, device=device)
    ce_loss_fn = nn.CrossEntropyLoss(label_smoothing=0.05)
    bce_loss_fn = nn.BCEWithLogitsLoss(pos_weight=pos_weight)

    def lr_at(step):
        if step < warmup_steps:
            if args.resume is not None:
                lo = args.lr / 3.0
                return lo + (args.lr - lo) * (step + 1) / warmup_steps
            return args.lr * (step + 1) / warmup_steps
        t = (step - warmup_steps) / max(1, total_steps - warmup_steps)
        return 3e-5 + 0.5 * (args.lr - 3e-5) * (1.0 + math.cos(math.pi * t))

    @torch.no_grad()
    def evaluate(net, full=False):
        net.eval()
        eval_idx = val_idx if full else val_idx[::2]
        top1_ok = 0
        top3_ok = 0
        tot = 0
        for s in range(0, len(eval_idx), 512):
            sub = eval_idx[s:s + 512]
            m = len(sub)
            rasterize(
                sub,
                np.ones(m, dtype=np.uint8),
                np.zeros(m, dtype=np.uint8),
                np.zeros(m, dtype=np.uint8),
                np.zeros(m, dtype=np.uint64),
                val_buf,
            )
            x = torch.from_numpy(val_buf[:m]).to(device)
            y = torch.from_numpy(real_labels[sub].astype(np.int64)).to(device)
            logits, _ = net(x)
            top3 = logits.topk(3, dim=1).indices
            top1_ok += int((top3[:, 0] == y).sum().item())
            top3_ok += int((top3 == y[:, None]).any(dim=1).sum().item())
            tot += m
        # 121 missing classes synthetic val.
        mx = torch.from_numpy(miss_val_buf).to(device)
        my = torch.from_numpy(miss_val_ids.astype(np.int64)).to(device)
        mlogits, _ = net(mx)
        miss_top1 = float((mlogits.argmax(dim=1) == my).float().mean().item()) * 100.0
        # Completeness accuracy split by complete TPR, -1 stroke rejection, and -2 strokes rejection.
        comp_pos = 0
        comp_pt = 0
        cut1_rej = 0
        cut1_tot = 0
        for s in range(0, len(val_comp_multi), 512):
            sub = val_comp_multi[s:s + 512]
            m = len(sub)
            rasterize(
                sub, np.ones(m, dtype=np.uint8), np.zeros(m, dtype=np.uint8),
                np.zeros(m, dtype=np.uint8), np.zeros(m, dtype=np.uint64), val_buf,
            )
            _, clog = net(torch.from_numpy(val_buf[:m]).to(device))
            comp_pos += int((clog >= 0).sum().item())
            comp_pt += m
            rasterize(
                sub, np.ones(m, dtype=np.uint8), np.zeros(m, dtype=np.uint8),
                np.ones(m, dtype=np.uint8), np.zeros(m, dtype=np.uint64), val_buf,
            )
            _, n1log = net(torch.from_numpy(val_buf[:m]).to(device))
            cut1_rej += int((n1log < 0).sum().item())
            cut1_tot += m
        cut2_rej = 0
        cut2_tot = 0
        for s in range(0, len(val_comp_cut2), 512):
            sub = val_comp_cut2[s:s + 512]
            m = len(sub)
            rasterize(
                sub, np.ones(m, dtype=np.uint8), np.zeros(m, dtype=np.uint8),
                np.full(m, 2, dtype=np.uint8), np.zeros(m, dtype=np.uint64), val_buf,
            )
            _, n2log = net(torch.from_numpy(val_buf[:m]).to(device))
            cut2_rej += int((n2log < 0).sum().item())
            cut2_tot += m
        return (
            100.0 * top1_ok / tot,
            100.0 * top3_ok / tot,
            miss_top1,
            100.0 * comp_pos / max(1, comp_pt),
            100.0 * cut1_rej / max(1, cut1_tot),
            100.0 * cut2_rej / max(1, cut2_tot),
        )

    rng = np.random.default_rng(args.seed)
    global_step = 0
    best_top1 = -1.0
    if args.resume is not None:
        init_t1, init_t3, init_m, init_cp, init_c1, init_c2 = evaluate(model, full=False)
        best_top1 = init_t1
        print(
            f"Resumed baseline (half val): val_t1={init_t1:.2f}% val_t3={init_t3:.2f}% "
            f"miss121={init_m:.2f}% comp_pos={init_cp:.2f}% cut1_rej={init_c1:.2f}% cut2_rej={init_c2:.2f}%",
            flush=True,
        )
    print("Starting training...", flush=True)
    for epoch in range(1, args.epochs + 1):
        t0 = time.time()
        model.train()
        synth_miss = np.repeat(missing_ids, synth_miss_mult)
        synth_pres = np.repeat(present_ids, synth_pres_mult)
        synth_cls = np.concatenate([synth_miss, synth_pres])
        all_idx = np.concatenate([train_idx, n_real + synth_cls])
        all_lbl = np.concatenate([real_labels[train_idx], synth_cls]).astype(np.int64)
        all_real = np.concatenate([
            np.ones(len(train_idx), dtype=np.uint8),
            np.zeros(len(synth_cls), dtype=np.uint8),
        ])
        perm = rng.permutation(len(all_idx))
        all_idx = all_idx[perm]
        all_lbl = all_lbl[perm]
        all_real = all_real[perm]

        loss_sum_t = torch.zeros((), dtype=torch.float32, device=device)
        ce_sum_t = torch.zeros((), dtype=torch.float32, device=device)
        bce_sum_t = torch.zeros((), dtype=torch.float32, device=device)
        n_steps = len(all_idx) // B
        t_rast = 0.0
        t_gpu = 0.0

        for step in range(n_steps):
            lr = lr_at(global_step)
            for pg in optimizer.param_groups:
                pg["lr"] = lr

            lo = step * B
            hi = lo + B
            b_idx = all_idx[lo:hi]
            b_lbl = all_lbl[lo:hi]
            b_real = all_real[lo:hi]

            # Build prefix-cut batch from multi-stroke samples (>= 3 strokes) in current batch.
            multi_pos = np.nonzero(sample_ns_all[b_idx] >= 3)[0]
            if len(multi_pos) >= CB:
                pick = rng.choice(multi_pos, size=CB, replace=False)
            elif len(multi_pos) > 0:
                pick = rng.choice(multi_pos, size=CB, replace=True)
            else:
                pick = np.zeros(CB, dtype=np.int64)
            c_idx = b_idx[pick]
            c_real = b_real[pick]
            r_cut = rng.random(CB)
            c_mode = np.where(
                (r_cut < 0.10) & (sample_ns_all[c_idx] >= 4), 3,
                np.where((r_cut < 0.35) & (sample_ns_all[c_idx] >= 5), 2, 1),
            ).astype(np.uint8)

            cat_idx = np.concatenate([b_idx, c_idx])
            cat_fy = np.concatenate([b_real, c_real])
            cat_aug = np.where(cat_fy == 1, 1, 2).astype(np.uint8)
            cat_cut = np.concatenate([np.zeros(B, dtype=np.uint8), c_mode])
            cat_seeds = rng.integers(1, 2**62, size=B + CB, dtype=np.uint64)

            tr0 = time.time()
            rasterize(cat_idx, cat_fy, cat_aug, cat_cut, cat_seeds, out_buf)
            t_rast += time.time() - tr0

            tg0 = time.time()
            x = torch.from_numpy(out_buf).to(device)
            y_cls = torch.from_numpy(b_lbl).to(device)
            y_comp = torch.zeros(B + CB, dtype=torch.float32, device=device)
            y_comp[:B] = 1.0

            logits, comp_logits = model(x)
            ce = ce_loss_fn(logits[:B], y_cls)
            bce = bce_loss_fn(comp_logits, y_comp)
            loss = ce + 0.25 * bce

            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            optimizer.step()

            loss_sum_t += loss.detach()
            ce_sum_t += ce.detach()
            bce_sum_t += bce.detach()
            t_gpu += time.time() - tg0
            global_step += 1

        if device.type == "mps":
            torch.mps.synchronize()
        loss_avg = float(loss_sum_t.item()) / n_steps
        ce_avg = float(ce_sum_t.item()) / n_steps
        bce_avg = float(bce_sum_t.item()) / n_steps
        t_gpu_true = time.time() - t0 - t_rast

        is_final = epoch == args.epochs
        val_t1, val_t3, miss_t1, comp_pos, cut1_rej, cut2_rej = evaluate(model, full=is_final)
        dt = time.time() - t0
        mark = ""
        if val_t1 > best_top1:
            best_top1 = val_t1
            torch.save(model.state_dict(), BEST_CKPT)
            mark = " *BEST*"
        scope = "full" if is_final else "half"
        print(
            f"ep {epoch:02d}/{args.epochs:02d} ({scope}) | lr={lr_at(max(0, global_step-1)):.5f} | "
            f"loss={loss_avg:.4f} (ce={ce_avg:.4f} bce={bce_avg:.4f}) | "
            f"val_t1={val_t1:.2f}% val_t3={val_t3:.2f}% miss121={miss_t1:.2f}% "
            f"comp_pos={comp_pos:.2f}% cut1_rej={cut1_rej:.2f}% cut2_rej={cut2_rej:.2f}% | "
            f"{dt:.1f}s (rast={t_rast:.1f}s gpu={t_gpu_true:.1f}s){mark}",
            flush=True,
        )

    # Load best checkpoint, run full 50,502-sample eval, fold BN, export int8, and verify quantization fidelity!
    print(f"\nLoading best checkpoint ({best_top1:.2f}% val_top1)...")
    model.load_state_dict(torch.load(BEST_CKPT, map_location="cpu", weights_only=True))
    model.eval().to(device)
    ft1, ft3, fm, fcp, fc1, fc2 = evaluate(model, full=True)
    print(
        f"Best checkpoint FULL val ({len(val_idx)} samples): val_t1={ft1:.2f}% val_t3={ft3:.2f}% "
        f"miss121={fm:.2f}% comp_pos={fcp:.2f}% cut1_rej={fc1:.2f}% cut2_rej={fc2:.2f}%",
        flush=True,
    )
    print("Exporting int8...")
    raw_bytes, gz_bytes = export_int8(model, chars, EXPORT_PATH)
    print(f"Exported {EXPORT_PATH}: raw={raw_bytes / 1e6:.2f} MB | gzip={gz_bytes / 1e6:.2f} MB")

    # Reconstruct strictly from the exported .bin.gz and compare on 10,000 val samples.
    exp_chars, exp_layers = load_dequantized_layers(EXPORT_PATH)
    assert exp_chars == chars
    q_model = ExportedFreehandCNN(exp_layers).to(device).eval()

    chk_idx = val_idx[:min(10000, len(val_idx))]
    fp_ok = 0
    q_ok = 0
    with torch.no_grad():
        for s in range(0, len(chk_idx), 512):
            sub = chk_idx[s:s + 512]
            m = len(sub)
            rasterize(
                sub, np.ones(m, dtype=np.uint8), np.zeros(m, dtype=np.uint8),
                np.zeros(m, dtype=np.uint8), np.zeros(m, dtype=np.uint64), val_buf,
            )
            x = torch.from_numpy(val_buf[:m]).to(device)
            y = torch.from_numpy(real_labels[sub].astype(np.int64)).to(device)
            fp_ok += int((model(x)[0].argmax(dim=1) == y).sum().item())
            q_ok += int((q_model(x)[0].argmax(dim=1) == y).sum().item())
    fp_pct = 100.0 * fp_ok / len(chk_idx)
    q_pct = 100.0 * q_ok / len(chk_idx)
    print(f"Quantization parity ({len(chk_idx)} val samples): fp32={fp_pct:.2f}% | int8={q_pct:.2f}% | diff={fp_pct - q_pct:+.2f}pp")

    # Dump 10-sample parity fixture for Stage B2 TS/WASM verification.
    p_idx = val_idx[:10]
    p_buf = np.empty((10, 7, SIZE, SIZE), dtype=np.float32)
    rasterize(
        p_idx, np.ones(10, dtype=np.uint8), np.zeros(10, dtype=np.uint8),
        np.zeros(10, dtype=np.uint8), np.zeros(10, dtype=np.uint64), p_buf,
    )
    with torch.no_grad():
        ql, qc = q_model(torch.from_numpy(p_buf).to(device))
        ql = ql.cpu().numpy()
        qc = qc.cpu().numpy()
    parity = []
    for i, gi in enumerate(p_idx):
        s0 = int(sample_stroke_starts[gi])
        ns = int(sample_ns_all[gi])
        strokes = [
            coords[int(stroke_starts[s0 + k]):int(stroke_starts[s0 + k + 1])].tolist()
            for k in range(ns)
        ]
        top5_idx = np.argsort(ql[i])[-5:][::-1]
        parity.append({
            "target": chars[int(real_labels[gi])],
            "strokes": strokes,
            "inputSum": float(p_buf[i].sum()),
            "top5": [{"char": chars[int(j)], "logit": float(ql[i, j])} for j in top5_idx],
            "compLogit": float(qc[i]),
            "pComplete": float(1.0 / (1.0 + math.exp(-float(qc[i])))),
        })
    PARITY_OUT.write_text(json.dumps(parity, ensure_ascii=False, indent=2), encoding="utf8")
    print(f"Wrote 10-sample parity fixture to {PARITY_OUT}")


if __name__ == "__main__":
    main()
