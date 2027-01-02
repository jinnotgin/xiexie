import { defineStore } from "pinia";
import { computed, reactive, ref } from "vue";
import { track, trackError, type Events } from "../../../lib/analytics";
import { COUNT, bonusOpen, dailyKey, levelOf, markOf, type Attempt, type Daily, type DailyResult } from "../../../lib/daily";
import { decodeDays, encodeDays, type DailyCopy } from "../../../lib/sync";
import { attemptFor, readWriting } from "../attempt";

const WAITS = [1000, 3000];   // ms before a second and a third try
const PATIENCE = 15000;       // ms after which it stops trying by itself
interface Answer { status: number; body: { daily?: Daily; result?: DailyResult | null; error?: string } | null }

/** A word as written on this device, with its score by the same sum as the server's. */
export interface Written extends Attempt { score: number }

interface Saved {
  guest: string;               // a random id for this browser; it says nothing about who this is
  player: string;              // who is playing: `guest`, or an id made from the account when signed in
  by: string;                  // who today's attempts and result belong to
  claim: boolean;              // a guest's result still has to be handed to the account on the server
  daily: Daily | null;
  attempts: Written[];
  passed: boolean;             // turned the bonus down
  counted: boolean;            // today is already in the streak
  added: boolean;              // the words got wrong went to review
  result: DailyResult | null;
  past: { day: string; level?: number }[];
}

const KEY = "xiexie:daily";
const KEEP = 60;
const URL = (import.meta.env.VITE_CLOUDFLARE_HOST || "") + "/api/daily";

// getRandomValues, not randomUUID: that one is missing on plain-http addresses like a phone testing over Wi-Fi.
const newPlayer = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
function read(): Saved {
  const guest = newPlayer();
  const fresh: Saved = { guest, player: guest, by: "", claim: false, daily: null, attempts: [], passed: false, counted: false, added: false, result: null, past: [] };
  try {
    const old = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { ...fresh, ...(old.player && !old.guest && { guest: old.player, by: old.player }), ...old };
  }
  catch { return fresh; }
}

/** The same id on every device an account is on, without giving away the account. */
async function idOf(uid: string): Promise<string | null> {
  if (!crypto.subtle) return null;   // missing on plain-http addresses
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("xiexie-daily:" + uid));
  return [...new Uint8Array(hash)].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
}
const MAX_WRITING = 200_000;   // characters. A round is about 20,000, and an account's document holds a million
const NOTHING_YET = { attempts: [], passed: false, counted: false, added: false, result: null, by: "", claim: false };

/** Today's five words, what has been written of them, and the result. Kept on the device, so a reload carries on. */
export const useDailyStore = defineStore("daily", () => {
  const saved = reactive(read());
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(saved)); }
    catch { /* storage is blocked: today's go only lasts until the page closes */ }
  }
  save();

  /** "off" when there is no daily here at all: the server has no words, or isn't there. */
  const status = ref<"loading" | "ready" | "offline" | "off">("loading");

  /** The phone itself says it has no connection. Otherwise the trouble could be at either end. */
  const unplugged = ref(false);

  const words = computed(() => saved.daily ? [...saved.daily.words, saved.daily.bonus] : []);
  /** Which characters so far are right, by word. */
  const chars = computed(() => saved.attempts.map(a => a.ink.map((ink, k) => ink.length > 0 && !a.wrong.includes(k))));
  /** The mark each word so far got. */
  const marks = computed(() => saved.attempts.map((a, i) => markOf(a.score, chars.value[i].length > 0 && chars.value[i].every(Boolean), chars.value[i])));
  const canBonus = computed(() => saved.attempts.length === COUNT && !saved.passed && bonusOpen(chars.value));
  /** Every word that is going to be written has been. */
  const finished = computed(() => saved.attempts.length > COUNT || (saved.attempts.length === COUNT && !canBonus.value));
  const done = computed(() => !!saved.result);
  /** Goes up when there may be something to sync with the account. */
  const rev = ref(0);

  /**
   * Asks the server, and again if it is unreachable or stopped: a server that has just started can run out of time, and
   * is quicker the next time. Asking twice is safe, since the first round to arrive counts. Throws when it gives up.
   * `quiet` is one try that isn't reported, for checking again in the background after that.
   */
  async function ask(request: "load" | "send", init?: RequestInit, quiet = false): Promise<Answer> {
    const start = performance.now();
    for (let n = 1; ; n++) {
      let status = 0, code = "", reason: Events["daily_request_failed"]["reason"] = "refused";
      try {
        const res = await fetch(init ? URL : `${URL}?player=${saved.player}`, { ...init, signal: AbortSignal.timeout(12000) });
        // A host without the server answers with the app's own page.
        const isJson = res.headers.get("Content-Type")?.includes("json"), text = await res.text();
        const body: Answer["body"] = isJson ? JSON.parse(text) : null;
        ({ status } = res);
        code = body?.error ?? /error[ -]code\D{0,3}(\d{4})/i.exec(text)?.[1] ?? "";
        if (status < 500 && status !== 429) {
          if (request === "send" && body?.result) track("daily_sent", { tries: n, ms: Math.round(performance.now() - start) });
          else if (request === "send" && status !== 410) report(false);
          return { status, body };
        }
      } catch (e) {
        reason = !navigator.onLine ? "offline" : (e as Error)?.name === "TimeoutError" ? "timeout" : "blocked";
      }
      // Not without a connection, nor once the player has waited a while: they can try again themselves.
      const wait = WAITS[n - 1], again = !quiet && !!wait && reason !== "offline" && performance.now() - start < PATIENCE;
      report(again);
      if (!again) throw new Error("daily-unreachable");
      await new Promise(res => setTimeout(res, wait));

      function report(will_retry: boolean) {
        if (quiet) return;
        track("daily_request_failed", { request, try: n, will_retry, ms: Math.round(performance.now() - start), reason, status, code });
        // Being offline is nobody's fault, so it isn't an error to look into.
        if (!will_retry && reason !== "offline") trackError(new Error(`Daily ${request} failed: ${[reason, status || "", code].filter(Boolean).join(" ")}`));
      }
    }
  }

  function keep(result: DailyResult) {
    saved.result = result;
    saved.by = saved.player;
    const level = levelOf(result), known = saved.past.find(p => p.day === result.day)?.level === level && !missing();
    saved.past = [...saved.past.filter(p => p.day !== result.day), { day: result.day, level }].slice(-KEEP);
    save();
    if (!known) rev.value++;
  }

  /** The round that counts was written somewhere else. */
  const missing = () => !!saved.result && attemptFor(saved.result, saved.attempts, 0) === "elsewhere";

  /** What the account keeps of the daily (see lib/sync.ts), or null while this device isn't playing as that account. */
  async function copyFor(uid: string): Promise<{ copy: DailyCopy; today: string } | null> {
    const id = await idOf(uid);
    if (!id || saved.player !== id || !saved.daily) return null;
    const today = saved.daily.day;
    const writing = saved.result && !missing() ? JSON.stringify(saved.attempts.map(({ ink, wrong, skipped, marks, score }) => ({ ink, wrong, skipped, marks, score }))) : "";
    const fits = !!writing && writing.length <= MAX_WRITING;
    const days = encodeDays(saved.past.flatMap(({ day, level }) => level ? [{ day, level }] : []));
    return { today, copy: { days, day: fits ? today : "", writing: fits ? writing : "" } };
  }
  /** Takes in the account's copy, with what other devices added to it. */
  async function take(uid: string, copy: DailyCopy | null) {
    if (!copy || saved.player !== await idOf(uid)) return;
    const theirs = decodeDays(copy.days);
    saved.past = [...saved.past.filter(p => !theirs.some(t => t.day === p.day)), ...theirs].sort((a, b) => a.day < b.day ? -1 : 1).slice(-KEEP);
    if (copy.day === saved.daily?.day && missing()) {
      const attempts = readWriting(copy.writing);
      if (attempts && attemptFor(saved.result!, attempts, 0) !== "elsewhere") saved.attempts = attempts;
    }
    save();
  }
  /** Drops this device's week, when the learner picks the account's progress over what is here. Today's go still counts. */
  function forgetWeek() {
    saved.past = saved.past.filter(p => p.day === saved.daily?.day);
    save();
  }

  /** Makes sure today's words are here. Asks the server once a day, unless `fresh` wants the latest standings. */
  async function load(fresh = false) {
    const today = saved.daily?.day === dailyKey();
    if (today) status.value = "ready";
    if (today && !fresh) return;
    if (!today) saved.claim = false;
    try {
      const { player, claim } = saved;
      const { body } = await ask("load", claim ? { method: "POST", body: JSON.stringify({ day: saved.daily!.day, player, was: saved.guest }) } : undefined, status.value === "offline");
      if (player !== saved.player) return;   // someone signed in or out meanwhile, which asks again
      if (body && claim) saved.claim = false;
      if (!body?.daily) { if (!today) status.value = "off"; return; }
      if (saved.daily?.day !== body.daily.day) Object.assign(saved, NOTHING_YET, { attempts: [] });
      saved.daily = body.daily;
      if (body.result) keep(body.result); else save();
      status.value = "ready";
    } catch { if (!today) { unplugged.value = !navigator.onLine; status.value = "offline"; } }
  }

  /** For the player to ask again after a failure, with all the tries. */
  function reload() { status.value = "loading"; return load(); }

  /** Plays as an account, whose one go a day counts on all its devices, or as this browser's guest (null). */
  async function playAs(uid: string | null) {
    const id = uid ? await idOf(uid) ?? saved.guest : saved.guest;
    if (id === saved.player) return;
    if (id === saved.guest) {
      // Signed out. Today's result stays, so signing out isn't a second go; the rest of the week was the account's.
      forgetWeek();
    } else if (saved.by && saved.by !== saved.guest && saved.by !== id) {
      Object.assign(saved, NOTHING_YET, { attempts: [], past: [] });   // someone else's go on a shared device
    } else if (saved.result && saved.by === saved.guest) saved.claim = true;
    saved.player = id;
    save();
    await load(true);
    rev.value++;
  }
  /** On coming back to the app: an account may have had its go on another device since. */
  const catchUp = () => load(saved.player !== saved.guest && !saved.result);

  function add(a: Written) { saved.attempts.push(a); saved.by = saved.player; save(); }
  function passBonus() { saved.passed = true; save(); }
  function markCounted() { saved.counted = true; save(); }
  function markAdded() { saved.added = true; save(); }

  /** Sends the day's ink. "late" means the day is over and it can no longer count. */
  async function send(): Promise<"ok" | "failed" | "late"> {
    if (saved.result) return "ok";
    const attempts = saved.attempts.map(({ ink, wrong, skipped, marks, ms }) => ({ ink, wrong, skipped, marks, ms }));
    try {
      // Sent as plain text: JSON would make browsers on the old address ask permission first, with a request of its own.
      const { status: code, body } = await ask("send", { method: "POST", body: JSON.stringify({ day: saved.daily!.day, player: saved.player, attempts }) });
      if (body?.result) { keep(body.result); return "ok"; }
      return code === 410 ? "late" : "failed";
    } catch { return "failed"; }
  }

  return { saved, status, unplugged, words, chars, marks, canBonus, finished, done, rev, copyFor, take, forgetWeek, load, reload, catchUp, playAs, add, passBonus, markCounted, markAdded, send };
});
