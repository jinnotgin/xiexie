# How the daily is scored

## What players see

Each word gets one of three marks (`markOf` in `src/lib/daily.ts`), and each character a tick or a ring:

| Word | When | Shared as |
|---|---|---|
| Tick | every character is right, however messy | 🟩 |
| Half tick | at least one character is right, or nearly: the word scores 20 or more | 🟨 |
| Cross | nothing close, or skipped | 🟥 |

No number is shown. In user testing on 2 January 2027, people who had written a word correctly with a finger couldn't see why it got 92 and not 100. The scores below still decide what counts as nearly right, and are kept to improve the marking.

## The score behind it

Each character is marked out of 100 on its own, and a word is their average.

| Character | Marks | Example |
|---|---:|---|
| Right | by neatness, usually 65 to 95, and 100 for the very neatest | |
| Probably right: the checker's first choice, but too loose or short of a stroke to pass | 60 | joined-up 接 |
| Near miss: one stroke or one part wrong, or unclear but close in shape | 40 | 大 for 太, 晴 for 睛, 未 for 末 |
| Partly there, or unclear and further off | 20 | left side only, 眼 for 睛 |
| Blank or unrelated | 0 | 流 for 旅 |

A word is right when every character is, however low its score: the score never decides it. A word that isn't right stops at 79, so that copies of the app that haven't updated, which take 80 as right, don't show it as right. Rounds from 31 December 2026 and 1 January 2027, and any from early on 2 January, were scored by older rules and keep those scores.

Joined-up writing passes on a looser fit than the rest when the checker's first choice is the right character and the completeness model agrees it is finished (`Verdict.finished`). Writing with nearly every stroke apart doesn't: one short is more likely a stroke left out.

## The level and the secret word

The five words are worth 1 to 5 points, easiest first, and the secret one 6. A word with a tick gets all its points, and one with a half tick a third of them. Reaching Primary 2 to 6 takes 1, 3, 6, 10 and 15 points, and going beyond takes 21, which is all six right. Neatness changes nothing here, and the dot on the bar always sits in the middle of its level.

Players are compared by the same points, stretched to 600 (`levelPoints`, kept as `scores.points`). Rounds sent before this rule have their six scores added up there instead, also out of 600.

The secret word opens once every one of the five has at least one right character. Partly right characters, such as 干 for 杆, earn marks but don't count as right.

## Who works out what

- **The app** decides which characters are right (`mark.ts`) and what each earns (`src/features/practice/lib/daily/`).
- **The server** holds those marks to what the ink allows (`marksFor`), works out the scores and the level's points, and saves them. A wrong character can't claim more than 60, or 40 when the ink is hardly the character. A right one can have any mark. It also saves which words and which characters were right (`scores.correct`, `scores.chars`). Where that is missing, in older rounds, the score tells (`rightOf`).
- With marks sent, the server only checks that the ink isn't far from the character (`passesCloseness`), to stay within Cloudflare's 10 ms of CPU.
- An app that hasn't updated either sends right characters as 80 and up, or sends no marks. Without marks, its right characters get 80 and up, by how closely the ink matches, and its wrong ones nothing. So its right writing scores higher than the same writing in an updated app.

## Neatness

`neatness.ts` uses one number: how far the ink's shape is from the printed character, as the checker measures it (`Verdict.geom`). The mark is 96.5 less 184 for each unit of that distance, a line fitted to about 360 right CASIA characters marked by blind LLM judges. No person has checked the judges' marks. They never gave handwriting 100, so closer than 0.06 the marks rise faster, to 100 at 0.04: a little neater than the best of 53 phone characters.

That averages over the whole character, so `strokeShape.ts` looks for one long, straight stroke that is plainly bent and takes up to 10 marks off. The judges took about 5. Its limits were set by eye around a single 脑. On CASIA it touches 5% of casual samples, 2% of cursive and 13% of 64 neat ones, and it misses more than half of straight strokes redrawn as an S.

The distance from print also places ink the checker can't read as anything (`partCredit.ts`). When it reads another character clearly, the strokes the two share decide instead, because neat print of a wrong character can be close in shape too: 流 for 旅.

## Writing that is kept

A round's ink, marks and scores are kept in the `ink` table for 90 days to improve the marking, up to 200 rounds a day. It has no player id. It is stored in the order rounds arrive, and its scores also appear in `scores`, so someone with the whole database could often match the two. Treat it as personal data, and don't copy it into this public repository.

Separately, someone signed in has a small copy of the daily in their own Firestore document (`daily` in `src/lib/sync.ts`), so that home looks the same on all their devices: the past week's levels and that day's writing. Each sync cuts it down to just that, so the writing goes the next time they open the app on a later day.
