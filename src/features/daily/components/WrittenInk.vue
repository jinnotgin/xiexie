<script setup lang="ts">
/** Someone's own writing, drawn small: ink in a 1000-wide box. */
import type { Ink } from "../../../lib/daily";

defineProps<{ ink: Ink }>();
// A dot is one point, which draws nothing until it is a line to itself.
const line = (s: Ink[number]) => (s.length > 1 ? s : [...s, ...s]).map(p => p.map(Math.round).join()).join(" ");
</script>

<template>
  <svg class="written" viewBox="0 0 1000 1000" aria-hidden="true"><polyline v-for="(s, i) in ink" :key="i" :points="line(s)" /></svg>
</template>
