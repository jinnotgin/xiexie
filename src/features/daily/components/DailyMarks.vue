<script setup lang="ts">
/** A round's level on the school years, and each word with its score. On the result's own screen and on home. */
import { computed } from "vue";
import { COUNT, levelOf, neatness, rightOf, upTo, type DailyResult } from "../../../lib/daily";
import { useDailyStore } from "../stores/daily";
import DailyLevel from "./DailyLevel.vue";

/** `shown` is how many words have their score out so far. With `tappable`, each word opens: `open` is the one that is. */
const open = defineModel<number | null>("open", { default: null });
const props = withDefaults(defineProps<{ result: DailyResult; shown?: number; tappable?: boolean }>(), { shown: COUNT + 1 });
const daily = useDailyStore();
const sofar = computed(() => upTo(props.result, props.shown));
const tiles = computed(() => [...props.result.words, ...(props.result.bonus === null ? [] : [props.result.bonus])].map((score, i) => ({ score, right: rightOf(props.result)[i], w: daily.words[i].w, chars: [...daily.words[i].w].map((c, k) => ({ c, right: props.result.chars?.[i]?.[k] })), out: i < props.shown })));
</script>

<template>
  <DailyLevel :level="levelOf(sofar)" :neat="neatness(sofar)" />
  <ul :class="['scores', { six: tiles.length > COUNT }]" aria-label="Your words">
    <li v-for="(t, i) in tiles" :key="t.w" :class="{ bonus: i === COUNT && t.out, missed: t.out && !t.right, open: open === i }"><component :is="tappable ? 'button' : 'div'" v-bind="tappable ? { 'aria-expanded': open === i, 'aria-controls': open === i ? 'attempt' : undefined } : {}" @click="tappable && (open = open === i ? null : i)"><span class="han"><span v-for="(x, k) in t.chars" :key="k" :class="t.out && !t.right && x.right !== undefined ? x.right ? 'yes' : 'no' : undefined">{{ x.c }}</span></span><small :key="+t.out">{{ t.out ? t.score : "\u00a0" }}<span v-if="t.out && !t.right" class="unseen">, not right{{ t.chars.some(x => x.right) ? ": " + t.chars.filter(x => !x.right).map(x => x.c).join(", ") : "" }}</span></small></component></li>
  </ul>
</template>
