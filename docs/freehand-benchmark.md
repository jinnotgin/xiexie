# Freehand handwriting benchmark

Benchmarks for freehand mode. Requires **Node 22.18+ or 24**, run from the repository root.

---

## Commands

| Command | Scope |
|---|---|
| `npm run bench` | Default project bar: synthetic + phone suite, plus CASIA `neat`, `casual`, and `messy` guardrail if installed locally (falls back to synthetic with a note on `stderr`). |
| `npm run bench:all` | Synthetic + phone suite and all 4 CASIA buckets, including `cursive` (requires local CASIA). |
| `npm run bench:synthetic` | Built-in synthetic + phone suite only (279 checks by default). |
| `npm run bench:casia` | Local CASIA default buckets (`neat`, `casual`, and `messy` diagnostic guardrail), each also held against its closest look-alike. |
| `npm run bench:casia:all` | All 1,020 local CASIA samples across `neat`, `casual`, `cursive`, and `messy`. |
| `npm run bench:unfinished` | Local CASIA `neat` and `casual` with the last 1 or 2 pen strokes removed, to measure premature acceptance, or one earlier stroke of at least average length. Includes the phone samples. |
| `npm run bench:overfit` | Disjoint synthetic stress suite plus a second CASIA sample, for accuracy floors and the generalization gap (`~/.cache/xiexie/casia-holdout.jsonl`). |

Pass `--heuristic` to `bench-freehand.mjs` or `bench-overfit.mjs` to skip loading the CNN and measure the geometry-only fallback directly. Pass `--engine rsimd`, `simd128` or `js` to measure one of the ways a browser may run the CNN; the default is the fastest one Node supports. After changing `wasm/freehand-kernels`, run `node scripts/build-rust-wasm.mjs` and benchmark both WASM builds.

```sh
npm run bench
npm run bench:synthetic -- --count 256
npm run -s bench:synthetic -- --json > /tmp/bench-before.json
npm run bench:casia -- --bucket neat,casual
npm run bench:casia -- --bucket all
node --experimental-strip-types scripts/bench-freehand.mjs --input /path/to/reviewed.jsonl
```

### How the runner works

- **What is timed:** warms reference paths first, then times local `checker.check` calls only (excludes Google, tap handling, UI delays and startup). Compare runs using the same dataset, `--count`, and Node version.
- **Output & scoring:** `--json` emits one verdict per case in input order without ink payloads. Errors are disagreements with expected outcomes (higher acceptance is better for `pass` rows and worse for `reject` rows). CASIA labels record the *intended* character rather than legibility. The target list ranks raw error counts.
- **Practice and Daily:** `acceptedPct` is Practice's bar (`checker.check`). `dailyPct` is Daily's more lenient marking (`markWith` in `mark.ts`), which Vite loads because it imports browser-only code.
- **Limits:** both benchmarks exit with an error when a group passes too little or too much. The limits (`LIMITS` in `bench-freehand.mjs`, and the guardrails in `bench-overfit.mjs`) sit a little past the worst engine's results. They catch changes that hurt every sample alike, as 806a708 did: it took the holdout from 85% to 77% and the old checks still passed. Move a limit only on purpose. `--input`, `--buckets` and `--heuristic` runs aren't held to those in `bench-freehand.mjs`.
- **Look-alikes:** each real sample is also checked as the character it most resembles besides its own, and should be turned away.

---

## Training provenance & licensing

See `src/lib/freehandCnn.ts` and `src/features/practice/lib/freehand.ts` for runtime inference and hybrid scoring details, and `scripts/train-freehand-cnn.py` for training and export.

- **Training split:** trained strictly on **CASIA-OLHWDB 1.1 `Pot1.1Train.zip`** (240 writers: first 225 train, last 15 validation; **0 writer overlap** with `Pot1.1Test.zip`) plus synthetic Make Me a Hanzi samples from `src/data/chardata.json.gz` covering all 3,502 characters (including the 121 characters absent from `Pot1.1Train.zip`).
- **Quantization parity:** validation accuracy over 10,000 samples was **96.53% fp32** vs **96.51% int8** (`+0.02pp`).
- **Character scope:** closed-set classifier over Xiě Xiě's fixed 3,502 characters (`src/data/chardata.json.gz`). Adding new characters later requires retraining or routing them to the geometry fallback.
- **Licensing:** `Pot1.1Train.zip` is distributed under CASIA's academic/non-commercial agreement—verify eligibility before commercial redistribution of `src/data/freehand-cnn.bin.gz`.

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

The phone samples are one person's finger writing: pen data (`phone real`, from `tests/fixtures/phone-samples.json`, not all of it readable) and traces of screenshots (`phone traced`, from `phone-traces.json`, where stroke order is a guess).

| Group | Expected | Practice | Daily |
|---|---|---:|---:|
| `phone real` | pass | 31/42 (73.81%) | 34/42 (80.95%) |
| `phone traced` | pass | 19/20 (95%) | 20/20 (100%), 19/20 on the other engines |
| `phone traced, wrong` | reject | 0/4 (0%) | 0/4 (0%) |
| `phone real as look-alike` | reject | 3/42 (7.14%) | 3/42 (7.14%) |
| `phone traced as look-alike` | reject | 1/20 (5%) | 1/20 (5%) |

Synthetic transformations live in `scripts/bench-freehand.mjs` (pass `--count 3502` to test every character). They measure sensitivity to controlled distortions and cannot estimate real learner accuracy on their own.

### Real handwriting: CASIA-OLHWDB 1.1 (`npm run bench:casia`)

Evaluates `~/.cache/xiexie/casia-test.jsonl` (excluded from Git; see [Setting up CASIA locally](#setting-up-casia-locally) and [tests/fixtures/casia/README.md](../tests/fixtures/casia/README.md)). When `~/.cache/xiexie/casia-buckets.json` is present, samples are split into four blind visual-legibility buckets (`messy` is diagnostic and excluded from error counts; `cursive` is opt-in via `--all` or `--bucket all`).

| Bucket | Default? | Role / target | Baseline (`a676534`) | Heuristic fallback (`fdd1128`) | CNN hybrid (current) | Top-1 (current) | Incomplete (current) |
|---|---|---|---:|---:|---:|---:|---:|
| `neat` | yes | Clean, print-like strokes (≥ 95%) | 53/64 (82.81%) | 63/64 (98.44%) | 63/64 (98.44%) | 64 (100%) | 1 |
| `casual` | yes | Natural everyday writing (≥ 85–90%) | 327/482 (67.84%) | 435/482 (90.25%) | 445/482 (92.32%) | 476 (98.8%) | 14 |
| `cursive` | no (`--all`) | Heavy 行书 joins, still readable (stretch ≥ 70–75%) | 224/391 (57.29%) | 291/391 (74.42%) | 303/391 (77.49%) | 379 (96.9%) | 18 |
| `messy` *(diagnostic)* | yes | Barely legible, ambiguous, or wrong (ceiling ≤ ~40%) | 32/83 (38.55%) | 31/83 (37.35%) | 33/83 (39.76%) | 66 (79.5%) | 4 |

**Aggregate summary:**

| Slice | Baseline (`a676534`) | Heuristic fallback (`fdd1128`) | CNN hybrid (current) |
|---|---:|---:|---:|
| Default pass (`neat + casual`, n=546) | 380/546 (69.60%) | 498/546 (91.21%) | **508/546 (93.04%)** |
| All pass buckets (`neat + casual + cursive`, n=937) | 604/937 (64.46%) | 789/937 (84.20%) | **811/937 (86.55%)** |
| All 4 buckets (n=1,020) — accepted | 636/1,020 (62.35%) | 820/1,020 (80.39%) | **844/1,020 (82.75%)** |
| All 4 buckets (n=1,020) — ranked top-1 | 596/1,020 (58.43%) | 836/1,020 (81.96%) | **985/1,020 (96.57%)** |
| All 4 buckets (n=1,020) — flagged incomplete | 31 | 22 | 37 |

**In Daily, and as the closest look-alike:**

| Bucket | Daily | As look-alike, Practice | As look-alike, Daily |
|---|---:|---:|---:|
| `neat` | 64/64 (100%) | 0/64 (0%) | 0/64 (0%) |
| `casual` | 459/482 (95.23%) | 4/482 (0.83%) | 7/482 (1.45%) |
| `cursive` | 335/391 (85.68%) | 3/391 (0.77%) | 5/391 (1.28%) |
| `messy` *(diagnostic)* | 39/83 (46.99%) | — | — |

**Latency** (one run, Node on a laptop, `npm run bench:all`): mean 1.5 ms and p95 2.9 ms on Relaxed SIMD, 3.4 and 5.9 ms on standard SIMD, 36.8 and 59.6 ms in plain JavaScript.

### Premature acceptance (`npm run bench:unfinished`)

Replays passing-bucket CASIA samples with the last 1 stroke (3+ strokes) or last 2 strokes (5+ strokes) removed. **Lower is better.** Always run alongside `npm run bench:casia` because loosening missing-stroke rules raises both acceptance and premature passes. Zero is unrealistic, as some final strokes are tiny or stray marks that still leave a readable character.

| Group | Baseline (`a0dd766`) | Heuristic fallback (`fdd1128`) | CNN hybrid (current) |
|---|---:|---:|---:|
| `neat` -1 stroke | 6/61 (9.84%) | 4/61 (6.56%) | **0/61 (0%)** |
| `neat` -2 strokes | 3/49 (6.12%) | 0/49 (0%) | **0/49 (0%)** |
| `casual` -1 stroke | 52/471 (11.04%) | 37/471 (7.86%) | **17/471 (3.61%)** |
| `casual` -2 strokes | 15/372 (4.03%) | 3/372 (0.81%) | **0/372 (0%)** |
| **All** | **76/953 (7.97%)** | **44/953 (4.62%)** | **17/953 (1.78%)** |

A gap earlier in the character is the checker's weak spot. Each case leaves out one stroke of at least average length, as a character missing a shorter one often still reads:

| Group, `-1 earlier` | Practice | Daily |
|---|---:|---:|
| `phone real` | 9/102 (8.82%) | 13/102 (12.75%) |
| `phone traced` | 2/53 (3.77%) | 4/53 (7.55%) |
| `neat` | 17/143 (11.89%) | 24/143 (16.78%) |
| `casual` | 125/1,021 (12.24%) | 146/1,021 (14.3%) |
| `cursive` | 15/361 (4.16%) | 20/361 (5.54%) |

### Anti-overfitting & holdout (`npm run bench:overfit`)

Tests a disjoint synthetic stress suite (`scripts/bench-overfit.mjs`) alongside the CASIA holdout (`~/.cache/xiexie/casia-holdout.jsonl`, 1,500 samples from `offset=51`, no sample shared with `casia-test.jsonl`). Both come from the same 60 writers, and past decisions have looked at the holdout, so it is not independent evidence about new writers.

| Suite / split | Heuristic fallback (`103ac87`) | CNN hybrid (current) | Guardrail |
|---|---:|---:|---|
| `disjoint-usual` | 64/64 (100%) | 63/64 (98.44%) | ≥ 90% |
| `disjoint-mixed` | 64/64 (100%) | 63/64 (98.44%) | ≥ 85% |
| `disjoint-joined` | 64/64 (100%) | 63/64 (98.44%) | ≥ 90% |
| `disjoint-unfinished` | 1/64 (1.56%) | 0/64 (0%) | ≤ 10% |
| `disjoint-wrong` | 0/22 (0%) | 0/22 (0%, top-1 21/22) | 0% (hard cap) |
| CASIA `seen` (n=1,020) | 820/1,020 (80.39%), top-1 81.96%, unf 4.69% | 844/1,020 (82.75%), top-1 96.57%, unf 2.08%; Daily 87.94%, look-alike 1.18% (Daily 1.67%) | acc ≥ 80%, Daily ≥ 84%, look-alike ≤ 2% (Daily 2.5%) |
| CASIA `holdout` (n=1,500) | 1,220/1,500 (81.33%), top-1 82.40%, unf 5.84% (`-1`: 8.81%, `-2`: 1.63%) | 1,264/1,500 (84.27%), top-1 95.80%, unf 2.87% (`-1`: 4.44%, `-2`: 0.65%); Daily 88.60%, look-alike 1.13% (Daily 1.67%) | acc ≥ 82%, Daily ≥ 85%, look-alike ≤ 2% (Daily 2.5%), unf ≤ 5.5%, `-2` ≤ 2.0% |
| Gap (`seen - holdout`) | acc `-0.94pp`, top-1 `-0.44pp`, unf `+1.15pp` | acc `-1.52pp`, top-1 `+0.77pp`, unf `+0.79pp` | acc ≤ 2.5pp, top-1 ≤ 2.5pp |
| **Verdict** | **FAIL** (`holdout unfPct 5.84% > 5.5%`) | **PASS** | — |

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

`scripts/import-casia.py` reads [POT records](https://nlpr.ia.ac.cn/databases/handwriting/Online_database.html) directly from the ZIP (`--per-writer`, `--offset`, and `--output` control sampling). To build the holdout for `npm run bench:overfit`:

```sh
python3 scripts/import-casia.py --offset 51 --per-writer 25 --output ~/.cache/xiexie/casia-holdout.jsonl
npm run bench:overfit
```

Keep test writers strictly for evaluation and use separate training writers for tuning. Remember that pen-on-paper CASIA traces differ from finger input on phones.

---

## Custom handwriting suites (`--input`)

Pass `--input <path>` with a JSONL file (one object per line; optional `source` field for the character actually written; validated by `scripts/bench-freehand.mjs`):

```json
{"group":"manual","target":"一","accept":true,"ink":[[[0,10],[100,10]]]}
```

Keep raw samples outside the repository, separate development and evaluation files with no shared writers, and use only samples cleared for this purpose.

---

## Interpreting results for learners

- Use CASIA to uncover systematic failure modes rather than chasing 100% acceptance—rejecting a hard-to-read character is often the right call for a learning app.
- Review samples **blind** (without showing the intended label first) and classify whether a human reader sees the target character, finds it ambiguous, or sees a different or incomplete character.
- Track acceptance of genuinely readable writing separately from false acceptance of incomplete or wrong characters, and keep ambiguous cases for inspection without forcing them to pass.

## Joined strokes that run backwards

A separate stroke can be turned round to fit the reference, but not part of a joined one, like the middle 横 of 已 written straight on from its 横折. `checkWithCnn` therefore checks failed ink again, split at each sharp turn where one side fits backwards. It only does so when the CNN reads the target first, finds the ink at least 92% likely to be complete, and the ink has at most two thirds of the target's strokes.

Those conditions are strict on purpose. On the 2,520 samples in `casia-test.jsonl` and `casia-holdout.jsonl`, they pass 6 more written characters and 8 more of 4,140 with an earlier stroke left out, with no change for look-alikes or a missing ending. At 85% and any stroke short of the full count, it was 19 more and 53 more, and a few look-alikes and missing endings got through too.

## Completeness model

Run `python scripts/train-ink-quality.py` from the repository root with NumPy, PyTorch and Node installed. It expects the local `~/.cache/xiexie/train_strokes_v1.npz` generated by `scripts/train-freehand-cnn.py` and the bundled recognition CNN. The command replaces `src/data/ink-quality.json` with a compact int8-quantized binary payload plus a sparse per-character print-font offset table (~13 KB JSON / ~9.8 KB gzipped). Use `--reuse-features` only if the CNN, character medians, sampling procedure and feature extractor are unchanged. Keep CASIA samples and feature caches outside Git.

- **Binary completeness classifier (`classifyUnfinished`):** Trained strictly on `Pot1.1Train` (211,200 real examples from separate train/val writers) plus 14,000 synthetic Make Me a Hanzi examples — zero overlap with `Pot1.1Test`, `casia-test.jsonl`, or `casia-holdout.jsonl`. Uses CNN outputs, calibrated reference-embedding distance, WASM geometry fit summary (`geom`, `plain`, `aligned`), per-stroke reference coverage, and pen-up tail trajectories. Complete positives include short cursive trajectories, out-of-order stroke permutations, split strokes, and joined-up synthetic characters. Unfinished negatives cover `-1` stroke, `-2` strokes, dropped interior strokes, truncated final stubs, and split-stroke unfinished variants. Validation accuracy on unseen `Pot1.1Train` writers: **94.87% fp32 / 94.88% int8**. At runtime it is only asked about ink still short of the character's stroke count, and an unfinished prediction is confirmed after canonicalizing strokes to reference order.
- **Why it is held back:** it learnt from pen on paper. Of characters the checker accepts without it, it rejected 21% on phone (7 of 34) and 1% on CASIA. So it can't outvote a full stroke count, and Daily (`countsAs` in `mark.ts`) ignores it: handing a character in already says it is finished.
- **Removed: the legibility gate.** 018c643 also rejected ink by its embedding distance from the printed character, or for having under a quarter of its strokes. It turned away 62 of 937 readable samples (together with the completeness model) to stop 13 of 83 messy ones, and only 3 of the 356 passes it took away could have earned full marks.

Practice's own bar (`checker.check`), Relaxed SIMD:

| Metric | Before (`89db86a`) | With the gate (`806a708`) | Current |
|---|---:|---:|---:|
| Synthetic (`phone`, `usual`, `mixed`, `joined`) | 100% | 100% | 100% |
| Synthetic (`unfinished` / `wrong`) | 0% / 0% | 0% / 0% | 0% / 0% |
| CASIA `neat` | 64/64 | 63/64 | 63/64 |
| CASIA `casual` | 452/482 (93.78%) | 442/482 (91.70%) | 445/482 (92.32%) |
| CASIA `cursive` | 309/391 (79.03%) | 258/391 (65.98%) | 303/391 (77.49%) |
| CASIA `messy` *(diagnostic)* | 33/83 (39.76%) | 20/83 (24.10%) | 33/83 (39.76%) |
| `bench:unfinished` | 27/953 (2.83%) | 15/953 (1.57%) | 17/953 (1.78%) |
| CASIA holdout accepted | 84.87% | 77.07% | 84.27% |
| CASIA holdout unfinished (`-2` strokes) | 4.71% (1.19%) | 2.51% (0.54%) | 2.87% (0.65%) |
| Phone samples, Practice / Daily | 34 / 34 of 42 | 26 / 27 of 42 | 31 / 34 of 42 |

Daily (`markWith` in `mark.ts`) also forgives near misses up to 0.18, and gives joined-up ink the same limit: it marks 4,307 of 4,920 CASIA samples right (87.5%), passes 7.3% of those cut one stroke short, and 1.8% as their closest look-alike.

The phone samples (`tests/fixtures/phone-samples.json`) are one person's. `tests/unit/phoneInk.test.ts` replays them on every `npm test`. CASIA can't show a change that only hurts finger writing, so check both.

### Five-fold visual legibility experiment

Run `python scripts/cv-legibility.py --engine rsimd` or substitute `simd128`. Requires NumPy, Node and the exact local rated sample from Option A. The script fits temporary models in memory and leaves the app and holdout alone. The private dataset notes describe visual bucketing blind to matcher verdicts. They do not identify the raters.

This is an exploratory use of the benchmark labels. Earlier matcher tuning used these buckets, so the results estimate the incremental effect of the new classifier on this development set. For independent confirmation, use newly rated writers. The holdout generated above samples different records from the same writer pool and has no visual buckets.

- A seeded shuffle partitions 60 writers into five groups of 12. Every sample gets one outer prediction from a model fitted on the other 48 writers. A second run trains only on samples the frozen checker accepts.
- L2-regularized logistic regression predicts messy versus all three readable buckets using shape, recognition, quality and stability under small transformations. The input excludes character and writer IDs. Scaling is fitted separately within each training split.
- For each outer fold, four inner folds of the remaining writers supply scores for cutoff selection. The conservative cutoff aims to retain 99% of already accepted readable samples. The aggressive cutoff aims for at most 15% acceptance across all messy samples. Both only reject additional samples. Neither target is guaranteed on unseen writers.

Pooled out-of-fold acceptance on Relaxed SIMD with the experimental ink quality checker

| Training set and cutoff | Neat | Casual | Cursive | Messy |
|---|---:|---:|---:|---:|
| Existing checker | 64/64 | 451/482 | 310/391 | 29/83 |
| All, conservative | 64/64 | 449/482 | 305/391 | 26/83 |
| All, aggressive | 59/64 | 380/482 | 196/391 | 13/83 |
| Accepted only, conservative | 64/64 | 447/482 | 304/391 | 26/83 |
| Accepted only, aggressive | 59/64 | 381/482 | 224/391 | 14/83 |

With all samples, the messy ROC AUC was 0.854 overall and 0.742 among already accepted samples. Only 29 messy positives remained for the extra check. At the conservative cutoff, two folds saw no reduction in messy acceptance. The aggressive cutoff cost 190 readable passes to remove 16 messy passes. Neither cutoff was adopted.
