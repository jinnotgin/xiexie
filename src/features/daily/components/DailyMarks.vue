<script setup lang="ts">
/** A round's level on the school years, and each word with its score. On the result's own screen and on home. */
import { computed } from "vue";
import { COUNT, isRight, levelOf, neatness, type DailyResult } from "../../../lib/daily";
import { useDailyStore } from "../stores/daily";
import DailyLevel from "./DailyLevel.vue";

const props = defineProps<{ result: DailyResult }>();
const daily = useDailyStore();
const tiles = computed(() => [...props.result.words, ...(props.result.bonus === null ? [] : [props.result.bonus])].map((score, i) => ({ score, w: daily.words[i].w })));
</script>

<template>
  <DailyLevel :level="levelOf(result.words, result.bonus)" :neat="neatness(result.words)" />
  <ul class="scores" aria-label="Your words">
    <li v-for="(t, i) in tiles" :key="t.w" :class="{ bonus: i === COUNT, missed: !isRight(t.score) }" :style="{ '--i': i }"><span class="han">{{ t.w }}</span><small>{{ t.score }}<span v-if="!isRight(t.score)" class="unseen">, not right</span></small></li>
  </ul>
</template>
