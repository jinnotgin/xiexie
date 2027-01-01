# Freehand handwriting benchmark

Benchmarks for freehand mode (`relaxed` in code). Requires **Node 22.18+ or 24**, run from the repository root.

---

## Commands

| Command | Scope |
|---|---|
| `npm run bench` | Default project bar: synthetic + phone suite, plus CASIA `neat`, `casual`, and `messy` guardrail if installed locally (falls back to synthetic with a note on `stderr`). |
| `npm run bench:all` | Synthetic + phone suite and all 4 CASIA buckets, including `cursive` (requires local CASIA). |
| `npm run bench:synthetic` | Built-in synthetic + phone suite only (151 checks by default). |
| `npm run bench:casia` | Local CASIA default buckets (`neat`, `casual`, and `messy` diagnostic guardrail; 629 checks). |
| `npm run bench:casia:all` | All 1,020 local CASIA samples across `neat`, `casual`, `cursive`, and `messy`. |
| `npm run bench:unfinished` | Local CASIA `neat` and `casual` with the last 1 or 2 pen strokes removed (953 checks) to measure premature acceptance. |
| `npm run bench:overfit` | Disjoint synthetic stress suite plus sealed CASIA generalization-gap audit (`~/.cache/xiexie/casia-holdout.jsonl`). |

Pass `--heuristic` to `bench-relaxed.mjs` or `bench-overfit.mjs` to skip loading the CNN and measure the geometry-only fallback directly. Pass `--engine rsimd`, `simd128` or `js` to measure one of the ways a browser may run the CNN; the default is the fastest one Node supports. After changing `wasm/relaxed-kernels`, run `node scripts/build-rust-wasm.mjs` and benchmark both WASM builds.

```sh
npm run bench
npm run bench:synthetic -- --count 256
npm run -s bench:synthetic -- --json > /tmp/bench-before.json
npm run bench:casia -- --bucket neat,casual
npm run bench:casia -- --bucket all
node --experimental-strip-types scripts/bench-relaxed.mjs --input /path/to/reviewed.jsonl
```

### How the runner works

- **What is timed:** warms reference paths first, then times local `checker.check` calls only (excludes Google, tap handling, UI delays and startup). Compare runs using the same dataset, `--count`, and Node version.
- **Output & scoring:** `--json` emits one verdict per case in input order without ink payloads. Errors are disagreements with expected outcomes (higher acceptance is better for `pass` rows and worse for `reject` rows). CASIA labels record the *intended* character rather than legibility. The target list ranks raw error counts.

---

## Training provenance & licensing

See `src/lib/relaxedCnn.ts` and `src/features/practice/lib/relaxed.ts` for runtime inference and hybrid scoring details, and `scripts/train-relaxed-cnn.py` for training and export.

- **Training split:** trained strictly on **CASIA-OLHWDB 1.1 `Pot1.1Train.zip`** (240 writers: first 225 train, last 15 validation; **0 writer overlap** with `Pot1.1Test.zip`) plus synthetic Make Me a Hanzi samples from `src/data/chardata.json.gz` covering all 3,502 characters (including the 121 characters absent from `Pot1.1Train.zip`).
- **Quantization parity:** validation accuracy over 10,000 samples was **96.53% fp32** vs **96.51% int8** (`+0.02pp`).
- **Character scope:** closed-set classifier over Xiě Xiě's fixed 3,502 characters (`src/data/chardata.json.gz`). Adding new characters later requires retraining or routing them to the geometry fallback.
- **Licensing:** `Pot1.1Train.zip` is distributed under CASIA's academic/non-commercial agreement—verify eligibility before commercial redistribution of `src/data/relaxed-cnn.bin.gz`.

---

## Benchmark results

### Synthetic + phone suite (`npm run bench:synthetic`)

Baseline on `feat/relaxed-tap-navigation` (`735551e`) vs current `feat/relaxed-matcher-improvements` (via `npm run bench`):

| Group | Expected | Target bar | Baseline (`735551e`) | Heuristic fallback (`fdd1128`) | CNN hybrid (current) | Top-1 (current) | Incomplete (current) |
|---|---|---|---:|---:|---:|---:|---:|
| `phone` | pass | 100% | 3/3 (100%) | 3/3 (100%) | 3/3 (100%) | 3 | 0 |
| `usual` | pass | ≥ 95% | 30/32 (93.75%) | 32/32 (100%) | 32/32 (100%) | 32 | 0 |
| `mixed` | pass | ≥ 90% | 17/32 (53.13%) | 32/32 (100%) | 32/32 (100%) | 32 | 0 |
| `joined` | pass | ≥ 95% | 30/31 (96.77%) | 31/31 (100%) | 31/31 (100%) | 31 | 0 |
| `unfinished` | reject | ≤ 5–10% | 3/31 (9.68%) | 0/31 (0%) | 0/31 (0%) | — | 29 |
| `wrong` | reject | 0% (hard cap) | 0/22 (0%) | 0/22 (0%) | 0/22 (0%) | 22 | 0 |

Synthetic transformations live in `scripts/bench-relaxed.mjs` (pass `--count 3502` to test every character). They measure sensitivity to controlled distortions and cannot estimate real learner accuracy on their own.

### Real handwriting: CASIA-OLHWDB 1.1 (`npm run bench:casia`)

Evaluates `~/.cache/xiexie/casia-test.jsonl` (excluded from Git; see [Setting up CASIA locally](#setting-up-casia-locally) and [tests/fixtures/casia/README.md](../tests/fixtures/casia/README.md)). When `~/.cache/xiexie/casia-buckets.json` is present, samples are split into four blind visual-legibility buckets (`messy` is diagnostic and excluded from error counts; `cursive` is opt-in via `--all` or `--bucket all`).

| Bucket | Default? | Role / target | Baseline (`a676534`) | Heuristic fallback (`fdd1128`) | CNN hybrid (current) | Top-1 (current) | Incomplete (current) |
|---|---|---|---:|---:|---:|---:|---:|
| `neat` | yes | Clean, print-like strokes (≥ 95%) | 53/64 (82.81%) | 63/64 (98.44%) | 64/64 (100%) | 64 (100%) | 0 |
| `casual` | yes | Natural everyday writing (≥ 85–90%) | 327/482 (67.84%) | 435/482 (90.25%) | 450/482 (93.36%) | 475 (98.5%) | 10 |
| `cursive` | no (`--all`) | Heavy 行书 joins, still readable (stretch ≥ 70–75%) | 224/391 (57.29%) | 291/391 (74.42%) | 308/391 (78.77%) | 378 (96.7%) | 13 |
| `messy` *(diagnostic)* | yes | Barely legible, ambiguous, or wrong (ceiling ≤ ~40%) | 32/83 (38.55%) | 31/83 (37.35%) | 31/83 (37.35%) | 66 (79.5%) | 5 |

**Aggregate summary:**

| Slice | Baseline (`a676534`) | Heuristic fallback (`fdd1128`) | CNN hybrid (current) |
|---|---:|---:|---:|
| Default pass (`neat + casual`, n=546) | 380/546 (69.60%) | 498/546 (91.21%) | **514/546 (94.14%)** |
| All pass buckets (`neat + casual + cursive`, n=937) | 604/937 (64.46%) | 789/937 (84.20%) | **822/937 (87.73%)** |
| All 4 buckets (n=1,020) — accepted | 636/1,020 (62.35%) | 820/1,020 (80.39%) | **853/1,020 (83.63%)** |
| All 4 buckets (n=1,020) — ranked top-1 | 596/1,020 (58.43%) | 836/1,020 (81.96%) | **983/1,020 (96.37%)** |
| All 4 buckets (n=1,020) — flagged incomplete | 31 | 22 | 28 |

**CNN hybrid latency:** mean **8.8 ms**, p95 **11.5 ms** on `npm run bench:casia:all` (mean **8.8 ms**, p95 **11.6 ms** on `npm run bench`).

### Premature acceptance (`npm run bench:unfinished`)

Replays passing-bucket CASIA samples with the last 1 stroke (3+ strokes) or last 2 strokes (5+ strokes) removed. **Lower is better.** Always run alongside `npm run bench:casia` because loosening missing-stroke rules raises both acceptance and premature passes. Zero is unrealistic, as some final strokes are tiny or stray marks that still leave a readable character.

| Group | Baseline (`a0dd766`) | Heuristic fallback (`fdd1128`) | CNN hybrid (current) |
|---|---:|---:|---:|
| `neat` -1 stroke | 6/61 (9.84%) | 4/61 (6.56%) | **1/61 (1.64%)** |
| `neat` -2 strokes | 3/49 (6.12%) | 0/49 (0%) | **0/49 (0%)** |
| `casual` -1 stroke | 52/471 (11.04%) | 37/471 (7.86%) | **26/471 (5.52%)** |
| `casual` -2 strokes | 15/372 (4.03%) | 3/372 (0.81%) | **0/372 (0%)** |
| **All** | **76/953 (7.97%)** | **44/953 (4.62%)** | **27/953 (2.83%)** |

### Anti-overfitting & sealed holdout (`npm run bench:overfit`)

Tests a disjoint synthetic stress suite (`scripts/bench-overfit.mjs`) alongside the sealed CASIA holdout (`~/.cache/xiexie/casia-holdout.jsonl`, 1,500 samples from `offset=51`, zero overlap with `casia-test.jsonl`).

| Suite / split | Heuristic fallback (`103ac87`) | CNN hybrid (current) | Guardrail |
|---|---:|---:|---|
| `disjoint-usual` | 64/64 (100%) | 63/64 (98.44%) | ≥ 90% |
| `disjoint-mixed` | 64/64 (100%) | 63/64 (98.44%) | ≥ 85% |
| `disjoint-joined` | 64/64 (100%) | 64/64 (100%) | ≥ 90% |
| `disjoint-unfinished` | 1/64 (1.56%) | 1/64 (1.56%) | ≤ 10% |
| `disjoint-wrong` | 0/22 (0%) | 0/22 (0%, top-1 21/22) | 0% (hard cap) |
| CASIA `seen` (n=1,020) | 820/1,020 (80.39%), top-1 81.96%, unf 4.69% | 853/1,020 (83.63%), top-1 96.37%, unf 3.08% | — |
| CASIA `holdout` (n=1,500) | 1,220/1,500 (81.33%), top-1 82.40%, unf 5.84% (`-1`: 8.81%, `-2`: 1.63%) | 1,276/1,500 (85.07%), top-1 95.67%, unf 4.76% (`-1`: 7.27%, `-2`: 1.19%) | unf ≤ 5.5%, `-2` ≤ 2.0% |
| Gap (`seen - holdout`) | acc `-0.94pp`, top-1 `-0.44pp`, unf `+1.15pp` | acc `-1.44pp`, top-1 `+0.70pp`, unf `+1.68pp` | acc ≤ 2.5pp, top-1 ≤ 2.5pp |
| **Verdict** | **FAIL** (`holdout unfPct 5.84% > 5.5%`) | **PASS** (mean 8.53 ms, p95 10.98 ms on holdout) | — |

---

## Setting up CASIA locally

> **Licence & citation:** CASIA-OLHWDB 1.1 is available for academic research under the [CASIA agreement](https://nlpr.ia.ac.cn/databases/handwriting/Application_form.html). Confirm eligibility before downloading, and keep raw data local and out of Git and releases.
> Cite: C.-L. Liu et al., *CASIA Online and Offline Chinese Handwriting Databases*, ICDAR 2011, pp. 37–41.

### Option A: Restore the exact sample (research group members)

Authorized research group members with access to the private `xiexie-casia` repository can restore the exact sample and bucket labels without Python. From the Xiě Xiě root (skip `gh repo clone` if the sibling checkout already exists):

```sh
gh repo clone jinnotgin/xiexie-casia ../xiexie-casia
mkdir -p "$HOME/.cache/xiexie"
gzip -dc ../xiexie-casia/casia-test.jsonl.gz > "$HOME/.cache/xiexie/casia-test.jsonl"
cp ../xiexie-casia/casia-buckets.json "$HOME/.cache/xiexie/casia-buckets.json"
npm run bench:casia
```

### Option B: Rebuild from the official CASIA archive

Requires Python 3 and `Pot1.1Test.zip` from the [CASIA download page](https://nlpr.ia.ac.cn/databases/handwriting/Download.html). Run from the project root after reviewing the agreement:

```sh
mkdir -p "$HOME/.cache/xiexie"
curl -fL https://nlpr.ia.ac.cn/databases/Download/Online/CharData/Pot1.1Test.zip -o "$HOME/.cache/xiexie/Pot1.1Test.zip"
python3 scripts/import-casia.py
npm run bench:casia
```

`scripts/import-casia.py` reads [POT records](https://nlpr.ia.ac.cn/databases/handwriting/Online_database.html) directly from the ZIP (`--per-writer`, `--offset`, and `--output` control sampling). To build the sealed holdout for `npm run bench:overfit`:

```sh
python3 scripts/import-casia.py --offset 51 --per-writer 25 --output ~/.cache/xiexie/casia-holdout.jsonl
npm run bench:overfit
```

Keep test writers strictly for evaluation and use separate training writers for tuning. Remember that pen-on-paper CASIA traces differ from finger input on phones.

---

## Custom handwriting suites (`--input`)

Pass `--input <path>` with a JSONL file (one object per line; optional `source` field for the character actually written; validated by `scripts/bench-relaxed.mjs`):

```json
{"group":"manual","target":"一","accept":true,"ink":[[[0,10],[100,10]]]}
```

Keep raw samples outside the repository, separate development and evaluation files with no shared writers, and use only samples cleared for this purpose.

---

## Interpreting results for learners

- Use CASIA to uncover systematic failure modes rather than chasing 100% acceptance—rejecting a hard-to-read character is often the right call for a learning app.
- Review samples **blind** (without showing the intended label first) and classify whether a human reader sees the target character, finds it ambiguous, or sees a different or incomplete character.
- Track acceptance of genuinely readable writing separately from false acceptance of incomplete or wrong characters, and keep ambiguous cases for inspection without forcing them to pass.
