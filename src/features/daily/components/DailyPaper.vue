<script setup lang="ts">
/**
 * The day's test paper in small: a pair of boxes per word, filled with the learner's own writing and marked in red.
 * It is also how far along they are. The sixth word only has a place once it's open.
 */
import { computed } from "vue";
import { COUNT, type Ink } from "../../../lib/daily";
import { useDailyStore } from "../stores/daily";
import PenMark from "./PenMark.vue";
import WrittenInk from "./WrittenInk.vue";

const props = defineProps<{ at?: number; ci?: number; drafts?: Ink[]; sixth?: boolean; markAfter?: number }>();
const daily = useDailyStore();
/** The word just marked waits its turn. When the whole paper appears at once, the marks run along it. */
const after = (i: number) => i === props.at ? props.markAfter ?? 0 : i * 120;
const SAID = { right: "right", partly: "partly right", wrong: "not right" };
const words = computed(() => daily.words.slice(0, props.sixth ? COUNT + 1 : COUNT).map((word, i) => {
  const done = daily.saved.attempts[i], now = i === props.at && !done;
  const n = [...word.w].length;
  return {
    done, now, bonus: i === COUNT,
    cells: Array.from({ length: n }, (_, k) => ({ ink: done ? done.ink[k] : now ? props.drafts?.[k] : undefined, wrong: !!done?.wrong?.includes(k), on: now && k === props.ci })),
    label: `${i === COUNT ? "Secret word" : `Word ${i + 1}`}: ${done ? (done.skipped ? "skipped" : SAID[daily.marks[i]]) : now ? "writing" : "to come"}`,
  };
}));
</script>

<template>
  <ol class="paper" aria-label="Today's words">
    <li v-for="(w, i) in words" :key="i" :class="{ now: w.now, bonus: w.bonus }">
      <span :class="['no', w.bonus && 'han']" aria-hidden="true">{{ w.bonus ? "密" : i + 1 }}</span>
      <span class="cells">
        <span v-for="(c, k) in w.cells" :key="k" :class="{ on: c.on }"><WrittenInk v-if="c.ink?.length" :ink="c.ink" /><PenMark v-if="c.wrong" :mark="c.ink?.length ? 'ring' : 'line'" :after="after(i)" /></span>
        <PenMark v-if="w.done?.skipped" mark="line" :after="after(i)" /><PenMark v-else-if="w.done && !w.done.wrong?.length" mark="tick" :after="after(i)" />
      </span>
      <span class="unseen">{{ w.label }}</span>
    </li>
  </ol>
</template>
