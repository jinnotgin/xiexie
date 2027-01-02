# 写写 Xiě Xiě

[![Xiě Xiě: Momo the ink drop in a little boat on a lake at sunrise, with the tagline: Remember how to write Chinese, one stroke at a time.](public/og-image.png)](https://xiexie.web.app)

Chinese handwriting practice for Singaporeans who learnt Chinese in school but have barely written it since.
Live at [xiexie.web.app](https://xiexie.web.app).

Built with [Hanzi Writer](https://hanziwriter.org), Vue 3, Pinia, Vue Router and Vite.
Developed with AI agents using Claude Opus 5.5, Claude Opus 5.6, Gemini Neon, and 6.3 Astra.

---

## What it does

Many Singaporeans study Chinese for ten years or more but rarely write by hand after leaving school. 写写 helps you rebuild that muscle memory, starting with the characters you learnt in primary school.

- **Structured levels.** P1 to P6 follow the MOE 欢乐伙伴 character lists. Sec 1 to Sec 4 group the remaining characters from China's 3,500 everyday characters by frequency. Business covers words used at work.
- **Forgiving handwriting checks.** Stroke-by-stroke mode allows small mistakes. Freehand mode accepts strokes in any order or direction, including joined strokes, and passes your answer when the character is close enough.
- **Spaced repetition.** Reviews are scheduled over time across every level you have practised. They get a round of their own, so a level's round only has words from that level.
- **Living landscapes.** Each level is a misty scene; new words raise the sun and bring back colour (`src/lib/world.ts`).
- **Daily (听写).** Five shared words a day, scored like a quick spelling test, with a secret sixth word if you get part of all five.
- **No account required.** Progress is saved locally on your device, with optional Google sign-in to sync across devices.

---

## Getting started

```bash
npm install
npm run dev          # local dev server at http://localhost:5173
npm test             # unit tests (SRS, grading, freehand checking, search, sync)
npm run fuzz         # random play-throughs of the built app in Chrome (see TESTING.md)
npm run lint         # ESLint, including import boundaries across src/app, src/features and shared code
npm run build        # production static build in dist/
npm run bench        # freehand-mode accuracy and latency benchmarks
```

### Related docs

- **[docs/deployment.md](docs/deployment.md)** — dual-host architecture (`xiexie.web.app` on Firebase Hosting, the main address for now, and `xiexie.itsjin.com` on Cloudflare Pages, which also serves the daily), releases, previews and rollbacks. Link previews and shared results point to `xiexie.web.app` (configured in `index.html`).
- **[docs/freehand-benchmark.md](docs/freehand-benchmark.md)** — freehand-mode benchmark suites, training provenance and CASIA setup.
- **[TESTING.md](TESTING.md)** — pre-commit checks, target screen sizes and safe-area testing.

---

## Word bank

`src/data/words.json` covers all **3,502 characters** in the app: the 3,500 characters in China's 通用规范汉字表 (2013) plus **咦** and **踮** (both in P6).

Every character appears in at least one practice word, though not every common compound is listed—for example, `words.json` has 下雨 and 伞 so you can practise both characters in 雨伞 without listing 雨伞 itself.

| Level | Coverage | Source |
|---|---|---|
| **P1 to P6** | 1,815 characters | 欢乐伙伴 Higher Chinese (2015 edition), placed in the year each character is first taught. Includes the full standard Chinese syllabus plus 160 additional P5/P6 characters. |
| **Sec 1 to Sec 4** | 1,687 characters | Remaining characters from the 3,500 list, split into four groups from most to least common (MOE does not publish a secondary character list). |
| **Business** | 103 words | Everyday workplace and Singapore office vocabulary, including CPF and GST. |

### Editing `words.json`

The original generation script is not in this repository, so edit `src/data/words.json` directly:

- **Assigning levels:** place each word at the highest level of any character in it. A character's level is the first year it appears in the syllabus, whether as 识读字 (reading) or 识写字 (writing).
- **Safe edits:** progress is keyed by the word string itself, so updating a word's level, pinyin or English meaning preserves existing progress.
- **After editing:** run `node scripts/daily-medians.mjs` to regenerate the stroke data (`server/medians.json`) used by the daily server.

---

## Daily (听写)

Everyone gets the same five words each day (P2 to P6, easiest first), resetting at midnight Singapore time (UTC+8). It is a one-try test with no hints; getting at least one character of each word right unlocks a secret sixth word from Sec 1, and each round produces a level for that day alone alongside anonymous distribution bars (no usernames or leaderboard).

Scoring rules live in `src/lib/daily.ts` and the Cloudflare Pages Function + D1 backend lives in `functions/api/daily.ts` (`migrations/`). Daily words are derived deterministically from the date and a private `DAILY_SEED` secret (`server/dailyWords.ts`), then saved by the first visitor of the day so deploys cannot change them mid-day. Without the backend, Daily is hidden and the rest of the app works normally.

To run the daily locally:

```bash
npm run build
npm run daily:local          # one-time local D1 migration
npm run preview:cloudflare
```

---

## Saving progress with Google (optional)

Sign-in only appears when Firebase config is present; without it, no Firebase code is bundled or loaded. Progress stays local-first in IndexedDB and syncs to Firestore (`users/{uid}`) using the merge rules in `src/lib/sync.ts` (tested in `tests/unit/sync.test.ts`).

### Setup

1. Create a Firebase project, enable **Google** under **Authentication → Sign-in method**, and add your hosting domain under **Authentication → Settings → Authorized domains**.
2. Create a Firestore database and deploy the rules and indexes:
   ```bash
   firebase deploy --only firestore
   ```
3. Register a web app, copy `.env.example` to `.env.local`, fill in the Firebase values and rebuild. These config values are public; access control is enforced by `firestore.rules`.

---

## Handwriting recognition (freehand mode)

### On-device CNN + geometry hybrid

Freehand mode runs 100% on-device using a compact quantized int8 CNN (`src/data/freehand-cnn.bin.gz`) paired with stroke-geometry checks (`src/lib/freehandCnn.ts`, `src/features/practice/lib/freehand.ts`). While the model loads—or if loading fails—the checker transparently falls back to the geometry-only matcher (`src/lib/freehandModel.ts`). With the model loaded, both run on Rust compiled to WebAssembly (`wasm/freehand-kernels`); the browser downloads one of two builds, depending on which SIMD instructions it has.

The CNN is a closed-set classifier covering only Xiě Xiě's 3,502 characters (`src/data/chardata.json.gz`). Adding new characters later requires retraining (`scripts/train-freehand-cnn.py`) or routing them to the geometry fallback.

See [docs/freehand-benchmark.md](docs/freehand-benchmark.md) for benchmark suites (`npm run bench`, `npm run bench:unfinished`, `npm run bench:overfit`), results, and training provenance.

### Optional Google second opinion (off by default)

You can optionally consult Google's handwriting recognizer when the local checker doesn't accept the ink (`src/features/practice/lib/handwriting.ts`, eligibility rules in `src/features/practice/lib/inkCheck.ts`).

> **Privacy and stability notice:** this calls the unofficial, undocumented endpoint used by Google Translate and Google Input Tools (`inputtools.google.com/request?ime=handwriting`). There are no published terms, API keys or availability guarantees—it may change or stop working at any time. Enabling it **sends the learner's handwriting to Google**. On error or timeout, the app falls back to the local verdict.

Each use has its own flag. Set it to `1` in `.env.local` and rebuild:

| Flag | What Google's reading is used for |
|---|---|
| `VITE_GOOGLE_LOOKALIKE` | Naming a wrong character ("That's 大, not this one") as soon as Google and the local checker agree on it |
| `VITE_GOOGLE_RESCUE` | Passing ink the local checker rejects when Google reads it as the right character |

With only `VITE_GOOGLE_LOOKALIKE` on, ink is sent only when the local checker already has a likely look-alike for Google to confirm.

---

## Credits and sources

| Component | Source | Licence |
|---|---|---|
| Words, pinyin and meanings | [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) by MDBG and contributors, with HSK word lists | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) (shared by `words.json`) |
| Character set | 通用规范汉字表 (2013), Level 1, PRC Ministry of Education and State Language Commission, via [shengdoushi/common-standard-chinese-characters-table](https://github.com/shengdoushi/common-standard-chinese-characters-table) | Official standard |
| Primary levels | 欢乐伙伴 character lists from MOE's [Chinese Language teaching resources](https://www.moe.gov.sg/careers/become-teachers/pri-sec-jc-ci/chinese-language-teaching/useful-information-and-resources) | © Ministry of Education, Singapore (reference copies in `docs/sources/`) |
| Pronunciation checks | [Unicode Unihan database](https://www.unicode.org/charts/unihan.html) (`kMandarin`) | [Unicode License](https://www.unicode.org/license.txt) |
| Stroke data | [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) by Shaunak Kishore, via [hanzi-writer-data](https://github.com/chanind/hanzi-writer-data) by David Chanin | [Arphic Public License](https://github.com/skishore/makemeahanzi/blob/master/APL/LICENSE) |
| Freehand CNN weights (`src/data/freehand-cnn.bin.gz`) | Trained with `scripts/train-freehand-cnn.py` on [CASIA-OLHWDB 1.1](https://nlpr.ia.ac.cn/databases/handwriting/Online_database.html) (`Pot1.1Train.zip`, C.-L. Liu et al., ICDAR 2011) and Make Me a Hanzi medians | [CASIA academic / non-commercial agreement](https://nlpr.ia.ac.cn/databases/handwriting/Application_form.html) (check eligibility before commercial use) |
| Stroke drawing and checking | [Hanzi Writer](https://hanziwriter.org) 3.7.3 by David Chanin, patched in `src/vendor/` | MIT |
| App framework | [Vue](https://vuejs.org), [Pinia](https://pinia.vuejs.org), [Vue Router](https://router.vuejs.org), [Vite](https://vite.dev) | MIT |
| Optional sign-in and sync | [Firebase](https://firebase.google.com) JavaScript SDK | Apache 2.0 |
| Optional freehand second opinion | Google's handwriting recognizer (unofficial, undocumented endpoint; nothing bundled) | Google's service; no published terms for this use |

### Note on MOE syllabus editions

The app currently follows the **2015 edition** of 欢乐伙伴 for P1 to P6 ([Chinese](https://www.moe.gov.sg/media/files/primary/f607087e-d909-4581-82ac-9c3867c617ee.pdf), [Higher Chinese](https://www.moe.gov.sg/media/files/primary/e055a4ab-c7f4-42b2-96a1-e2b96a370477.pdf)).
Reference copies of **欢乐伙伴 2.0** for P1 and P2 ([Chinese](https://www.moe.gov.sg/api/media/6c0f68ed-a8bf-471c-9f32-b5ea75831910/2024-Character-List-Primary-One-to-Two-Chinese.pdf), [Higher Chinese](https://www.moe.gov.sg/api/media/394e06b1-f4f3-4e90-adb4-a33efd9e1c5e/2024-Character-List-Primary-One-to-Two-Higher-Chinese.pdf)) are also stored in `docs/sources/`. Because 2.0 introduces some characters earlier (for example, 伞 moves from P2 to P1), the app's primary levels will need updating as the new edition rolls out to higher levels.
