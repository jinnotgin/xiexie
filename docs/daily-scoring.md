# How the daily is scored

Each character is marked out of 100 on its own, and a word is their average.

| Character | Marks | Example |
|---|---:|---|
| Right | by neatness, usually 65 to 95, and 100 for the very neatest | |
| Probably right: the checker's first choice, but too loose or short of a stroke to pass | 60 | joined-up 接 |
| Near miss: one stroke or one part wrong, or unclear but close in shape | 40 | 大 for 太, 晴 for 睛, 未 for 末 |
| Partly there, or unclear and further off | 20 | left side only, 眼 for 睛 |
| Blank or unrelated | 0 | 流 for 旅 |

A word is right when every character is, however low its score: the score never decides it. Right words count towards the level and open the secret one. A word that isn't right stops at 79, so that copies of the app that haven't updated, which take 80 as right, don't show it as right. These rules apply from `MARKS_FROM` in `src/lib/daily.ts`. Earlier days keep theirs: right above 50, and nothing for a wrong character.

Joined-up writing passes on a looser fit than the rest when the checker's first choice is the right character and the completeness model agrees it is finished (`Verdict.finished`). Writing with nearly every stroke apart doesn't: one short is more likely a stroke left out.

## Who works out what

- **The app** decides which characters are right (`mark.ts`) and what each earns (`src/features/practice/lib/daily/`).
- **The server** holds those marks to what the ink allows (`marksFor`), adds them up and saves them. A wrong character can't claim more than 60, or 40 when the ink is hardly the character. A right one can have any mark. It also saves which words were right (`scores.correct`). Where that is missing, in older rounds, the score tells (`rightOf`).
- With marks sent, the server only checks that the ink isn't far from the character (`passesCloseness`), to stay within Cloudflare's 10 ms of CPU.
- An app that hasn't updated either sends right characters as 80 and up, or sends no marks. Without marks, its right characters get 80 and up, by how closely the ink matches, and its wrong ones nothing. So its right writing scores higher than the same writing in an updated app.

## Neatness

`neatness.ts` uses one number: how far the ink's shape is from the printed character, as the checker measures it (`Verdict.geom`). The mark is 96.5 less 184 for each unit of that distance, a line fitted to about 360 right CASIA characters marked by blind LLM judges. No person has checked the judges' marks. They never gave handwriting 100, so closer than 0.06 the marks rise faster, to 100 at 0.04: a little neater than the best of 53 phone characters.

That averages over the whole character, so `strokeShape.ts` looks for one long, straight stroke that is plainly bent and takes up to 10 marks off. The judges took about 5. Its limits were set by eye around a single 脑. On CASIA it touches 5% of casual samples, 2% of cursive and 13% of 64 neat ones, and it misses more than half of straight strokes redrawn as an S.

The distance from print also places ink the checker can't read as anything (`partCredit.ts`). When it reads another character clearly, the strokes the two share decide instead, because neat print of a wrong character can be close in shape too: 流 for 旅.

## Writing that is kept

A round's ink, marks and scores are kept in the `ink` table for 90 days to improve the marking, up to 200 rounds a day. It has no player id. It is stored in the order rounds arrive, and its scores also appear in `scores`, so someone with the whole database could often match the two. Treat it as personal data, and don't copy it into this public repository.
