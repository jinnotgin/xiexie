"""Five-fold writer-disjoint legibility experiment. Run from the repository root."""
import argparse
import json
import subprocess
from pathlib import Path

import numpy as np

CACHE = Path.home() / ".cache/xiexie"
BUCKETS = ("neat", "casual", "cursive", "messy")


def load(engine):
    raw = (CACHE / "casia-test.jsonl").read_text()
    ids = [json.loads(line)["sample"] for line in raw.splitlines()]
    labels = json.loads((CACHE / "casia-buckets.json").read_text())["samples"]
    if len(set(ids)) != len(ids) or set(ids) != set(labels):
        raise ValueError("Expected exactly one bucket per unique sample")
    writers = np.array([key.split("@")[0] for key in ids])
    if any(not w or not key.startswith(w+"@") for w, key in zip(writers, ids)):
        raise ValueError("Expected writer@offset sample identifiers")
    result = subprocess.run(["node", "--experimental-strip-types", "scripts/legibility-features.mjs", engine],
                            input=raw, text=True, stdout=subprocess.PIPE, check=True)
    rows = np.array([json.loads(line) for line in result.stdout.splitlines()])
    if len(rows) != len(ids) or not np.isfinite(rows).all():
        raise ValueError("Incomplete or non-finite feature matrix")
    return rows[:, 1:], rows[:, 0].astype(bool), writers, np.array([BUCKETS.index(labels[k]) for k in ids])


def writer_folds(writers):
    # A seeded shuffle independent of the bucket labels. Keep the same folds across engines.
    groups = np.random.default_rng(2027).permutation(np.unique(writers))
    if len(groups) < 5:
        raise ValueError("At least five writers required")
    return np.array([np.isin(writers, g) for g in np.array_split(groups, 5)])


def predict(x, messy, train, test):
    # L2-regularized logistic regression by Newton's method. Estimate the
    # normalization on training writers only. Do not penalize the intercept.
    fit = x[train]
    z = np.clip((x - fit.mean(0)) / np.maximum(fit.std(0), 1e-6), -5, 5)
    z = np.column_stack([np.ones(len(x)), z])
    a, y = z[train], messy[train].astype(float)
    if len(np.unique(y)) != 2:
        raise ValueError("Missing class in training split")
    w = np.zeros(z.shape[1])
    penalty = 10 * np.eye(len(w))
    penalty[0, 0] = 0
    for _ in range(50):
        p = 1 / (1 + np.exp(-np.clip(a @ w, -40, 40)))
        hessian = (a.T * (p * (1-p))) @ a + penalty
        step = np.linalg.solve(hessian, a.T @ (p-y) + penalty @ w)
        w -= step
        if np.max(np.abs(step)) < 1e-8:
            break
    else:
        raise RuntimeError("Logistic regression failed to converge")
    return z[test] @ w


def auc(scores, positive, mask):
    diff = scores[mask & positive, None] - scores[mask & ~positive]
    return ((diff > 0) + 0.5 * (diff == 0)).mean()


def evaluate(x, accepted, writers, bucket, accepted_only=False):
    eligible = accepted if accepted_only else np.ones_like(accepted)
    messy = bucket == BUCKETS.index("messy")
    folds = writer_folds(writers)
    if not np.all(folds.sum(0) == 1):
        raise ValueError("Each row must be evaluated exactly once")
    scores = np.full(len(x), np.nan)
    policies = {"baseline": accepted.copy(), "protect": accepted.copy(), "stretch": accepted.copy()}
    for k, test in enumerate(folds):
        # Select cutoffs from inner out-of-fold scores, never the outer test writers.
        inner = np.full(len(x), np.nan)
        for j, valid in enumerate(folds):
            if k != j:
                inner[valid] = predict(x, messy, eligible & ~(test | valid), valid)
        scores[test] = predict(x, messy, eligible & ~test, test)
        readable = inner[~test & accepted & ~messy]
        bad = inner[~test & accepted & messy]
        # Protect 99% of previously accepted readable ink, or try to keep
        # accepted messy ink below 15% of *all* messy samples, respectively.
        keep = int(np.ceil(.99 * len(readable)))
        budget = int(.15 * np.sum(~test & messy))
        protect = np.sort(readable)[keep-1]
        stretch = np.sort(bad)[budget] if budget < len(bad) else np.inf
        policies["protect"][test] &= scores[test] <= protect
        policies["stretch"][test] &= scores[test] < stretch
        print(f"Fold {k+1}: {len(np.unique(writers[test]))} writers, {test.sum()} samples,"
              f" messy {(messy & test).sum()}, accepted messy / readable",
              {name: (int(sum(ok & test & messy)), int(sum(ok & test & ~messy)))
               for name, ok in policies.items()})
    if not np.isfinite(scores).all():
        raise ValueError("Missing out-of-fold scores")
    print(f"Messy ROC AUC: all {auc(scores, messy, np.ones_like(accepted)):.3f},"
          f" already accepted {auc(scores, messy, accepted):.3f}")
    for name, ok in policies.items():
        print(name, " | ".join(f"{label} {ok[bucket == j].sum()}/{(bucket == j).sum()}"
                              f" ({100*ok[bucket == j].mean():.2f}%)" for j, label in enumerate(BUCKETS)))
    return scores, policies


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", choices=["rsimd", "simd128", "js"], default="rsimd")
    data = load(parser.parse_args().engine)
    for accepted_only in (False, True):
        print("Training on accepted samples only" if accepted_only else "Training on all samples")
        evaluate(*data, accepted_only=accepted_only)
