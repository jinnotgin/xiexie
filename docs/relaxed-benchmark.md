# Relaxed handwriting benchmark

Use Node 22.18+ or 24. Run from the repository root.

| Command | What it runs |
|---|---|
| `npm run bench` | Default project bar: synthetic + phone suite, plus CASIA `neat`, `casual`, and `messy` guardrail if installed locally (otherwise runs synthetic only with a note on stderr). |
| `npm run bench:all` | Synthetic + phone suite and all 4 CASIA buckets including `cursive` (requires local CASIA). |
| `npm run bench:synthetic` | Built-in synthetic + phone suite only (151 checks by default). |
| `npm run bench:casia` | Local CASIA default buckets only: `neat`, `casual`, and `messy` diagnostic guardrail (629 checks). |
| `npm run bench:unfinished` | Local CASIA `neat` and `casual` with the last one or two pen strokes removed (953 checks): how often a character is accepted too early. |
| `npm run bench:casia:all` | All 1,020 local CASIA samples across `neat`, `casual`, `cursive`, and `messy`. |
| `npm run bench:overfit` | Disjoint synthetic stress suite (heavier shear/jitter + 11 new confusable pairs) plus sealed CASIA generalization-gap audit against `~/.cache/xiexie/casia-holdout.jsonl`. |

Pass `--heuristic` to `bench-relaxed.mjs` or `bench-overfit.mjs` to skip loading the CNN model and measure the heuristic geometry fallback directly.

```sh
npm run bench
npm run bench:synthetic -- --count 256
npm run -s bench:synthetic -- --json > /tmp/bench-before.json
npm run bench:casia -- --bucket neat,casual
npm run bench:casia -- --bucket all
node --experimental-strip-types scripts/bench-relaxed.mjs --input /path/to/reviewed.jsonl
```

The runner warms the reference paths and measures local checker.check calls only. Google, tap handling, UI delays and startup are excluded. Compare runs with the same data, count and Node version. Timing varies by machine. JSON includes each verdict in input order without the ink. Errors are disagreements with expected outcomes. For reviewed cases, higher acceptance is better for pass rows and worse for reject rows. CASIA labels identify the intended character and do not grade legibility. The target list ranks raw error counts.

## Synthetic baseline on feat/relaxed-tap-navigation at 735551e

The default synthetic suite took about six seconds for 151 checks. It accepted all three phone traces, 30/32 usual, 17/32 mixed and 30/31 joined attempts. It incorrectly accepted 3/31 unfinished attempts and 0/22 wrong characters.

Current results on `feat/relaxed-matcher-improvements` (via `npm run bench`):

| Group | Expected | Baseline (735551e) | Heuristic (fdd1128) | CNN hybrid (current) | Top-1 (current) | Incomplete (current) |
|---|---|---:|---:|---:|---:|---:|
| `phone` | pass | 3/3 (100%) | 3/3 (100%) | 3/3 (100%) | 3 | 0 |
| `usual` | pass | 30/32 (93.75%) | 32/32 (100%) | 32/32 (100%) | 32 | 0 |
| `mixed` | pass | 17/32 (53.13%) | 32/32 (100%) | 32/32 (100%) | 32 | 0 |
| `joined` | pass | 30/31 (96.77%) | 31/31 (100%) | 31/31 (100%) | 31 | 0 |
| `unfinished` | reject | 3/31 (9.68%) | 0/31 (0%) | 0/31 (0%) | — | 29 |
| `wrong` | reject | 0/22 (0%) | 0/22 (0%) | 0/22 (0%) | 22 | 0 |

The default samples 32 evenly spaced characters from the bundled reference data. Set `--count 3502` for every character. A deterministic seed per character changes width, stroke position and point jitter. Mixed reverses stroke order and every other stroke direction. Joined connects adjacent stroke pairs. Unfinished removes the final stroke. Single-stroke characters skip the last two groups. Wrong tests 11 fixed pairs in both directions. The three phone traces are shared with the unit tests. Synthetic results measure sensitivity to these transformations and cannot estimate real learner accuracy.

## Additional handwriting

`--input` replaces the built-in and CASIA suites with one JSON object per line (cannot be combined with `--synthetic` or `--casia`). Use a known target, a group name, a reviewed boolean acceptance label and nonempty strokes of finite `[x,y]` screen coordinates with y increasing downward. Optionally include `source` for the character actually written.

```json
{"group":"manual","target":"一","accept":true,"ink":[[[0,10],[100,10]]]}
```

Keep raw samples outside the repository. Use separate files for development and evaluation with no writers shared between them. Only use samples cleared for this purpose. Convert binary datasets to JSONL before running.

## Real handwriting from CASIA-OLHWDB 1.1

Run `npm run bench:casia` to evaluate the default buckets (`neat`, `casual`, and the `messy` diagnostic guardrail) from `~/.cache/xiexie/casia-test.jsonl` and `~/.cache/xiexie/casia-buckets.json`. See the [usage notice and credit](../tests/fixtures/casia/README.md). The data is excluded from Git. If the sample is missing, `npm run bench:casia` and `npm run bench:all` exit with status 1 and point here; `npm run bench:synthetic` runs independently, and plain `npm run bench` falls back to synthetic with a note on stderr.

When `~/.cache/xiexie/casia-buckets.json` is present, results are split into four blind visual legibility buckets and `messy` is marked `diagnostic` (excluded from error counts). By default, `cursive` is skipped as a non-default stretch bucket; pass `--all`, `--bucket all`, or run `npm run bench:casia:all` / `npm run bench:all` to include it. Override the bucket file with `--buckets <path>` or select specific buckets with `--bucket <list>`.

| Bucket | Default? | Role / target | Baseline (a676534) | Heuristic (fdd1128) | CNN hybrid (current) | Top-1 (current) | Incomplete (current) |
|---|---|---|---:|---:|---:|---:|---:|
| `neat` | yes | Clean, print-like strokes (target ≥ 95%) | 53/64 (82.81%) | 63/64 (98.44%) | 64/64 (100%) | 64 (100%) | 0 |
| `casual` | yes | Natural everyday writing (target ≥ 85–90%) | 327/482 (67.84%) | 435/482 (90.25%) | 450/482 (93.36%) | 475 (98.5%) | 10 |
| `cursive` | no (`--all`) | Heavy 行书 joins, still readable (stretch ≥ 70–75%) | 224/391 (57.29%) | 291/391 (74.42%) | 308/391 (78.77%) | 378 (96.7%) | 13 |
| `messy` *(diagnostic)* | yes | Barely legible, ambiguous, or wrong (ceiling ≤ ~40%) | 32/83 (38.55%) | 31/83 (37.35%) | 31/83 (37.35%) | 66 (79.5%) | 5 |

Default CASIA pass baseline (`neat + casual`): **380/546 (69.60%)** → heuristic (`fdd1128`): **498/546 (91.21%)** → CNN hybrid: **514/546 (94.14%)**. Pass buckets including `cursive`: **822/937 (87.73%)**. Overall all-bucket baseline: **636/1,020 (62.35%)**, **596/1,020 (58.43%)** ranked first, **31** flagged incomplete → heuristic (`fdd1128`): **820/1,020 (80.39%)**, **836/1,020 (81.96%)** ranked first, **22** flagged incomplete → CNN hybrid: **853/1,020 (83.63%)**, **983/1,020 (96.37%)** ranked first, **28** flagged incomplete (mean **8.8 ms**, p95 **11.5 ms** on `npm run bench:casia:all`; mean **8.8 ms**, p95 **11.6 ms** on `npm run bench`).

Unseen CASIA check before the CNN (`fdd1128`, 1,020 disjoint samples from `Pot1.1Test.zip`, `pool[17:34]` per writer, unbucketed): **821/1,020 (80.49%)** accepted, **837/1,020 (82.06%)** ranked first, **18** flagged incomplete, mean **23.9 ms** (p95 **28.0 ms**); unseen unfinished cuts (`-1` and `-2` strokes): **70/1,498 (4.67%)** accepted too early (**68/883 = 7.70%** at -1 stroke, **2/615 = 0.33%** at -2 strokes).

### Quantized CNN hybrid model

When loaded, `makeChecker` combines a compact quantized int8 CNN (`src/data/relaxed-cnn.bin.gz`, 4.05M parameters, **3.81 MB gzipped / 4.14 MB raw**, zero external npm dependencies) with targeted `nudgedFit` geometry scoring on the target, top-1 candidate, and rival (plus symmetric top-3 geometry tie-breaking when CNN top-1 probability is below `0.60`). Inference runs in pure TypeScript with an embedded **389-byte WebAssembly SIMD128** pointwise/linear kernel and an automatic 4×-unrolled JavaScript fallback when SIMD128 is unavailable. In the browser, `src/lib/relaxedModel.ts` loads the model asynchronously after stroke data is ready and precaches it in the service worker; before it finishes loading (or if loading fails, or with `--heuristic` in the bench scripts), the checker transparently falls back to the heuristic geometry matcher.

**Character scope:** The CNN output head (`cls`: `448 → 3,502`) is a fixed closed-set classifier over Xiexie's 3,502 characters (`src/data/chardata.json.gz`), not arbitrary characters; adding new characters later requires retraining via `scripts/train-relaxed-cnn.py` or falling back to the geometry matcher.

**Training provenance and license:** Trained via `scripts/train-relaxed-cnn.py` strictly on **CASIA-OLHWDB 1.1 `Pot1.1Train.zip`** (240 writers: first 225 train, last 15 validation; **0 writer overlap** with `Pot1.1Test.zip`), plus synthetic Make Me a Hanzi samples from `src/data/chardata.json.gz` covering all 3,502 characters (including the 121 characters absent from `Pot1.1Train.zip`). Validation quantization parity over 10,000 samples was `96.53%` fp32 vs `96.51%` int8 (`+0.02pp`). Because `Pot1.1Train.zip` is distributed under CASIA's academic/non-commercial agreement, verify licensing before commercial redistribution of trained weights.

### Anti-overfitting and sealed holdout (`npm run bench:overfit`)

`npm run bench:overfit` evaluates a disjoint synthetic stress suite (64 characters outside the default 32-character sample, heavier shear/jitter, and 11 unseen confusable pairs) alongside the sealed CASIA holdout (`~/.cache/xiexie/casia-holdout.jsonl`, 1,500 samples from `offset=51`, `0` overlap with `casia-test.jsonl`).

| Suite / split | Heuristic (`103ac87`) | CNN hybrid (current) | Guardrail |
|---|---:|---:|---|
| `disjoint-usual` | 64/64 (100%) | 63/64 (98.44%) | ≥ 90% |
| `disjoint-mixed` | 64/64 (100%) | 63/64 (98.44%) | ≥ 85% |
| `disjoint-joined` | 64/64 (100%) | 64/64 (100%) | ≥ 90% |
| `disjoint-unfinished` | 1/64 (1.56%) | 1/64 (1.56%) | ≤ 10% |
| `disjoint-wrong` | 0/22 (0%) | 0/22 (0%, top-1 21/22) | 0% (hard cap) |
| CASIA `seen` (n=1,020) | 820/1,020 (80.39%), top-1 81.96%, unf 4.69% | 853/1,020 (83.63%), top-1 96.37%, unf 3.08% | — |
| CASIA `holdout` (n=1,500) | 1,220/1,500 (81.33%), top-1 82.40%, unf 5.84% (`-1`: 8.81%, `-2`: 1.63%) | 1,276/1,500 (85.07%), top-1 95.67%, unf 4.76% (`-1`: 7.27%, `-2`: 1.19%) | unf ≤ 5.5%, `-2` ≤ 2.0% |
| Gap (`seen - holdout`) | acc `-0.94pp`, top-1 `-0.44pp`, unf `+1.15pp` | acc `-1.44pp`, top-1 `+0.70pp`, unf `+1.68pp` | acc ≤ 2.5pp, top-1 ≤ 2.5pp |
| Result | FAIL (`holdout unfPct 5.84% > 5.5%`) | **PASS** (mean 8.53 ms, p95 10.98 ms on holdout) | — |

`RIVAL_FIT = 0.09` (`src/features/practice/lib/inkCheck.ts`) stayed calibrated across all 14 shorter-lookalike pairs (neat 14/14, simulated 14/14: `best === written`, `bestScore < 0.09`, not incomplete, `looksFinished === true`).

Synthetic target bars: `phone` **100%**, `usual` & `joined` **≥ 95%** (currently 100% each), `mixed` **≥ 90%** (currently 100%), `unfinished` **≤ 5–10%** (currently 0%), `wrong` **0%** (hard cap, currently 0%).

CASIA makes the data available for academic research under its [agreement](https://nlpr.ia.ac.cn/databases/handwriting/Application_form.html). Check eligibility before downloading. Keep the data local and out of releases. Cite C.-L. Liu et al., *CASIA Online and Offline Chinese Handwriting Databases*, ICDAR 2011, pp. 37–41.

### Accepted too early

`npm run bench:unfinished` replays each passing-bucket sample without its last pen stroke (samples of 3+ strokes) and without its last two (5+ strokes). Every cut should be rejected, so lower is better. Run it alongside `npm run bench:casia`: loosening the missing-stroke rules raises both. Zero isn't realistic, as some last strokes are tiny or stray marks that leave a readable character. It takes `--bucket`, `--all` and `--input` like the other suites, and always skips diagnostic buckets.

| Group | Before (a0dd766) | One-to-one strokes and nudged fits (637859d) | Heuristic (fdd1128) | CNN hybrid (current) |
|---|---:|---:|---:|---:|
| `neat` -1 stroke | 6/61 (9.84%) | 4/61 (6.56%) | 4/61 (6.56%) | 1/61 (1.64%) |
| `neat` -2 strokes | 3/49 (6.12%) | 0/49 (0%) | 0/49 (0%) | 0/49 (0%) |
| `casual` -1 stroke | 52/471 (11.04%) | 41/471 (8.70%) | 37/471 (7.86%) | 26/471 (5.52%) |
| `casual` -2 strokes | 15/372 (4.03%) | 5/372 (1.34%) | 3/372 (0.81%) | 0/372 (0%) |
| All | 76/953 (7.97%) | 50/953 (5.25%) | 44/953 (4.62%) | 27/953 (2.83%) |

### Restore the exact sample

Authorized research group members with access to the private `xiexie-casia` repository can restore the sample without Python. From the Xiexie root, clone once alongside this checkout and extract the files. Skip the clone if the sibling checkout already exists.

```sh
gh repo clone jinnotgin/xiexie-casia ../xiexie-casia
mkdir -p "$HOME/.cache/xiexie"
gzip -dc ../xiexie-casia/casia-test.jsonl.gz > "$HOME/.cache/xiexie/casia-test.jsonl"
cp ../xiexie-casia/casia-buckets.json "$HOME/.cache/xiexie/casia-buckets.json"
npm run bench:casia
```

### Rebuild from the official archive

To obtain the samples from the [official download page](https://nlpr.ia.ac.cn/databases/handwriting/Download.html) use Python 3 and the original online character test ZIP. Run the following from the project root after checking the agreement.

```sh
mkdir -p "$HOME/.cache/xiexie"
curl -fL https://nlpr.ia.ac.cn/databases/Download/Online/CharData/Pot1.1Test.zip -o "$HOME/.cache/xiexie/Pot1.1Test.zip"
python3 scripts/import-casia.py
npm run bench:casia
```

The importer reads [POT records](https://nlpr.ia.ac.cn/databases/handwriting/Online_database.html) directly from the ZIP. It filters unsupported labels and shuffles each writer's records using their file stem as seed. Change the sample size with `--per-writer 50` when importing, or extract a disjoint slice with `--offset <n> --output <path>`. Reimporting with the defaults replaces `~/.cache/xiexie/casia-test.jsonl`. To build the sealed holdout for `npm run bench:overfit`, run:

```sh
python3 scripts/import-casia.py --offset 51 --per-writer 25 --output ~/.cache/xiexie/casia-holdout.jsonl
npm run bench:overfit
```

JSON results identify each sample by writer and byte offset. Reserve these test writers for evaluation and use separate training writers for tuning. Pen-on-paper samples may differ from learner input on phones.

## Interpreting results for learners

Use CASIA to find failure patterns. A low score on a hard-to-read sample can be appropriate for a learning app. Review examples without showing the intended label first. Record whether a reader identifies the character, finds it ambiguous, or sees a different or incomplete character. Track acceptance of readable samples and false acceptance of incomplete or wrong characters separately. Keep ambiguous cases for inspection without turning them into required passes.
