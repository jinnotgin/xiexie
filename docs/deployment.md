# Deployment

The same app runs at two addresses. Cloudflare also runs the daily (听写) for both.

| | xiexie.web.app | xiexie.itsjin.com |
|---|---|---|
| Host | Firebase Hosting | Cloudflare Pages (project `xiexie`) |
| The app: screens and code | Firebase | Cloudflare |
| Big files: stroke data, handwriting model, brush font | Cloudflare, or Firebase's own copy if that fails | Cloudflare |
| The daily: words, scoring, results | Cloudflare | Cloudflare |
| Sign-in and synced progress | Firebase | Firebase |

xiexie.web.app stays because people have it installed, and guests' progress is saved in the browser for that address
only. Never redirect it: a guest would lose their progress.

## Why it is split this way

- **Cost.** Cloudflare doesn't charge for static files. Firebase Hosting gives 360 MB a day before it charges or stops,
  and a first visit is about 11 MB, nearly all of it the three big files.
- **The daily needs a server and a database.** It is a Pages Function (`functions/api/daily.ts`) over D1
  (`migrations/`). Firebase Hosting can't run it, so xiexie.web.app calls it across addresses.
- **xiexie.itsjin.com, not the pages.dev address.** Installed copies remember the address they were built with, and our
  own domain can be pointed somewhere else later.

Cloudflare's free plan covers 100,000 server requests and 5 million database rows read a day, and allows 10 ms of CPU per
request. Past that the daily stops until the next day (00:00 UTC) and nothing is billed.

## How xiexie.web.app finds Cloudflare

`npm run build:firebase` builds to `dist-firebase/` with `VITE_CLOUDFLARE_HOST` set to `https://xiexie.itsjin.com`. That
address is used by:

- `src/lib/hosted.ts` and `src/sw.js` for the big files. If Cloudflare fails, or hasn't started answering in 5 seconds,
  they use Firebase's copy.
- `src/features/daily/stores/daily.ts` for `/api/daily`.

The server only answers other addresses listed in `DAILY_ORIGINS` (`wrangler.jsonc`), matched exactly. Keep the daily's
requests simple (plain text, no custom headers): the server doesn't answer the permission check browsers make otherwise.

If the daily can't be reached, home opens on Practice and the Daily tab offers to try again. If the server has no
words, the Daily tab is hidden.

## Pages and 404s

Both hosts send `index.html` for the app's own pages only. Anything else gets `public/404.html` with a 404: one file that
needs nothing from the app. A new page goes in `src/app/router.ts`, `firebase.json` and `public/_redirects`; a test checks
that the three agree.

A missing file in `/assets/` must never be answered with `index.html`, or be kept by the browser for long: for a moment after a
deploy, some servers have the new page but not yet its files.

## Settings

| What | Where |
|---|---|
| Firebase and analytics keys | `.env.local`, not in git. **Without it the build has no sign-in.** |
| Firebase project | `.firebaserc`, not in git |
| `DAILY_SEED`, which decides the daily's words | Cloudflare secret (production), with a copy in `.dev.vars`, not in git |
| Databases, `DAILY_ORIGINS`, `DAILY_MIN_PLAYERS` | `wrangler.jsonc`: top level for previews and this machine, `env.production` for the real one |
| Addresses allowed to sign in | Firebase console, Authentication, Settings, Authorized domains |

Git worktrees don't get the files that aren't in git. Copy them in, or build from the main checkout.

Don't change the production `DAILY_SEED` after launch: it changes every day not yet opened, and words can come round
again early.

## First launch

Once only, in this order:

1. Set `FIRST_DAY` in `src/lib/daily.ts` to the launch day. It is 听写 #1.
2. Apply the database migrations (below).
3. Deploy Cloudflare.
4. In the Cloudflare dashboard, add the custom domain `xiexie.itsjin.com` to the Pages project `xiexie`.
5. Add `xiexie.itsjin.com` to Firebase's authorized domains.
6. Run the checks below, then deploy Firebase.

## Every release

Always Cloudflare first: it has to have the new files before xiexie.web.app asks for them.

```bash
npm test && npm run lint

# only if migrations/ changed
npx wrangler d1 migrations apply DB --remote --env production

npm run deploy:cloudflare
firebase deploy --only hosting       # runs npm run build:firebase itself
```

Migrations run before the new server, so each one has to work with the old server too.

Copies already open or installed keep calling the server until they next update, so it has to keep accepting what the
last version sends.

### Check it

Look at the words, but don't play a round to test: it would count in everyone's comparison.

```bash
# expect 200, and access-control-allow-origin: https://xiexie.web.app
curl -sD - -H 'Origin: https://xiexie.web.app' https://xiexie.itsjin.com/api/daily

# the commit that is live
curl -s https://xiexie.web.app | grep -o 'build-commit" content="[^"]*'
```

Then open both addresses, once fresh and once as an installed copy, and check sign-in.

## Test before a release

Previews use their own database, a public seed, and compare players from 5 rounds.

**Cloudflare preview:** each branch gets `https://<branch>.xiexie-7sh.pages.dev`.

```bash
npm run build
npx wrangler pages deploy --branch <branch>
# only if migrations/ changed
npx wrangler d1 migrations apply DB --remote
```

**Firebase preview channel**, to test xiexie.web.app's build against the preview server:

```bash
export VITE_CLOUDFLARE_HOST=https://<branch>.xiexie-7sh.pages.dev
firebase hosting:channel:deploy <name>
unset VITE_CLOUDFLARE_HOST           # or the next real deploy would use the preview server
```

It prints an address like `https://xiexie--<name>-<code>.web.app`. Add that to the top-level `DAILY_ORIGINS` in
`wrangler.jsonc`, separated by a space, and deploy the Cloudflare preview again. Until then the daily says it needs a
connection. The address stays the same while the channel exists.

**On this machine:** `npm run build`, `npm run daily:local` once, then `npm run preview:cloudflare`.

### When the daily can't reach its server

The app tries up to three times, then shows "Couldn't send your words" with Try again. In PostHog:

- **Error tracking:** `Daily send failed: ...` or `Daily load failed: ...`, once the app gives up.
- **Events:** `daily_request_failed` for each try that failed, `daily_sent` with how many tries a round took.
- **What to look for:** `code` 1102 means the server ran out of CPU, which the paid plan fixes. On xiexie.web.app the browser
  hides that page, so it shows as `reason` "blocked" with `status` 0; compare with exceeded CPU in the Cloudflare dashboard.

Rounds failing with no connection are events only, and arrive if the app is still open when the connection returns.

## Roll back

- **xiexie.web.app:** Firebase console, Hosting, release history, roll back. People get it the next time they open the app
  online.
- **xiexie.itsjin.com and the server:** Cloudflare dashboard, Pages project `xiexie`, Deployments, roll back.
- **Only the daily is broken:** fix or roll back the server. Practice doesn't need it.

Leave the database alone: older versions ignore what they don't know, and rounds can't be got back.
