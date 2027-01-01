# How the daily is scored

Each character is marked out of 100 on its own, and a word is their average.

| Character | Marks | Example |
|---|---:|---|
| Right | 80, and up to 20 for neatness | |
| Probably right: the checker's first choice, but too loose to pass | 60 | joined-up 接 |
| Near miss: one stroke or one part wrong | 40 | 大 for 太, 晴 for 睛, 未 for 末 |
| Partly there | 20 | left side only, 眼 for 睛 |
| Blank or unrelated | 0 | 流 for 旅 |

A word is right from 80, and one with a wrong character stops at 79. Only right words count towards the level. These rules apply from `MARKS_FROM` in `src/lib/daily.ts`. Earlier days keep theirs: right above 50, and nothing for a wrong character.

## Who works out what

- **The app** decides which characters are right (`mark.ts`) and what each earns (`src/features/practice/lib/daily/`).
- **The server** holds those marks to what the ink allows (`marksFor`), adds them up and saves them. A wrong character can't claim more than 60, or 40 when the ink is hardly the character. A right one gets 80 to 100.
- With marks sent, the server only checks that the ink isn't far from the character (`passesCloseness`), to stay within Cloudflare's 10 ms of CPU.
- An app that hasn't updated sends no marks. Its right characters get 80 and up, by how closely the ink matches, and its wrong ones nothing.

## Neatness

`neatness.ts` is a small linear model fitted on CASIA's real handwriting with neat, casual and readable cursive as equals. Its weights are in `src/data/daily-neatness.json`. Shape decides most of it, and the recognition network may move it by -20 to +5 on the model's 51 to 100 scale.

That averages over the whole character, so `strokeShape.ts` looks for one long, straight stroke that is plainly bent and takes the neatness off. Its limits were set by eye around a single 脑. On CASIA it touches 5% of casual samples, 2% of cursive and 13% of 64 neat ones, and it misses more than half of straight strokes redrawn as an S.

"Probably right" on a looser fit (`LOOSE_FIT`) also rests on a single sample, a 旅.

## Writing that is kept

A round's ink, marks and scores are kept in the `ink` table for 90 days to improve the marking, up to 200 rounds a day. It has no player id. It is stored in the order rounds arrive, and its scores also appear in `scores`, so someone with the whole database could often match the two. Treat it as personal data, and don't copy it into this public repository.
