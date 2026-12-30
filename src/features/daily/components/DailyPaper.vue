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

const props = defineProps<{ at?: number; ci?: number; drafts?: Ink[]; sixth?: boolean; writing?: boolean }>();
const emit = defineEmits<{ go: [ci: number] }>();
const daily = useDailyStore();
const words = computed(() => daily.words.slice(0, props.sixth ? COUNT + 1 : COUNT).map((word, i) => {
  const done = daily.saved.attempts[i], now = i === props.at && !done;
  const n = [...word.w].length;
  return {
    n, done, now, bonus: i === COUNT,
    cells: Array.from({ length: n }, (_, k) => ({ ink: done ? done.ink[k] : now ? props.drafts?.[k] : undefined, wrong: !!done?.wrong?.includes(k), on: now && k === props.ci })),
    label: `${i === COUNT ? "Secret word" : `Word ${i + 1}`}: ${done ? (done.skipped ? "skipped" : done.score + "%") : now ? "writing" : "to come"}`,
  };
}));
</script>

<template>
  <ol class="paper" aria-label="Today's words">
    <li v-for="(w, i) in words" :key="i" :class="{ now: w.now, bonus: w.bonus }">
      <span :class="['no', w.bonus && 'han']" aria-hidden="true">{{ w.bonus ? "密" : i + 1 }}</span>
      <!-- The boxes are too small to tap one by one: tapping the word goes to its next character. -->
      <component :is="w.now && writing ? 'button' : 'span'" class="cells" :aria-label="w.now && writing ? `Character ${(ci ?? 0) + 1} of ${w.n}. Go to the other` : undefined" @click="w.now && writing && emit('go', ((ci ?? 0) + 1) % w.n)">
        <span v-for="(c, k) in w.cells" :key="k" :class="{ on: c.on }"><WrittenInk v-if="c.ink?.length" :ink="c.ink" /><PenMark v-if="c.wrong" mark="ring" /></span>
        <PenMark v-if="w.done?.skipped" mark="line" /><PenMark v-else-if="w.done && !w.done.wrong?.length" mark="tick" />
      </component>
      <span class="unseen">{{ w.label }}</span>
    </li>
  </ol>
</template>
