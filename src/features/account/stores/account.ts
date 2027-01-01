import { defineStore } from "pinia";
import { identify, track } from "../../../lib/analytics";
import { computed, ref, shallowRef, watch } from "vue";
import { useProgressStore } from "../../../stores/progress";
import { cloudEnabled, loadCloud, signInUnsupported, type Cloud, type CloudUser } from "../lib/cloud";
import {
  type DailyCopy, applyPatch, emptyCloud, linkAction, newId, pullChanges, pushPatch, summarizeCloud, summarizeLocal,
} from "../../../lib/sync";

export type Choice = "merge" | "account" | "cancel";
/** The daily's side of a sync. `src/app/App.vue` passes its store in: one feature doesn't import another. */
export interface DailySide {
  readonly rev: number;   // goes up when there may be something to sync
  copyFor(uid: string): Promise<{ copy: DailyCopy; today: string } | null>;
  take(uid: string, copy: DailyCopy | null): Promise<void>;
  forgetWeek(): void;
}
export interface Conflict { device: { words: number }; account: { words: number } }

/**
 * Optional Google sign-in. When signed in, this device's progress (still kept in IndexedDB)
 * is synced with users/{uid} in Firestore: after each word, when the tab is hidden or shown
 * again, and when the connection comes back. Merge rules are in lib/sync.ts.
 */
export const useAccountStore = defineStore("account", () => {
  const learner = useProgressStore();
  const daily = shallowRef<DailySide>();
  const user = ref<CloudUser | null>(null);
  const state = ref<"idle" | "busy" | "synced" | "offline" | "error">("idle");
  const conflict = ref<Conflict | null>(null);
  /** Sign-in failed in a way that means it can't work in this browser (see signInUnsupported). */
  const unsupported = ref(false);

  let cloud: Cloud | null = null;
  let connecting: Promise<Cloud> | null = null;
  let answer: ((c: Choice) => void) | null = null;
  let syncedRev = -1, syncedDaily: number | undefined = -1;  // learner.rev and daily.rev as of the last successful sync; -1 until the first one
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queued = false;

  /** Signed in, and this device's progress belongs to that account. */
  const signedIn = computed(() => !!user.value && user.value.uid === learner.meta.sync?.uid);
  /** Linked to an account, but the Google session is gone (signed out elsewhere or expired). */
  const lapsed = computed(() => !user.value && !!learner.meta.sync?.uid);

  // Linking, syncing, signing out and resetting run one at a time.
  let chain: Promise<unknown> = Promise.resolve();
  function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
  }

  function withDaily(side: DailySide) { daily.value = side; }

  async function start() {
    if (!cloudEnabled) return;
    watch(() => [learner.rev, daily.value?.rev], () => schedule());
    window.addEventListener("online", () => schedule(0));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush(); else schedule(0);
    });
    if (learner.meta.sync?.uid) await connect(); // signed in before: pick the Google session back up
  }

  /** Loads Firebase ahead of time, so the sign-in popup opens straight from the click (browsers block it otherwise). */
  function prepare() {
    if (!cloudEnabled || cloud || connecting) return;
    const idle = "requestIdleCallback" in window ? window.requestIdleCallback : (f: () => void) => setTimeout(f, 1500);
    idle(() => connect().catch(() => {}));
  }

  function connect() {
    return connecting ??= loadCloud().then(c => {
      cloud = c;
      let first = true;
      c.onUser(u => {
        const reload = !first; first = false;
        identify(u);
        user.value = u;
        exclusive(async () => {
          if (reload) await learner.load(); // another tab may have signed in, out, or reset
          if (u) await link(u); else state.value = "idle";
        }).catch(() => {});
      });
      return c;
    }).catch(e => { connecting = null; throw e; });
  }

  async function signIn() {
    if (!cloudEnabled) return;
    // Already signed in with Google but linking failed (e.g. went offline): just retry it.
    if (user.value && !signedIn.value) return void exclusive(() => link(user.value!));
    state.value = "busy";
    try {
      await (cloud || await connect()).signIn(); // onUser takes it from here
    } catch (e) {
      state.value = "idle";
      if (signInUnsupported(e)) unsupported.value = true;
      throw e;
    }
  }

  /** Ties this device to the account, settling any conflict, then syncs. */
  async function link(u: CloudUser) {
    state.value = "busy";
    try {
      const doc = await cloud!.read(u.uid);
      const action = linkAction(learner.sync(), u.uid, doc, learner.isEmpty());
      if (action === "ask") {
        const choice = await ask({ device: summarizeLocal(learner.progress), account: summarizeCloud(doc!) });
        if (choice === "cancel") { await cloud!.signOut(); return; }
        if (choice === "account") { await learner.wipe(); daily.value?.forgetWeek(); }
      } else if (action === "adopt") {
        await learner.wipe();
      }
      await learner.setLink(u.uid, doc?.epoch || learner.sync().epoch || newId());
      await syncOnce();
    } catch (e) {
      state.value = navigator.onLine ? "error" : "offline";
    }
  }

  function ask(c: Conflict) {
    conflict.value = c;
    return new Promise<Choice>(res => { answer = res; });
  }
  function choose(c: Choice) {
    conflict.value = null;
    answer?.(c); answer = null;
  }

  /** One round trip: push what the cloud lacks (atomically), then take in what it has. True on success. */
  async function syncOnce(): Promise<boolean> {
    const u = user.value;
    if (!cloud || !u || learner.sync().uid !== u.uid) return false;
    const rev = learner.rev, dailyRev = daily.value?.rev;
    state.value = "busy";
    try {
      const today = await daily.value?.copyFor(u.uid);
      const r = await cloud.transact(u.uid, doc =>
        doc && doc.epoch !== learner.sync().epoch
          ? { patch: null, reset: true }
          : { patch: pushPatch(learner.progress, learner.meta, learner.sync(), doc, today), reset: false });
      if (r.reset) {
        // Progress was reset on another device: drop this copy rather than re-uploading it.
        await learner.wipe({ uid: u.uid, epoch: r.cloud!.epoch });
        return syncOnce();
      }
      const after = applyPatch(r.cloud, r.patch, learner.sync().epoch!);
      await learner.applyPull(pullChanges(learner.progress, learner.meta, learner.sync(), after));
      if (today) await daily.value!.take(u.uid, after.daily);
      syncedRev = rev;
      syncedDaily = dailyRev;
      state.value = "synced";
      return true;
    } catch (e) {
      state.value = navigator.onLine ? "error" : "offline";
      return false;
    }
  }

  function schedule(delay = 2500) {
    if (!signedIn.value) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (queued) return;
      queued = true;
      exclusive(() => { queued = false; return syncOnce(); });
    }, delay);
  }

  function flush() {
    clearTimeout(timer);
    return exclusive(syncOnce);
  }

  /** True when everything on this device has reached the account. */
  const upToDate = () => learner.rev === syncedRev && daily.value?.rev === syncedDaily;

  /**
   * Signs out and clears this device, so the next person starts fresh. Returns false
   * (without signing out) if unsynced progress would be lost and `force` is not set.
   */
  async function signOut(force = false) {
    if (!(await flush()) || !upToDate()) { if (!force) return false; }
    await exclusive(async () => {
      track("account_signed_out");
      await cloud!.signOut();
      await learner.wipe();
      syncedRev = -1;
      state.value = "idle";
    });
    return true;
  }

  /** Clears progress in the account and on this device. Other devices drop theirs on their next sync. */
  function resetAll() {
    return exclusive(async () => {
      const uid = user.value!.uid, epoch = newId();
      await cloud!.replace(uid, emptyCloud(epoch));
      await learner.wipe({ uid, epoch });
      syncedRev = learner.rev;
      state.value = "synced";
    });
  }

  return {
    enabled: cloudEnabled, user, state, conflict, signedIn, lapsed, unsupported,
    withDaily, start, prepare, signIn, choose, flush, signOut, resetAll,
  };
});
