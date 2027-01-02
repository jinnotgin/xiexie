"""Train the compact binary completeness MLP and per-char print-font offset table strictly on Pot1.1Train.

Run from the repository root after train-freehand-cnn.py has cached train_strokes_v1.npz.
NEVER reads Pot1.1Test.zip, casia-test.jsonl, casia-buckets.json, or casia-holdout.jsonl.
"""
import argparse
import base64
import gzip
import importlib.util
import json
import struct
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

CACHE = Path.home() / ".cache/xiexie"
FEATURES = CACHE / "quality-features-v4.npy"
FONT_OFFSETS_CACHE = CACHE / "font-offsets-v1.json"
WORKERS = 6


def compute_font_offsets(chardata, chars):
    """Estimate per-char print-vs-handwriting embedding offsets strictly from Pot1.1Train (splits==0)."""
    import torch
    import torch.nn.functional as F

    spec = importlib.util.spec_from_file_location("train_cnn", "scripts/train-freehand-cnn.py")
    tc = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tc)

    device = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
    exp_chars, layers = tc.load_dequantized_layers(Path("src/data/freehand-cnn.bin.gz"))
    assert exp_chars == chars
    lib = tc.build_raster_lib()

    class EmbCNN(tc.ExportedFreehandCNN):
        def embed(self, x):
            x = F.hardswish(self._conv(x, "stem", stride=2, padding=1))
            x = self._inv(self._dw_block(x, "s1_down"), "s1_b0")
            x = self._inv(self._inv(self._dw_block(x, "s2_down"), "s2_b0"), "s2_b1")
            x = self._inv(self._inv(self._inv(self._dw_block(x, "s3_down"), "s3_b0"), "s3_b1"), "s3_b2")
            a = F.hardswish(self._conv(x, "np_dw", stride=1, padding=0, groups=384)).flatten(1)
            b = x.mean(dim=(2, 3))
            return F.hardswish(self._lin(torch.cat([a, b], dim=1), "head_fc"))

    net = EmbCNN(layers).to(device).eval()
    synth_c, synth_ss, synth_sss = tc.build_synth_arrays(chardata, chars)
    synth_ns = np.diff(synth_sss).astype(np.int32)
    buf = np.empty((512, 7, 48, 48), dtype=np.float32)

    h_ref = np.empty((len(chars), 448), dtype=np.float32)
    with torch.no_grad():
        for s in range(0, len(chars), 512):
            e = min(len(chars), s + 512)
            m = e - s
            lib.rasterize_batch(
                tc.ptr_f32(synth_c), tc.ptr_i32(synth_ss),
                tc.ptr_i32(synth_sss[s:e].astype(np.int32)), tc.ptr_i32(synth_ns[s:e]),
                tc.ptr_u8(np.zeros(m, dtype=np.uint8)), tc.ptr_u8(np.zeros(m, dtype=np.uint8)),
                tc.ptr_u8(np.zeros(m, dtype=np.uint8)), tc.ptr_u64(np.zeros(m, dtype=np.uint64)),
                m, tc.ptr_f32(buf),
            )
            h_ref[s:e] = net.embed(torch.from_numpy(buf[:m]).to(device)).cpu().numpy()

    d = np.load(CACHE / "train_strokes_v1.npz")
    coords = d["coords"].astype(np.float32)
    st_starts, sam_starts, labels, splits = d["stroke_starts"], d["sample_stroke_starts"], d["labels"], d["splits"]
    ns = np.diff(sam_starts).astype(np.int32)
    ratios = ns / np.maximum(1, synth_ns[labels])

    # Strictly use train writers (splits == 0) with neat stroke retention (>= 0.80, fallback >= 0.60).
    tr_neat = np.flatnonzero((splits == 0) & (ratios >= 0.80))
    rng = np.random.default_rng(2027)
    if len(tr_neat) > 120000:
        tr_neat = rng.choice(tr_neat, 120000, replace=False)

    sum_h = np.zeros((len(chars), 448), dtype=np.float64)
    cnt_h = np.zeros(len(chars), dtype=np.int32)
    with torch.no_grad():
        for s in range(0, len(tr_neat), 512):
            sub = tr_neat[s:s + 512]
            m = len(sub)
            lib.rasterize_batch(
                tc.ptr_f32(coords), tc.ptr_i32(st_starts),
                tc.ptr_i32(sam_starts[sub].astype(np.int32)), tc.ptr_i32(ns[sub]),
                tc.ptr_u8(np.ones(m, dtype=np.uint8)), tc.ptr_u8(np.zeros(m, dtype=np.uint8)),
                tc.ptr_u8(np.zeros(m, dtype=np.uint8)), tc.ptr_u64(np.zeros(m, dtype=np.uint64)),
                m, tc.ptr_f32(buf),
            )
            emb = net.embed(torch.from_numpy(buf[:m]).to(device)).cpu().numpy()
            np.add.at(sum_h, labels[sub], emb)
            np.add.at(cnt_h, labels[sub], 1)

    h_clean = h_ref.copy()
    ok = cnt_h >= 5
    h_clean[ok] = (sum_h[ok] / cnt_h[ok, None]).astype(np.float32)
    shift = np.linalg.norm(h_ref - h_clean, axis=1)
    # Only record genuine print-vs-handwriting outliers (excess above 3.5 -> top ~10% of chars).
    offsets = {}
    for i, ch in enumerate(chars):
        if ok[i] and shift[i] > 3.5:
            val = round(float(shift[i] - 3.0), 2)
            if val >= 0.5:
                offsets[ch] = val
    FONT_OFFSETS_CACHE.write_text(json.dumps(offsets, ensure_ascii=False, separators=(",", ":")))
    print(f"Computed print-font offsets for {len(offsets)}/{len(chars)} outlier chars -> {FONT_OFFSETS_CACHE}")
    return offsets


def split_random_stroke(ink, rand):
    """Split one multi-point stroke at an interior point to mimic unintentional pen lifts."""
    cands = [i for i, s in enumerate(ink) if len(s) >= 4]
    if not cands:
        return ink
    idx = int(rand.choice(cands))
    st = ink[idx]
    cut = int(rand.integers(2, len(st) - 1))
    return ink[:idx] + [st[:cut], st[cut:]] + ink[idx + 1:]


def perturb_order(ink, rand):
    """Reorder or reverse strokes on a complete character so the model ignores stroke order."""
    if len(ink) < 2:
        return ink
    out = [s.copy() for s in ink]
    mode = rand.random()
    if mode < 0.45:
        i = int(rand.integers(0, len(out) - 1))
        out.append(out.pop(i))
    elif mode < 0.80:
        i, j = rand.choice(len(out), 2, replace=False)
        out[i], out[j] = out[j], out[i]
    else:
        out.reverse()
    if rand.random() < 0.25:
        k = int(rand.integers(0, len(out)))
        out[k] = out[k][::-1]
    return out


def synth_sample(medians, rand):
    """Learner-like synthetic strokes from Make Me a Hanzi medians (converted to y-down)."""
    width = 1.0 + rand.uniform(-0.28, 0.28)
    shear = rand.uniform(-0.14, 0.14)
    strokes = []
    for st in medians:
        dx, dy = rand.uniform(-35, 35), rand.uniform(-35, 35)
        arr = np.array(
            [[x * width + (y - 450.0) * shear + dx + rand.uniform(-12, 12),
              -y + dy + rand.uniform(-12, 12)] for x, y in st],
            dtype=np.float32,
        )
        strokes.append(arr)
    r = rand.random()
    if r < 0.25 and len(strokes) >= 2:
        strokes = [np.concatenate(strokes, axis=0)]
    elif r < 0.65 and len(strokes) >= 2:
        joined = []
        i = 0
        while i < len(strokes):
            if i + 1 < len(strokes) and rand.random() < 0.6:
                joined.append(np.concatenate([strokes[i], strokes[i + 1]], axis=0))
                i += 2
            else:
                joined.append(strokes[i])
                i += 1
        strokes = joined
    return strokes


def extract(chardata, chars):
    data = np.load(CACHE / "train_strokes_v1.npz")
    coords, starts, samples, labels, splits = (
        data[k] for k in ("coords", "stroke_starts", "sample_stroke_starts", "labels", "splits")
    )
    rng = np.random.default_rng(2027)
    ns = np.diff(samples)
    multi = ns >= 3
    short = ns < 3

    idx_multi = np.concatenate([
        rng.choice(np.flatnonzero((splits == 0) & multi), 180000, replace=False),
        rng.choice(np.flatnonzero((splits == 1) & multi), 14000, replace=False),
    ])
    idx_short = np.concatenate([
        rng.choice(np.flatnonzero((splits == 0) & short), 16000, replace=False),
        rng.choice(np.flatnonzero((splits == 1) & short), 1200, replace=False),
    ])
    all_real = np.concatenate([idx_multi, idx_short])
    is_short = np.concatenate([np.zeros(len(idx_multi), dtype=bool), np.ones(len(idx_short), dtype=bool)])
    perm = rng.permutation(len(all_real))
    all_real = all_real[perm]
    is_short = is_short[perm]

    synth_chars = rng.choice(len(chars), size=14000, replace=True)
    synth_splits = np.concatenate([np.zeros(12000, dtype=int), np.ones(2000, dtype=int)])

    def worker(w_idx):
        rand = np.random.default_rng(300 + w_idx)
        with tempfile.TemporaryFile(mode="w+", dir=CACHE) as stream, subprocess.Popen(
            ["node", "--experimental-strip-types", "scripts/quality-features.mjs", str(FONT_OFFSETS_CACHE)],
            stdin=subprocess.PIPE, stdout=stream, text=True,
        ) as proc:
            for pos in range(w_idx, len(all_real), WORKERS):
                j = int(all_real[pos])
                lo, hi = int(samples[j]), int(samples[j + 1])
                ink = [coords[starts[k]:starts[k + 1]].astype(float) for k in range(lo, hi)]
                short_flag = bool(is_short[pos])

                if short_flag:
                    label = 0
                else:
                    label = 1 if rand.random() < 0.45 else 0

                if label == 0:
                    if rand.random() < 0.22:
                        ink = perturb_order(ink, rand)
                    if rand.random() < 0.15:
                        ink = split_random_stroke(ink, rand)
                else:
                    u = rand.random()
                    if u < 0.55:
                        ink = ink[:-1]
                    elif u < 0.80:
                        ink = ink[:-2] if len(ink) >= 5 else ink[:-1]
                    elif u < 0.90 and len(ink) >= 4:
                        drop = int(rand.integers(1, len(ink) - 1))
                        ink = ink[:drop] + ink[drop + 1:]
                    else:
                        last = ink[-1]
                        ink = ink[:-1] + [last[:min(2, len(last))]]
                    if rand.random() < 0.15:
                        ink = split_random_stroke(ink, rand)

                row = [chars[int(labels[j])], [np.rint(s).astype(int).tolist() for s in ink], label, int(splits[j])]
                print(json.dumps(row), file=proc.stdin)

            for pos in range(w_idx, len(synth_chars), WORKERS):
                ch = chars[int(synth_chars[pos])]
                meds = chardata[ch]["medians"]
                spl = int(synth_splits[pos])
                if len(meds) >= 3 and rand.random() < 0.35:
                    cut = 2 if (len(meds) >= 5 and rand.random() < 0.30) else 1
                    ink = synth_sample(meds[:-cut], rand)
                    label = 1
                else:
                    ink = synth_sample(meds, rand)
                    if rand.random() < 0.25:
                        ink = perturb_order(ink, rand)
                    label = 0
                row = [ch, [np.rint(s).astype(int).tolist() for s in ink], label, spl]
                print(json.dumps(row), file=proc.stdin)

            proc.stdin.close()
            if proc.wait():
                raise RuntimeError(f"Feature extraction failed in worker {w_idx}")
            stream.seek(0)
            return np.array([json.loads(line) for line in stream], dtype=np.float32)

    with ThreadPoolExecutor(WORKERS) as pool:
        rows = np.concatenate(list(pool.map(worker, range(WORKERS))), axis=0)
    np.save(FEATURES, rows)
    print(f"Extracted {len(rows)} rows ({rows.shape[1] - 2} features) -> {FEATURES}")


def pack_int8_binary(mean, std, layers):
    """Pack normalization + per-row int8-quantized MLP weights into compact binary."""
    buf = bytearray()
    feat_dim = len(mean)
    buf += struct.pack("<HBB", feat_dim, len(layers), 0)
    buf += np.asarray(mean, dtype="<f4").tobytes()
    buf += np.asarray(std, dtype="<f4").tobytes()
    for w, b in layers:
        w = np.asarray(w, dtype=np.float32)
        b = np.asarray(b, dtype=np.float32)
        out_dim, in_dim = w.shape
        scale = np.maximum(np.max(np.abs(w), axis=1), 1e-12) / 127.0
        q = np.clip(np.rint(w / scale[:, None]), -127, 127).astype(np.int8)
        buf += struct.pack("<HH", out_dim, in_dim)
        buf += scale.astype("<f4").tobytes()
        buf += b.astype("<f4").tobytes()
        buf += q.tobytes()
    return bytes(buf)


def eval_quantized(raw_bytes, x_raw, y_true):
    off = 0
    feat_dim, n_layers, _ = struct.unpack_from("<HBB", raw_bytes, off)
    off += 4
    mean = np.frombuffer(raw_bytes, dtype="<f4", count=feat_dim, offset=off).copy()
    off += 4 * feat_dim
    std = np.frombuffer(raw_bytes, dtype="<f4", count=feat_dim, offset=off).copy()
    off += 4 * feat_dim
    h = np.clip((x_raw - mean) / std, -6.0, 6.0)
    for li in range(n_layers):
        out_dim, in_dim = struct.unpack_from("<HH", raw_bytes, off)
        off += 4
        scale = np.frombuffer(raw_bytes, dtype="<f4", count=out_dim, offset=off).copy()
        off += 4 * out_dim
        bias = np.frombuffer(raw_bytes, dtype="<f4", count=out_dim, offset=off).copy()
        off += 4 * out_dim
        q = np.frombuffer(raw_bytes, dtype=np.int8, count=out_dim * in_dim, offset=off).copy().reshape(out_dim, in_dim)
        off += out_dim * in_dim
        w = q.astype(np.float32) * scale[:, None]
        h = h @ w.T + bias
        if li < n_layers - 1:
            h = np.maximum(0.0, h)
    assert off == len(raw_bytes)
    logits = h[:, 0]
    probs = 1.0 / (1.0 + np.exp(-np.clip(logits, -40, 40)))
    acc = ((probs >= 0.5) == (y_true == 1)).mean()
    return float(acc), probs


def train(font_offsets):
    import torch
    from torch import nn

    torch.manual_seed(2027)
    torch.set_num_threads(4)
    rows = np.load(FEATURES)
    train_mask = rows[:, 1] == 0
    x_raw = rows[:, 2:].astype(np.float32)
    y_raw = rows[:, 0].astype(np.float32)

    mean = x_raw[train_mask].mean(0)
    std = np.maximum(x_raw[train_mask].std(0), 1e-5)
    x = torch.tensor(np.clip((x_raw - mean) / std, -6.0, 6.0), dtype=torch.float32)
    y = torch.tensor(y_raw, dtype=torch.float32)

    feat_dim = x.size(1)
    model = nn.Sequential(
        nn.Linear(feat_dim, 48), nn.ReLU(),
        nn.Linear(48, 24), nn.ReLU(),
        nn.Linear(24, 1),
    )
    optimizer = torch.optim.AdamW(model.parameters(), lr=3e-3, weight_decay=1e-4)
    epochs = 40
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs, eta_min=1e-4)
    tr_idx = torch.where(torch.tensor(train_mask))[0]
    val_mask = ~torch.tensor(train_mask)

    best_loss = float("inf")
    best_layers = None
    best_epoch = 0
    for epoch in range(epochs):
        model.train()
        for batch in tr_idx[torch.randperm(len(tr_idx))].split(512):
            logits = model(x[batch]).squeeze(1)
            loss = nn.functional.binary_cross_entropy_with_logits(logits, y[batch])
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
        scheduler.step()
        model.eval()
        with torch.no_grad():
            v_logits = model(x[val_mask]).squeeze(1)
            v_loss = nn.functional.binary_cross_entropy_with_logits(v_logits, y[val_mask]).item()
            if v_loss < best_loss:
                best_loss = v_loss
                best_epoch = epoch + 1
                v_probs = torch.sigmoid(v_logits)
                v_pred = (v_probs >= 0.5).long()
                v_true = y[val_mask].long()
                best_conf = torch.bincount(2 * v_true + v_pred, minlength=4).reshape(2, 2)
                best_layers = [
                    (l.weight.detach().cpu().numpy().copy(), l.bias.detach().cpu().numpy().copy())
                    for l in model if isinstance(l, nn.Linear)
                ]

    fp32_acc = float((best_conf[0, 0] + best_conf[1, 1]) / best_conf.sum())
    raw_bytes = pack_int8_binary(mean, std, best_layers)
    q_acc, q_probs = eval_quantized(raw_bytes, x_raw[~train_mask], y_raw[~train_mask])
    print(f"Best epoch {best_epoch}, val BCE {best_loss:.4f}, fp32 acc {100*fp32_acc:.2f}%, int8 acc {100*q_acc:.2f}%")
    print("Val confusion (rows=true [complete, unf], cols=pred [complete, unf]):")
    print(best_conf.numpy())
    v_y = y_raw[~train_mask]
    for th in (0.45, 0.55, 0.60, 0.65, 0.70, 0.75):
        fpr = (q_probs[v_y == 0] >= th).mean()
        tpr = (q_probs[v_y == 1] >= th).mean()
        print(f"  val @th={th:.2f}: complete_FP={100*fpr:.2f}%, unf_caught={100*tpr:.2f}%")

    payload = json.dumps(
        {"v": 3, "b64": base64.b64encode(raw_bytes).decode("ascii"), "fo": font_offsets},
        ensure_ascii=False, separators=(",", ":"),
    )
    Path("src/data/ink-quality.json").write_text(payload + "\n")
    print(f"Wrote src/data/ink-quality.json: raw_bin={len(raw_bytes)} B, offsets={len(font_offsets)}, json={len(payload)} B")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--reuse-features", action="store_true")
    args = parser.parse_args()
    with gzip.open("src/data/chardata.json.gz") as f:
        chardata = json.load(f)
    chars = sorted(chardata)
    if args.reuse_features and FONT_OFFSETS_CACHE.exists():
        font_offsets = json.loads(FONT_OFFSETS_CACHE.read_text())
    else:
        font_offsets = compute_font_offsets(chardata, chars)
        extract(chardata, chars)
    train(font_offsets)
