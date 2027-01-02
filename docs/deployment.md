# Deployment

Xiě Xiě runs at two addresses, with Cloudflare serving the daily (听写) backend for both:

| Responsibility | `xiexie.web.app` | `xiexie.itsjin.com` |
|---|---|---|
| **Host** | Firebase Hosting | Cloudflare Pages (project `xiexie`) |
| **App shell and JS/CSS** | Firebase | Cloudflare |
| **Large assets** (stroke data, handwriting model, brush font) | Cloudflare (falls back to Firebase's copy) | Cloudflare |
| **Daily** (words, scoring, results) | Cloudflare | Cloudflare |
| **Sign-in and synced progress** | Firebase | Firebase |

> **Never redirect `xiexie.web.app`.** Existing users have it installed, and guest progress lives in browser storage scoped to that origin. Redirecting would wipe guests' local progress.

---

## Architecture

### Why two hosts

- **Bandwidth cost:** Cloudflare Pages does not charge for static bandwidth. Firebase Hosting allows 360 MB/day before it charges or stops, and a first visit transfers ~11 MB—almost all of it the three large assets.
- **Server and database for the daily:** the daily runs as a Cloudflare Pages Function (`functions/api/daily.ts`) over D1 (`migrations/`). Firebase Hosting cannot run it, so `xiexie.web.app` calls Cloudflare cross-origin.
- **Custom domain over `pages.dev`:** installed PWAs remember the origin they were built against, and `xiexie.itsjin.com` can be re-pointed later if needed.

Cloudflare's free tier includes **100,000 requests/day**, **5 million D1 row reads/day**, and **10 ms CPU/request**. Exceeding a limit pauses the daily until 00:00 UTC without incurring charges.

### Cross-origin wiring

`npm run build:firebase` builds to `dist-firebase/` with `VITE_CLOUDFLARE_HOST=https://xiexie.itsjin.com`. That causes `xiexie.web.app` to fetch large assets from Cloudflare with automatic fallback to Firebase's copy (`src/lib/hosted.ts`, `src/sw.js`) and send `/api/daily` requests to Cloudflare (`src/features/daily/stores/daily.ts`).

The daily server only sends CORS headers for exact origin matches in `DAILY_ORIGINS` (`wrangler.jsonc`) and does not handle `OPTIONS` preflight requests, so keep `/api/daily` requests CORS-simple (`functions/api/daily.ts`).

### Routing, 404s and `/assets/` caching

Both hosts serve `index.html` **only** for the app's known routes; everything else returns standalone `public/404.html` with HTTP 404. When adding a route, update all three of `src/app/router.ts`, `firebase.json`, and `public/_redirects` (enforced by `tests/unit/hosting.test.ts`).

Missing files under `/assets/` must **never** fall back to `index.html` or be cached for long, because clients can briefly hit edge nodes during a rollout before new hashed assets propagate (see `firebase.json` and `public/_headers`).

---

## Configuration and secrets

| Setting | Location | Notes |
|---|---|---|
| Firebase & PostHog keys | `.env.local` (not in git) | **Without this file, the build ships without sign-in.** |
| Firebase project alias | `.firebaserc` (not in git) | Used by Firebase CLI commands. |
| `DAILY_SEED` (daily word seed) | Cloudflare production secret + `.dev.vars` locally (not in git) | **Never change in production after launch:** it reshuffles all unplayed future days and can repeat words early. |
| D1 bindings, `DAILY_ORIGINS`, `DAILY_MIN_PLAYERS` | `wrangler.jsonc` | Top-level block = local dev & previews; `env.production` = production. |
| Authorized sign-in domains | Firebase Console → Authentication → Settings → Authorized domains | Must include every domain where Google sign-in is used. |

> **Git worktrees:** untracked files (`.env.local`, `.firebaserc`, `.dev.vars`) are not copied into new worktrees. Copy them in or run release builds from the main checkout.

---

## Test before a release

Preview deployments use their own D1 database, a public seed (`"local"`), and a 5-round minimum for comparisons.

### 1. Local preview

```bash
npm run build
npm run daily:local          # one-time local D1 migration
npm run preview:cloudflare
```

### 2. Cloudflare Pages preview

Each branch deploys to `https://<branch>.xiexie-7sh.pages.dev`:

```bash
npm run build
npx wrangler pages deploy --branch <branch>

# only if migrations/ changed
npx wrangler d1 migrations apply DB --remote
```

### 3. Firebase preview channel (against the Cloudflare preview)

```bash
export VITE_CLOUDFLARE_HOST=https://<branch>.xiexie-7sh.pages.dev
firebase hosting:channel:deploy <name>
unset VITE_CLOUDFLARE_HOST   # required so the next production deploy doesn't point at preview
```

Firebase prints a channel URL such as `https://xiexie--<name>-<code>.web.app` (stable while the channel exists). Append it to top-level `DAILY_ORIGINS` in `wrangler.jsonc` (space-separated) and redeploy the Cloudflare preview—until you do, the daily will report that it needs a connection.

---

## Every release

**When the daily's scoring rules change,** they apply to every round sent after the release. Saved scores aren't changed, so for up to 30 days the comparison with other players can mix both.

**Always deploy Cloudflare before Firebase** so new assets and API changes are live before `xiexie.web.app` requests them.

```bash
npm test && npm run lint

# only if migrations/ changed
npx wrangler d1 migrations apply DB --remote --env production

npm run deploy:cloudflare
firebase deploy --only hosting       # runs npm run build:firebase automatically
```

### Compatibility rules

- **Database migrations** run before the new server deploys, so every migration must remain compatible with the currently running server.
- **Older clients** (open tabs and installed PWAs) continue calling the API until they update, so the server must keep accepting payloads from the previous version.

### Temporary: `relaxed` is becoming `freehand`

The writing mode was saved as `relaxed` until January 2027. `src/lib/legacyFreehand.ts` reads either name and saves both, so releasing needs no data change, older open copies keep working, and a rollback loses nothing. Firestore's rules and indexes don't mention the field.

To remove the old name later, once PostHog shows hardly any `practice_relaxed_check` events (only older versions send them):

1. Copy the old name to the new one in every account. Without `--apply` the script only counts.
   ```bash
   gcloud auth login            # an account that can edit the Firebase project
   node scripts/migrate-freehand.mjs --project <id>
   node scripts/migrate-freehand.mjs --project <id> --apply
   ```
2. Release a version without `legacyFreehand.ts`. Never run step 1 again after this: the old name is out of date from here on.
3. Delete the old name, after a dry run without `--apply`:
   ```bash
   node scripts/migrate-freehand.mjs --project <id> --drop-old --apply
   ```

The script can't reach progress saved on a device. Anyone who practised before the rename and hasn't opened the app since would be put in stroke by stroke by step 2, so leave it a few months, or keep reading the old name in `src/stores/progress.ts` for longer.

**PostHog:** `practice_relaxed_check` and `practice_relaxed_stall` are now `practice_freehand_check` and `practice_freehand_stall`, and the `mode` property says `freehand` instead of `relaxed`. Past events keep their old names, so saved insights need both.

### Post-release verification

Check the response and live commit without playing a round on production (a test round would pollute everyone's comparison pool):

```bash
# Expect HTTP 200 and: access-control-allow-origin: https://xiexie.web.app
curl -sD - -H 'Origin: https://xiexie.web.app' https://xiexie.itsjin.com/api/daily

# Confirm the live build commit
curl -s https://xiexie.web.app | grep -o 'build-commit" content="[^"]*'
```

Then open both `xiexie.web.app` and `xiexie.itsjin.com`—once in a fresh browser tab and once as an installed PWA—and verify Google sign-in.

---

## Troubleshooting the daily

When daily requests fail after retries, check **PostHog**:

- **Error tracking:** `Daily send failed: ...` / `Daily load failed: ...` (logged once retries are exhausted).
- **Events:** `daily_request_failed` (per failed attempt) and `daily_sent` (includes attempt count). Offline failures are logged as events only and flush if the app remains open when connectivity returns.
- **CPU limit (`code` 1102):** means the Cloudflare Worker exceeded the free-tier 10 ms CPU budget (fixed by upgrading to the paid plan). On `xiexie.web.app`, the browser hides Cloudflare's error page behind a CORS failure, so it appears in PostHog as `reason: "blocked"` with `status: 0`—cross-check against exceeded-CPU metrics in the Cloudflare dashboard.

---

## Roll back

- **`xiexie.web.app`:** Firebase Console → Hosting → Release history → roll back. Users receive the previous build the next time they open the app online.
- **`xiexie.itsjin.com` and the daily server:** Cloudflare Dashboard → Pages → `xiexie` → Deployments → roll back.
- **Daily-only breakage:** roll back or fix the Cloudflare server; Practice continues working independently.
- **Stored writing:** the `ink` table holds rounds for 90 days, without player ids. To stop keeping it, set `MAX_INK_ROUNDS` in `functions/api/daily.ts` to 0 and deploy.
- **Database:** leave D1 untouched—older server versions ignore unknown columns/tables, and deleted rounds cannot be recovered.

---

## First-time setup (reference)

Run once when bootstrapping from scratch, in this order:

1. Set `FIRST_DAY` in `src/lib/daily.ts` to the launch date (听写 #1).
2. Apply production D1 migrations (`npx wrangler d1 migrations apply DB --remote --env production`).
3. Deploy Cloudflare (`npm run deploy:cloudflare`).
4. In the Cloudflare dashboard, attach the custom domain `xiexie.itsjin.com` to the `xiexie` Pages project.
5. Add `xiexie.itsjin.com` to Firebase Authentication's **Authorized domains**.
6. Run the [post-release verification](#post-release-verification) checks, then deploy Firebase (`firebase deploy --only hosting`).
