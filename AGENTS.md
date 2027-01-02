# Agent guidelines

## Git commits

- Follow the commit message format `(<type>): <summary>` — for example:
  - `(feat): ...`
  - `(fix): ...`
  - `(refactor): ...`
  - `(docs): ...`
  - `(chore): ...`
  - `(test): ...`
  An optional area scope right after the type (such as `(feat)freehand: ...`) is also fine when narrowing to one subsystem.
- Always include a `Co-Authored-By:` trailer stating the AI model used for the commit, for example:
  - `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`
  - `Co-Authored-By: Gemini Neon <noreply@google.com>`

## Checks and hygiene

- Before committing, run `npm test`, `npx vue-tsc --noEmit`, and `npx eslint` on the files you touch.
- For changes to the freehand-mode matcher, run `npm run bench`, `npm run bench:unfinished`, and `npm run bench:overfit`. Never commit raw CASIA data or files from `~/.cache/xiexie/`.
- Do not deploy live (`xiexie.web.app`) without explicit user confirmation; use Firebase Hosting preview channels for feature branches.
