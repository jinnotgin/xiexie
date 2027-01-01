import { computed } from "vue";
import { WORDS } from "../../../data/words";
import { endOfDaily } from "../../../lib/daily";
import { DAY } from "../../../lib/srs";
import { useProgressStore } from "../../../stores/progress";
import { useDailyStore } from "../stores/daily";

/** What today's daily leaves for practice. */
export function useTricky() {
  const daily = useDailyStore();
  const learner = useProgressStore();
  const dayStart = computed(() => endOfDaily(daily.saved.daily!.day) - DAY);
  /** The two lowest of today's five, until they've been practised. They open the next round. */
  const tricky = computed(() => {
    const r = daily.saved.result;
    if (!r) return [];
    return r.words.map((score, i) => ({ score, w: daily.words[i].w })).filter(x => x.score < 90).sort((a, b) => a.score - b.score).slice(0, 2)
      .flatMap(x => WORDS.find(w => w.w === x.w && w.l !== "biz") ?? []).filter(w => !learner.practisedSince(dayStart.value, w.id));
  });
  /** The daily is done and there's been no practice today. */
  const practiceNext = computed(() => daily.status === "ready" && daily.done && !learner.practisedSince(dayStart.value));
  return { tricky, practiceNext };
}
