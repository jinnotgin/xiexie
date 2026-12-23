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

const DISMISSED = "xiexie:install-banner-dismissed";
let forced = false;
function dismissed() {
  try { return localStorage.getItem(DISMISSED) === "1"; }
  catch { return false; }
}
function remember() {
  try { localStorage.setItem(DISMISSED, "1"); }
  catch { /* storage is blocked: the banner may just come back another time */ }
}
/** Whether the after-a-round banner may still be shown on this device (install.mode says what it would offer). */
export const bannerAllowed = () => forced || (isMobile && !standalone() && !dismissed() && (!isIOS || isSafari(ua)));
export function dismissInstallBanner() {
  track("install_banner_dismissed", { platform: install.mode === "prompt" ? "prompt" : "ios" });
  remember();
}

let deferred: InstallPromptEvent | null = null;

/** mode: "prompt" when the browser can install with one tap (Android Chrome etc), "ios" for the Share-menu hint, null for nothing. Phones and tablets only. */
export const install = reactive({
  mode: null as "prompt" | "ios" | null,
});

export function setupInstall() {
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  // Dev only: ?installBanner=ios or =prompt shows that version anywhere, even once dismissed.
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
  window.addEventListener("appinstalled", () => { install.mode = null; deferred = null; remember(); });
}

export async function promptInstall() {
  if (!deferred) return;
  const ev = deferred;
  deferred = null;
  await ev.prompt();
  const { outcome } = await ev.userChoice;
  track("install_prompt_answered", { outcome });
  remember();   // "not now" in the browser's own dialog is an answer too
  // A used prompt can't be shown again; Chrome fires a fresh beforeinstallprompt if it allows another.
  install.mode = null;
}
