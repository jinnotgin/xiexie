import { ref, watch } from "vue";

type Tab = "daily" | "practice";
const KEY = "xiexie:tab";
function last(): Tab {
  try { return localStorage.getItem(KEY) === "practice" ? "practice" : "daily"; }
  catch { return "daily"; }
}

/** Which side of home is showing: the one used last on this device, or Daily on a first visit. */
export const homeTab = ref<Tab>(last());
watch(homeTab, t => {
  try { localStorage.setItem(KEY, t); }
  catch { /* storage is blocked: remembered only until the page closes */ }
});
