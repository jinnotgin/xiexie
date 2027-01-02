import { defineStore } from "pinia";
import { reactive, ref } from "vue";
import type { Grade, Meta, ProgressRec, SyncState, Word } from "../types";
import { WORDS, wordsIn } from "../data/words";
import { Store } from "../lib/storage";
import { loadCharData } from "../lib/chardata";
import { loadBrushFont } from "../lib/brushFont";
import { loadFreehandModel } from "../lib/freehandModel";
import { DEFAULT_META, addWritten, applyWritten, fromPractice, migrateLevels, missedProgress, nextProgress, reviewQueue, statusOf } from "../lib/srs";
import { freshSync, type Pull } from "../lib/sync";
import type { Growth } from "../lib/world";
import { trackError } from "../lib/analytics";

/** How long to wait for the brush font once everything else is ready. */
const FONT_WAIT_MS = 10000;

/** The learner's saved state: per-word progress plus the profile (streak, settings). */
export const useProgressStore = defineStore("progress", () => {
  const status = ref<"loading" | "ready" | "error">("loading");
  /** Stroke-data download progress, 0–1, or null while unpacking or when the size is unknown. */
  const loaded = ref<number | null>(0);
  const persistent = ref(false);
  const progress = reactive(new Map<string, ProgressRec>());
  const meta = reactive<Meta>({ ...DEFAULT_META });
  /** Bumped on every local change, so the account store knows there is something to sync. */
  const rev = ref(0);

  const statusOfWord = (id: string) => statusOf(progress, id);
  /** Words to review from every level, longest overdue first. */
  const due = () => reviewQueue(WORDS, progress);
  /** How far along a level is: what colours in the ink world (see lib/world.ts). */
  function growth(level = meta.levels[0]): Growth {
    const words = wordsIn(level);
    let written = 0, mastered = 0;
    for (const w of words) {
      const s = statusOf(progress, w.id);
      if (s !== "new") written++;
      if (s === "mastered") mastered++;
    }
    return { level, total: words.length, written, mastered };
  }
  /** Words mastered across every level. */
  const mastered = () => WORDS.filter(w => statusOf(progress, w.id) === "mastered").length;
  const sync = () => meta.sync!;
  /** Whether any word was ever practised. Words only missed in the daily have a record too. */
  const practised = () => [...progress.values()].some(p => p.seen);
  const isEmpty = () => !practised() && !meta.written;

  async function init() {
    const font = loadBrushFont();
    try { await loadCharData(undefined, f => { loaded.value = f; }); }
    catch (e) { status.value = "error"; return; }
    await Store.init();
    persistent.value = Store.persistent;
    Store.onWriteError = e => { persistent.value = false; trackError(e); };
    await load();
    // Nothing opens in a stand-in font, but a stuck download can't hold the app back for good.
    await Promise.race([font, new Promise(done => setTimeout(done, FONT_WAIT_MS))]);
    status.value = "ready";
    void loadFreehandModel();
  }

  /** Replaces the whole profile, so nothing from the old one (like this week's count) lingers. */
  function replaceMeta(next: Partial<Meta>) {
    for (const k of Object.keys(meta)) delete (meta as Record<string, unknown>)[k];
    Object.assign(meta, DEFAULT_META, { levels: [...DEFAULT_META.levels] }, next);
  }

  /** (Re)reads everything from IndexedDB, e.g. after another tab signed in or out. */
  async function load() {
    const recs = await Store.allProgress();
    const saved: Partial<Meta> & { relaxed?: boolean } | null = await Store.getMeta();
    progress.clear();
    recs.forEach(p => progress.set(p.id, p));
    // Freehand is only the default for someone new: whoever has practised keeps the mode they had, even if it was
    // never saved, which meant stroke by stroke.
    replaceMeta({ ...saved, freehand: practised() || saved?.warmedUp ? !!(saved?.freehand ?? saved?.relaxed) : true });
    delete (meta as Partial<Meta> & { relaxed?: boolean }).relaxed; // freehand's name until January 2027, still on devices not opened since
    delete (meta as Partial<Meta> & { id?: string }).id;
    delete (meta as Partial<Meta> & { tracing?: boolean }).tracing; // retired setting
    delete (meta as Partial<Meta> & { xp?: number }).xp;            // retired XP counter
    meta.levels = migrateLevels(meta.levels).slice(0, 1); // one level at a time
    // Progress from before sign-in existed counts as this device's own contribution.
    if (!meta.sync) meta.sync = freshSync({ written: meta.written });
  }

  const saveMeta = () => Store.putMeta(meta);
  const changed = () => { rev.value++; };

  async function setLevel(id: string) {
    meta.levels = [id];
    sync().settingsAt = Date.now();
    await saveMeta(); changed();
  }
  // Picking a mode is a choice made, so the default no longer applies (see load).
  async function setStrict(v: boolean) {
    meta.freehand = !v;
    meta.warmedUp = true;
    sync().settingsAt = Date.now();
    await saveMeta(); changed();
  }

  async function record(word: Word, grade: Grade) {
    // All in-memory changes happen before the first await, so a sync landing mid-way can't drop any.
    const p = nextProgress(progress.get(word.id), word.id, grade);
    progress.set(p.id, p);
    applyWritten(meta, word);
    addWritten(sync().own, word.w.length);
    await Store.putProgress(p);
    await saveMeta(); changed();
  }

  /** Counts characters written in the daily towards the streak and this week, without touching any word's progress. */
  async function countDaily(chars: string) {
    applyWritten(meta, { w: chars });
    addWritten(sync().own, chars.length);
    await saveMeta(); changed();
  }

  /**
   * Starts someone who has never practised, or chosen anything, at the level their daily reached. It isn't their own
   * choice, so it doesn't count as one when syncing: a level picked on another device still wins.
   */
  async function suggestLevel(id: string) {
    if (practised() || meta.warmedUp || sync().settingsAt) return;
    meta.levels = [id];
    await saveMeta(); changed();
  }
  /** Puts words got wrong in the daily first in line for review. */
  async function recordMissed(words: Word[]) {
    const recs = words.map(w => missedProgress(progress.get(w.id), w.id));
    recs.forEach(p => progress.set(p.id, p));
    await Store.putAllProgress(recs);
    changed();
  }

  /** Whether anything was practised since `from`. */
  const practisedSince = (from: number) => [...progress.values()].some(p => fromPractice(p) && (p.updatedAt ?? 0) >= from);

  /** Clears everything on this device and starts a fresh, unlinked profile (a new cloud counter id too). */
  async function wipe(link: Pick<SyncState, "uid" | "epoch"> = { uid: null, epoch: null }) {
    await Store.reset();
    progress.clear();
    replaceMeta({ sync: { ...freshSync(), ...link } });
    await saveMeta(); changed();
  }

  /** Takes in what a sync brought down from the cloud (see pullChanges in lib/sync.ts). */
  async function applyPull(pull: Pull) {
    pull.save.forEach(p => progress.set(p.id, p));
    Object.assign(meta, pull.meta);
    Object.assign(sync(), pull.sync);
    await Store.putAllProgress(pull.save);
    await saveMeta();
  }

  /** Links this device to an account (or unlinks it with uid null) without touching its progress. */
  async function setLink(uid: string | null, epoch: string | null) {
    Object.assign(sync(), { uid, epoch });
    await saveMeta();
  }

  return {
    status, loaded, persistent, progress, meta, rev, statusOf: statusOfWord, due, growth, mastered, sync, isEmpty,
    init, load, setLevel, setStrict, record, countDaily, recordMissed, suggestLevel, practisedSince, wipe, applyPull, setLink,
  };
});
