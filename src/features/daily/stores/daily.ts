import { defineStore } from "pinia";
import { computed, reactive, ref } from "vue";
import { COUNT, bonusOpen, dailyKey, levelOf, type Attempt, type Daily, type DailyResult } from "../../../lib/daily";

/**
 * How ink reaches the server, which marks it again. False: each character goes by itself as soon as its word is handed
 * in, and the round ends with a request that only adds up, which keeps each one within the free plan's 10 ms of CPU.
 * True: the whole round goes in one request at the end, about 45 ms, which needs the paid plan. The server takes both,
 * so this is the only thing to change.
 */
const WHOLE_ROUND = false;

/** A word as written on this device, with the scores shown along the way (the server works out its own). */
export interface Written extends Attempt { score: number }
/** Which word, and which of its characters. */
type Place = [number, number];

interface Saved {
  guest: string;               // a random id for this browser; it says nothing about who this is
  player: string;              // who is playing: `guest`, or an id made from the account when signed in
  by: string;                  // who today's attempts and result belong to
  claim: boolean;              // a guest's result still has to be handed to the account on the server
  daily: Daily | null;
  attempts: Written[];
  passed: boolean;             // turned the bonus down
  counted: boolean;            // today is already in the streak
  added: boolean;              // the trickiest words went to practice
  result: DailyResult | null;
  past: { day: string; match: number; points: number; level?: number }[];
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

  const words = computed(() => saved.daily ? [...saved.daily.words, saved.daily.bonus] : []);
  const canBonus = computed(() => saved.attempts.length === COUNT && !saved.passed && bonusOpen(saved.attempts.map(a => a.score)));
  /** Every word that is going to be written has been. */
  const finished = computed(() => saved.attempts.length > COUNT || (saved.attempts.length === COUNT && !canBonus.value));
  const done = computed(() => !!saved.result);

  async function ask(init?: RequestInit): Promise<{ status: number; body: { daily?: Daily; result?: DailyResult | null; error?: string; missing?: Place[] } | null }> {
    const res = await fetch(init ? URL : `${URL}?player=${saved.player}`, { ...init, signal: AbortSignal.timeout(12000) });
    // A host without the server answers with the app's own page.
    const isJson = res.headers.get("Content-Type")?.includes("json");
    return { status: res.status, body: isJson ? await res.json() : null };
  }

  function keep(result: DailyResult) {
    saved.result = result;
    saved.by = saved.player;
    saved.past = [...saved.past.filter(p => p.day !== result.day), { day: result.day, match: result.match, points: result.points, level: levelOf(result.words, result.bonus) }].slice(-KEEP);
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
      const { body } = await ask(claim ? { method: "POST", body: JSON.stringify({ day: saved.daily!.day, player, was: saved.guest }) } : undefined);
      if (player !== saved.player) return;   // someone signed in or out meanwhile, which asks again
      if (body && claim) saved.claim = false;
      if (!body?.daily) { if (!today) status.value = "off"; return; }
      if (saved.daily?.day !== body.daily.day) Object.assign(saved, NOTHING_YET, { attempts: [] });
      saved.daily = body.daily;
      if (body.result) keep(body.result); else save();
      status.value = "ready";
    } catch { if (!today) status.value = "offline"; }
  }

  /** Plays as an account, whose one go a day counts on all its devices, or as this browser's guest (null). */
  async function playAs(uid: string | null) {
    const id = uid ? await idOf(uid) ?? saved.guest : saved.guest;
    if (id === saved.player) return;
    if (id === saved.guest) {
      // Signed out. Today's result stays, so signing out isn't a second go; the rest of the week was the account's.
      saved.past = saved.past.filter(p => p.day === saved.daily?.day);
    } else if (saved.by && saved.by !== saved.guest && saved.by !== id) {
      Object.assign(saved, NOTHING_YET, { attempts: [], past: [] });   // someone else's go on a shared device
    } else if (saved.result && saved.by === saved.guest) saved.claim = true;
    saved.player = id;
    save();
    await load(true);
  }
  /** On coming back to the app: an account may have had its go on another device since. */
  const catchUp = () => load(saved.player !== saved.guest && !saved.result);

  function add(a: Written) {
    const at = saved.attempts.push(a) - 1;
    saved.by = saved.player;
    save();
    if (!WHOLE_ROUND) handIn([...words.value[at].w].map((_, k): Place => [at, k]));
  }
  function passBonus() { saved.passed = true; save(); }
  function markCounted() { saved.counted = true; save(); }
  function markAdded() { saved.added = true; save(); }

  // Sent as plain text: JSON would make browsers on the old address ask permission first, with a request of its own.
  const post = (more: object, day = saved.daily!.day, player = saved.player) => ask({ method: "POST", body: JSON.stringify({ day, player, ...more }) });

  let handing: Promise<void> = Promise.resolve();
  /** Sends characters to be marked, one at a time, while the player carries on. What doesn't arrive is asked for at the end. */
  function handIn(places: Place[]) {
    const { day } = saved.daily!, { player } = saved;
    // Blanks and skips go too: seeing the answer uses up the go.
    const chars = places.map(([at, k]) => ({ at, k, ink: saved.attempts[at]?.ink[k] ?? [] }));
    return handing = handing.then(async () => {
      for (const char of chars) if ((await post({ char }, day, player)).status !== 200) return;
    }).catch(() => { /* offline: the same */ });
  }

  /** Finishes the round. "late" means the day is over and it can no longer count. */
  async function send(whole = WHOLE_ROUND): Promise<"ok" | "failed" | "late"> {
    if (saved.result) return "ok";
    try {
      await handing;
      for (let tries = 0; tries < 3; tries++) {
        const attempts = saved.attempts.map(({ ink, skipped, ms }) => ({ ink: whole ? ink : undefined, skipped, ms }));
        const { status: code, body } = await post({ attempts });
        if (body?.result) { keep(body.result); return "ok"; }
        if (!body?.missing) return code === 410 ? "late" : "failed";
        await handIn(body.missing);
      }
    } catch { /* offline */ }
    return "failed";
  }

  return { saved, status, words, canBonus, finished, done, load, catchUp, playAs, add, passBonus, markCounted, markAdded, send };
});
