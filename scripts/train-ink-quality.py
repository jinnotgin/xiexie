"""Run from the repo root after train-relaxed-cnn.py has cached Pot1.1Train."""
import argparse
import gzip
import json
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

CACHE = Path.home() / ".cache/xiexie"
FEATURES = CACHE / "quality-features-v2.npy"
SHORT = CACHE / "quality-short.npy"


def extract(short=False):
    with gzip.open("src/data/chardata.json.gz") as f:
        chars = sorted(json.load(f))
    data = np.load(CACHE / "train_strokes_v1.npz")
    coords, starts, samples, labels, splits = (data[k] for k in
        ("coords", "stroke_starts", "sample_stroke_starts", "labels", "splits"))
    rng = np.random.default_rng(2027)
    eligible = np.diff(samples) < 3 if short else np.diff(samples) >= 3
    counts = (14000, 1000) if short else (160000, 12000)
    indices = np.concatenate([rng.choice(np.flatnonzero((splits == s) & eligible), count, replace=False)
                              for s, count in enumerate(counts)])

    def worker(index):
        rand = np.random.default_rng(100 + index)
        with tempfile.TemporaryFile(mode="w+", dir=CACHE) as stream, subprocess.Popen(
            ["node", "--experimental-strip-types", "scripts/quality-features.mjs"],
            stdin=subprocess.PIPE, stdout=stream, text=True
        ) as proc:
            for j in indices[index::4]:
                lo, hi = samples[j:j+2]
                ink = [coords[starts[k]:starts[k+1]].astype(int) for k in range(lo, hi)]
                # 0 original, 1 unfinished, 2 spatially corrupted (proxy for illegibility).
                label = int(rand.choice(3, p=[.45, .40, .15]))
                # Keep short originals so a joined character is not automatically a cut.
                if short and label == 1:
                    label = 0
                if label == 1:
                    ink = ink[:-2 if hi-lo >= 5 and rand.random() < .25 else -1]
                elif label == 2:
                    size = np.ptp(np.concatenate(ink), axis=0).max()
                    for k in rand.choice(len(ink), max(1, len(ink)//2), replace=False):
                        ink[k] += np.rint(rand.normal(0, rand.uniform(.08, .25)*size, 2)).astype(int)
                row = [chars[labels[j]], [s.tolist() for s in ink], label, int(splits[j])]
                print(json.dumps(row), file=proc.stdin)
            proc.stdin.close()
            if proc.wait():
                raise RuntimeError("Feature extraction failed")
            stream.seek(0)
            return np.array([json.loads(line) for line in stream])

    with ThreadPoolExecutor(4) as pool:
        np.save(SHORT if short else FEATURES, np.concatenate(list(pool.map(worker, range(4)))))


def train():
    import torch
    from torch import nn

    torch.manual_seed(2027)
    torch.set_num_threads(2)
    rows = torch.tensor(np.concatenate([np.load(FEATURES), np.load(SHORT)]), dtype=torch.float32)
    train_mask = rows[:, 1] == 0
    x, y = rows[:, 2:], rows[:, 0].long()
    mean, std = x[train_mask].mean(0), x[train_mask].std(0).clamp_min(1e-5)
    x = ((x - mean) / std).clamp(-6, 6)
    model = nn.Sequential(nn.Linear(x.size(1), 64), nn.ReLU(), nn.Linear(64, 32),
                          nn.ReLU(), nn.Linear(32, 3))
    optimizer = torch.optim.AdamW(model.parameters(), lr=.003)
    indices = torch.where(train_mask)[0]
    best = float("inf")
    for epoch in range(35):
        for batch in indices[torch.randperm(len(indices))].split(512):
            loss = nn.functional.cross_entropy(model(x[batch]), y[batch])
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
        with torch.no_grad():
            logits = model(x[~train_mask])
            loss = nn.functional.cross_entropy(logits, y[~train_mask]).item()
            if loss < best:
                best = loss
                predictions = logits.argmax(1)
                confusion = torch.bincount(3*y[~train_mask]+predictions, minlength=9).reshape(3, 3)
                weights = dict(mean=mean.tolist(), std=std.tolist(), layers=[
                    dict(w=l.weight.tolist(), b=l.bias.tolist()) for l in model if isinstance(l, nn.Linear)])
                best_epoch = epoch + 1
    print(f"Validation epoch {best_epoch}, loss {best:.4f}, rows=true, columns=predicted")
    print(confusion)
    # Seven significant digits keep the browser artifact compact at float32 precision.
    def compact(value):
        if isinstance(value, dict):
            return {k: compact(v) for k, v in value.items()}
        if isinstance(value, list):
            return [compact(v) for v in value]
        return float(f"{value:.7g}")

    artifact = json.dumps(compact(weights), separators=(",", ":"), allow_nan=False)
    Path("src/data/ink-quality.json").write_text(artifact + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--reuse-features", action="store_true")
    if not parser.parse_args().reuse_features:
        extract()
        extract(short=True)
    train()
