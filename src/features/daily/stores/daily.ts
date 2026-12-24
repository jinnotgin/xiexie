import { defineStore } from "pinia";
import { computed, reactive, ref } from "vue";
import { COUNT, bonusOpen, dailyKey, type Attempt, type Daily, type DailyResult } from "../../../lib/daily";

/** A word as written on this device, with the scores shown along the way (the server works out its own). */
export interface Written extends Attempt { score: number }

interface Saved {
  player: string;              // a random id for the leaderboard; it says nothing about who this is
  daily: Daily | null;
  attempts: Written[];
  passed: boolean;             // turned the bonus down
  counted: boolean;            // today is already in the streak
  added: boolean;              // the trickiest words went to practice
  result: DailyResult | null;
  past: { day: string; match: number; points: number }[];
}

const KEY = "xiexie:daily";
const KEEP = 60;
const URL = (import.meta.env.VITE_CLOUDFLARE_HOST || "") + "/api/daily";

// getRandomValues, not randomUUID: that one is missing on plain-http addresses like a phone testing over Wi-Fi.
const newPlayer = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
function read(): Saved {
  const fresh: Saved = { player: newPlayer(), daily: null, attempts: [], passed: false, counted: false, added: false, result: null, past: [] };
  try { return { ...fresh, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; }
  catch { return fresh; }
}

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
  const canBonus = computed(() => saved.attempts.length === COUNT && !saved.passed && bonusOpen(saved.attempts));
  /** Every word that is going to be written has been. */
  const finished = computed(() => saved.attempts.length > COUNT || (saved.attempts.length === COUNT && !canBonus.value));
  const done = computed(() => !!saved.result);

  async function ask(init?: RequestInit): Promise<{ status: number; body: { daily?: Daily; result?: DailyResult | null; error?: string } | null }> {
    const res = await fetch(init ? URL : `${URL}?player=${saved.player}`, { ...init, signal: AbortSignal.timeout(12000) });
    // A host without the server answers with the app's own page.
    const isJson = res.headers.get("Content-Type")?.includes("json");
    return { status: res.status, body: isJson ? await res.json() : null };
  }

  function keep(result: DailyResult) {
    saved.result = result;
    saved.past = [...saved.past.filter(p => p.day !== result.day), { day: result.day, match: result.match, points: result.points }].slice(-KEEP);
    save();
  }

  /** Makes sure today's words are here. Asks the server once a day, unless `fresh` wants the latest standings. */
  async function load(fresh = false) {
    const today = saved.daily?.day === dailyKey();
    if (today) status.value = "ready";
    if (today && !fresh) return;
    try {
      const { body } = await ask();
      if (!body?.daily) { if (!today) status.value = "off"; return; }
      if (saved.daily?.day !== body.daily.day) Object.assign(saved, { attempts: [], passed: false, counted: false, added: false, result: null });
      saved.daily = body.daily;
      if (body.result) keep(body.result); else save();
      status.value = "ready";
    } catch { if (!today) status.value = "offline"; }
  }

  function add(a: Written) { saved.attempts.push(a); save(); }
  function passBonus() { saved.passed = true; save(); }
  function markCounted() { saved.counted = true; save(); }
  function markAdded() { saved.added = true; save(); }

  /** Sends the day's ink. "late" means the day is over and it can no longer count. */
  async function send(): Promise<"ok" | "failed" | "late"> {
    if (saved.result) return "ok";
    const attempts = saved.attempts.map(({ ink, shown, skipped }) => ({ ink, shown, skipped }));
    try {
      // Sent as plain text: JSON would make browsers on the old address ask permission first, with a request of its own.
      const { status: code, body } = await ask({ method: "POST", body: JSON.stringify({ day: saved.daily!.day, player: saved.player, attempts }) });
      if (body?.result) { keep(body.result); return "ok"; }
      return code === 410 ? "late" : "failed";
    } catch { return "failed"; }
  }

  return { saved, status, words, canBonus, finished, done, load, add, passBonus, markCounted, markAdded, send };
});
