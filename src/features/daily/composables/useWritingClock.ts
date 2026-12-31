import { onBeforeUnmount, onMounted, ref } from "vue";

const TICK_MS = 200;

/**
 * Times one word: from the first stroke until it is handed in. Leaving the app pauses it until the next stroke, so
 * neither thinking before writing nor being called away counts.
 */
export function useWritingClock() {
  const ms = ref(0), running = ref(false);
  let since = 0, banked = 0, ticker: ReturnType<typeof setInterval> | undefined;

  function tick() { ms.value = Math.round(banked + performance.now() - since); }
  /** Call on every stroke: only one that finds it stopped changes anything. */
  function start() {
    if (running.value) return;
    running.value = true;
    since = performance.now();
    ticker = setInterval(tick, TICK_MS);
  }
  /** Returns the time so far. */
  function pause(): number {
    if (running.value) {
      tick();
      banked = ms.value;
      running.value = false;
      clearInterval(ticker);
    }
    return ms.value;
  }
  function reset() { pause(); banked = ms.value = 0; }

  const left = () => { if (document.hidden) pause(); };
  onMounted(() => document.addEventListener("visibilitychange", left));
  onBeforeUnmount(() => { clearInterval(ticker); document.removeEventListener("visibilitychange", left); });
  return { ms, running, start, pause, reset };
}
