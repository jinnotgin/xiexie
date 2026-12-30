# Relaxed handwriting benchmark

Use Node 22.18+ or 24. Run from the repository root.

```sh
npm run bench:relaxed
npm run bench:relaxed -- --count 256
npm run -s bench:relaxed -- --json > /tmp/relaxed-before.json
npm run bench:relaxed -- --input /path/to/reviewed.jsonl
```

The runner warms the reference paths and measures local checker.check calls only. Google, tap handling, UI delays and startup are excluded. Compare runs with the same data, count and Node version. Timing varies by machine. JSON includes each verdict in input order without the ink. Errors are disagreements with expected outcomes. For reviewed cases, higher acceptance is better for pass rows and worse for reject rows. CASIA labels identify the intended character and do not grade legibility. The target list ranks raw error counts.

## Baseline on feat/relaxed-tap-navigation at 735551e

The default suite took about six seconds for 151 checks. It accepted all three phone traces, 30/32 usual, 17/32 mixed and 30/31 joined attempts. It incorrectly accepted 3/31 unfinished attempts and 0/22 wrong characters.

The default samples 32 evenly spaced characters from the bundled reference data. Set --count 3502 for every character. A deterministic seed per character changes width, stroke position and point jitter. Mixed reverses stroke order and every other stroke direction. Joined connects adjacent stroke pairs. Unfinished removes the final stroke. Single-stroke characters skip the last two groups. Wrong tests 11 fixed pairs in both directions. The three phone traces are shared with the unit tests. Synthetic results measure sensitivity to these transformations and cannot estimate real learner accuracy.

## Additional handwriting

--input replaces the suite with one JSON object per line. Use a known target, a group name, a reviewed boolean acceptance label and nonempty strokes of finite [x,y] screen coordinates with y increasing downward. Optionally include source for the character actually written.

```json
{"group":"manual","target":"一","accept":true,"ink":[[[0,10],[100,10]]]}
```

Keep raw samples outside the repository. Use separate files for development and evaluation with no writers shared between them. Only use samples cleared for this purpose. Convert binary datasets to JSONL before running.

## Real handwriting from CASIA-OLHWDB 1.1

Run `npm run bench:casia` to evaluate the local sample in `~/.cache/xiexie/casia-test.jsonl`. See the [usage notice and credit](../tests/fixtures/casia/README.md). The data is excluded from Git. If the sample is missing, this command exits with status 1 and points here. The built-in suite runs independently. The top1 column counts correct first choices. The accepted column reflects the full relaxed verdict including the completion check. Every CASIA row is a labeled positive, so this run alone cannot measure false acceptance.

CASIA makes the data available for academic research under its [agreement](https://nlpr.ia.ac.cn/databases/handwriting/Application_form.html). Check eligibility before downloading. Keep the data local and out of releases. Cite C.-L. Liu et al., *CASIA Online and Offline Chinese Handwriting Databases*, ICDAR 2011, pp. 37–41.

### Restore the exact sample

Authorized research group members with access to the private `xiexie-casia` repository can restore the sample without Python. From the Xiexie root, clone once alongside this checkout and extract the file. Skip the clone if the sibling checkout already exists.

```sh
gh repo clone jinnotgin/xiexie-casia ../xiexie-casia
mkdir -p "$HOME/.cache/xiexie"
gzip -dc ../xiexie-casia/casia-test.jsonl.gz > "$HOME/.cache/xiexie/casia-test.jsonl"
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

The importer reads [POT records](https://nlpr.ia.ac.cn/databases/handwriting/Online_database.html) directly from the ZIP. It filters unsupported labels and shuffles each writer's records using their file stem as seed. Change the sample size with `--per-writer 50` when importing. Reimporting replaces the local sample. JSON results identify each sample by writer and byte offset. Reserve these test writers for evaluation and use separate training writers for tuning. Pen-on-paper samples may differ from learner input on phones.

Initial baseline at a676534 with 17 samples per writer across 60 writers (884 unique characters) was 636/1,020 accepted (62.35%), 596/1,020 ranked first (58.43%). The checker marked 31 of the 384 rejected samples incomplete.


## Interpreting results for learners

Use CASIA to find failure patterns. A low score on a hard-to-read sample can be appropriate for a learning app. Review examples without showing the intended label first. Record whether a reader identifies the character, finds it ambiguous, or sees a different or incomplete character. Track acceptance of readable samples and false acceptance of incomplete or wrong characters separately. Keep ambiguous cases for inspection without turning them into required passes.
