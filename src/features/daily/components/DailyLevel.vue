<script setup lang="ts">
/** The day's level as a mark on the primary school years, further along its year the neater the writing. The secret word sends it off the end, where its dot turns into a glowing 密. */
import { computed } from "vue";
import { TOP } from "../../../lib/daily";

const props = defineProps<{ level: number; neat: number }>();
const YEARS = TOP - 1;
// Primary 1 means nothing was right, so there's no neatness to go by: the middle of its year.
const at = computed(() => props.level === TOP ? "100%" : (props.level - .92 + .84 * (props.level === 1 ? .5 : props.neat)) / YEARS * 100 + "%");
</script>

<template>
  <div :class="['ladder', { beyond: level === TOP }]" aria-hidden="true">
    <div class="track"><i :style="{ width: at }"></i></div>
    <span v-for="n in YEARS" :key="n" :class="{ here: n === Math.min(level, YEARS) }">P{{ n }}</span>
    <em v-if="level < TOP" :style="{ left: at }"></em>
    <div v-else class="burst"><u v-for="n in 14" :key="n" :style="{ '--turn': n * 360 / 14 + 'deg', '--far': n % 2 ? '58px' : '40px' }"></u><b class="han">密</b></div>
  </div>
</template>
