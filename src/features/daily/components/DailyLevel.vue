<script setup lang="ts">
/** The day's level as a mark on the primary school years, further along its year the neater the writing. The secret word sends it off the end, where its dot turns into a glowing 密. */
import { computed } from "vue";
import { TOP } from "../../../lib/daily";

const props = defineProps<{ level: number; neat: number }>();   // level 0 is none yet, at the start of the line
const at = computed(() => props.level === TOP ? "100%" : (props.level && props.level - .92 + .84 * props.neat) / TOP * 100 + "%");
</script>

<template>
  <div :class="['ladder', { beyond: level === TOP }]" aria-hidden="true">
    <div class="track"><i :style="{ width: at }"></i></div>
    <span v-for="n in TOP" :key="n" :class="{ here: n === level }">P{{ n }}</span>
    <em v-if="level < TOP" :style="{ left: at }"></em>
    <div v-else class="burst"><u v-for="n in 14" :key="n" :style="{ '--turn': n * 360 / 14 + 'deg', '--far': n % 2 ? '58px' : '40px' }"></u><b class="han">密</b></div>
  </div>
</template>
