<script setup lang="ts">
/** A round's level on the school years, and each word with its score. On the result's own screen and on home. */
import { computed } from "vue";
import { COUNT, isRight, levelOf, neatness, upTo, type DailyResult } from "../../../lib/daily";
import { useDailyStore } from "../stores/daily";
import DailyLevel from "./DailyLevel.vue";

/** `shown` is how many words have their score out so far. */
const props = withDefaults(defineProps<{ result: DailyResult; shown?: number }>(), { shown: COUNT + 1 });
const daily = useDailyStore();
const sofar = computed(() => upTo(props.result, props.shown));
const tiles = computed(() => [...props.result.words, ...(props.result.bonus === null ? [] : [props.result.bonus])].map((score, i) => ({ score, w: daily.words[i].w, out: i < props.shown })));
</script>

<template>
  <DailyLevel :level="levelOf(sofar.words, sofar.bonus)" :neat="neatness(sofar.words)" />
  <ul :class="['scores', { six: tiles.length > COUNT }]" aria-label="Your words">
    <li v-for="(t, i) in tiles" :key="t.w" :class="{ bonus: i === COUNT && t.out, missed: t.out && !isRight(t.score) }"><span class="han">{{ t.w }}</span><small :key="+t.out">{{ t.out ? t.score : "\u00a0" }}<span v-if="t.out && !isRight(t.score)" class="unseen">, not right</span></small></li>
  </ul>
</template>
