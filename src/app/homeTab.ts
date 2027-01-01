import { ref } from "vue";

type Tab = "daily" | "practice";
const KEY = "xiexie:tab";
function last(): Tab {
  try { return localStorage.getItem(KEY) === "practice" ? "practice" : "daily"; }
  catch { return "daily"; }
}

/** Which side of home is showing: the one used last on this device, or Daily on a first visit. */
export const homeTab = ref<Tab>(last());
export function showTab(t: Tab) {
  homeTab.value = t;
  switched = false;
  try { localStorage.setItem(KEY, t); }
  catch { /* storage is blocked: remembered only until the page closes */ }
}

let openedFor = "";     // the day whose 听写 home has already opened on, since the app loaded
let switched = false;   // that took it away from the side last used
/**
 * A 听写 not played yet brings home to Daily, once per day each time the app loads, so going to Practice after that
 * sticks. Call again with `played` once the server has answered: if today's was played on another device, home goes back
 * to the side last used. Says whether it opened Daily just now.
 */
export function openOnNew(day: string, played: boolean): boolean {
  if (played) {
    if (switched) homeTab.value = last();
    switched = false;
    return false;
  }
  if (openedFor === day) return false;
  openedFor = day;
  switched = homeTab.value !== "daily";
  homeTab.value = "daily";
  return true;
}
