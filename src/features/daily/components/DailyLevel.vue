<script setup lang="ts">
/** The day's level as a mark on the primary school years. The secret word sends it off the end, where its dot turns into a glowing 密. */
import { BEYOND } from "../../../lib/daily";

defineProps<{ level: number }>();
</script>

<template>
  <div :class="['ladder', { beyond: level === BEYOND }]" aria-hidden="true">
    <div class="track"><i :style="{ width: level / BEYOND * 100 + '%' }"></i></div>
    <span v-for="n in BEYOND" :key="n" :class="{ here: n === Math.floor(level) + 1 }">P{{ n }}</span>
    <em v-if="level < BEYOND" :style="{ left: level / BEYOND * 100 + '%' }"></em>
    <div v-else class="burst"><u v-for="n in 14" :key="n" :style="{ '--turn': n * 360 / 14 + 'deg', '--far': n % 2 ? '58px' : '40px' }"></u><b class="han">密</b></div>
  </div>
</template>
