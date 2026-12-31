import { ref } from "vue";

type Tab = "daily" | "practice";
const KEY = "xiexie:tab";
function last(): Tab {
  try { return localStorage.getItem(KEY) === "practice" ? "practice" : "daily"; }
  catch { return "daily"; }
}

/** Which side of home is showing: the one used last on this device, or Daily on a first visit. */
export const homeTab = ref<Tab>(last());
/** `remember` is off when the app does the switching, so the next visit still opens on the side last picked. */
export function showTab(t: Tab, remember = true) {
  homeTab.value = t;
  if (!remember) return;
  try { localStorage.setItem(KEY, t); }
  catch { /* storage is blocked: remembered only until the page closes */ }
}
