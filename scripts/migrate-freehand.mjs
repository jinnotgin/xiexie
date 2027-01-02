// TEMPORARY, with src/lib/legacyFreehand.ts: renames settings.relaxed to settings.freehand in every Firestore users/{uid}.
// docs/deployment.md says when to run each step. Only counts unless given --apply:
//   node scripts/migrate-freehand.mjs --project <id> [--apply]              copy relaxed to freehand, keeping both
//   node scripts/migrate-freehand.mjs --project <id> --drop-old [--apply]   delete relaxed
// Signs in as gcloud's account, or with FIRESTORE_TOKEN. FIRESTORE_EMULATOR_HOST tries it on an emulator instead.
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";

const { values: { project, apply, "drop-old": dropOld } } = parseArgs({
  options: { project: { type: "string" }, apply: { type: "boolean", default: false }, "drop-old": { type: "boolean", default: false } },
});
if (!project) { console.error("Name the Firebase project: --project <id>"); process.exit(1); }

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const token = emulator ? "owner"
  : process.env.FIRESTORE_TOKEN ?? execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8" }).trim();
const docs = `${emulator ? `http://${emulator}` : "https://firestore.googleapis.com"}/v1/projects/${project}/databases/(default)/documents`;

async function call(url, body) {
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Firestore answered ${res.status}: ${await res.text()}`);
  return res.json();
}

/** The write one document needs, or null. Any change made since it was read makes the write fail, not overwrite. */
function writeFor({ name, updateTime, fields }) {
  const settings = fields?.settings?.mapValue?.fields ?? {};
  const was = settings.relaxed?.booleanValue, now = settings.freehand?.booleanValue;
  if (!("relaxed" in settings)) return null;
  // Copying: where they differ, an older version saved last. Dropping: only current versions save, so freehand is right.
  const freehand = dropOld ? now ?? was : was ?? now;
  if (!dropOld && freehand === now) return null;
  const set = freehand !== undefined && freehand !== now;
  return {
    update: { name, fields: set ? { settings: { mapValue: { fields: { freehand: { booleanValue: freehand } } } } } : {} },
    updateMask: { fieldPaths: [...(set ? ["settings.freehand"] : []), ...(dropOld ? ["settings.relaxed"] : [])] },
    currentDocument: { updateTime },
  };
}

let seen = 0, needed = 0, written = 0, failed = 0, pageToken = "";
do {
  // Only the settings are read, never anyone's progress.
  const page = await call(`${docs}/users?${new URLSearchParams({ pageSize: "300", "mask.fieldPaths": "settings", pageToken })}`);
  const found = page.documents ?? [], writes = found.map(writeFor).filter(Boolean);
  seen += found.length; needed += writes.length;
  if (apply && writes.length) {
    const { status } = await call(`${docs}:batchWrite`, { writes });
    for (const s of status) if (s.code) { failed++; console.error(`Not changed: ${s.message}`); } else written++;
  }
  pageToken = page.nextPageToken ?? "";
} while (pageToken);

console.log(`${seen} accounts, ${needed} to change, ${apply ? `${written} changed, ${failed} not` : "nothing changed (add --apply)"}.`);
if (failed) { console.error("Those changed while this ran. Run it again."); process.exit(1); }
