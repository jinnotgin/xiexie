// "Add to home screen" support: registers the service worker and works out which install prompt, if any, to offer.
import { reactive } from "vue";
import { track } from "./analytics";

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const ua = navigator.userAgent;
// iPadOS reports itself as a Mac, so tell it apart by touch.
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const isMobile = isIOS || /Android|Mobi/i.test(ua);
const standalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Whether an iPhone or iPad browser is Safari: other browsers keep Add to Home Screen in different places, or not at all. */
export const isSafari = (agent: string) => /Safari/.test(agent) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|GSA\//.test(agent);

/** Where the steps for Safari apply. */
export const inSafari = isSafari(ua);

/** How often someone has said "not now" to Momo's offer on this device, and when they last did. */
export interface Asked { times: number; at: number }
const MAX_ASKS = 3;
const ASK_AGAIN_MS = 7 * 24 * 60 * 60 * 1000;
export const mayAsk = (a: Asked, now = Date.now()) => a.times < MAX_ASKS && now - a.at >= ASK_AGAIN_MS;

/** The first version stored "1" for good after one tap. That counts as one "not now", long enough ago to ask again. */
export function readAsked(raw: string | null): Asked {
  if (raw === "1") return { times: 1, at: 0 };
  try {
    const a = JSON.parse(raw ?? "");
    if (typeof a?.times === "number" && typeof a?.at === "number") return a;
  } catch { /* nothing saved, or unreadable */ }
  return { times: 0, at: 0 };
}

const ASKED = "xiexie:install-banner-dismissed";
let forced = false;
function asked() {
  try { return readAsked(localStorage.getItem(ASKED)); }
  catch { return readAsked(null); }
}
function save(a: Asked) {
  try { localStorage.setItem(ASKED, JSON.stringify(a)); }
  catch { /* storage is blocked: Momo may just ask again another time */ }
}
/** Leaves it for a week, and for good after the third time. */
const snooze = () => save({ times: asked().times + 1, at: Date.now() });
const neverAgain = () => save({ times: MAX_ASKS, at: Date.now() });

/** Whether Momo should offer the home screen now: after a finished round, unless it was turned down lately. */
export const askDue = () => forced || (install.roundDone && !standalone() && (!isIOS || inSafari) && mayAsk(asked()));
/** "Not now", or the steps were opened: a page can't tell whether they were followed, so either way leave it a while. */
export function askAnswered(answer: "later" | "steps") {
  if (answer === "later") track("install_banner_dismissed", { platform: install.mode === "prompt" ? "prompt" : "ios" });
  snooze();
}

let deferred: InstallPromptEvent | null = null;

/** mode: "prompt" when the browser can install with one tap (Android Chrome etc), "ios" for the Share-menu hint, null for nothing. Phones and tablets only. */
export const install = reactive({
  mode: null as "prompt" | "ios" | null,
  /** A round was finished since Momo last asked. */
  roundDone: false,
});

export function setupInstall() {
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  // Dev only: ?installBanner=ios or =prompt makes Momo ask that way on every visit home.
  const preview = import.meta.env.DEV && new URLSearchParams(location.search).get("installBanner");
  if (preview === "ios" || preview === "prompt") { forced = true; install.mode = preview; return; }
  if (!isMobile || standalone()) return;
  if (isIOS) install.mode = "ios";
  // Chrome fires this once it judges the app installable; keep it to show our own button instead.
  window.addEventListener("beforeinstallprompt", e => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    install.mode = "prompt";
  });
  window.addEventListener("appinstalled", () => { install.mode = null; deferred = null; neverAgain(); });
}

export async function promptInstall() {
  if (!deferred) return;
  const ev = deferred;
  deferred = null;
  await ev.prompt();
  const { outcome } = await ev.userChoice;
  track("install_prompt_answered", { outcome });
  // "Not now" in the browser's own dialog is an answer too.
  if (outcome === "accepted") neverAgain(); else snooze();
  // A used prompt can't be shown again; Chrome fires a fresh beforeinstallprompt if it allows another.
  install.mode = null;
}
