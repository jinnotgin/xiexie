<script setup lang="ts">
/** The word's mark, ringed in red. The number runs up to it while the ring is drawn. */
import { onBeforeUnmount, onMounted, ref } from "vue";
import { reduceMotion } from "../../../lib/dom";
import PenMark from "./PenMark.vue";

const props = defineProps<{ score: number; after: number }>();
const RUN_MS = 650;
const shown = ref(reduceMotion ? props.score : 0);
const begun = ref(reduceMotion);
let frame = 0;

onMounted(() => {
  if (reduceMotion) return;
  const start = performance.now() + props.after;
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / RUN_MS);
    if (t >= 0) { begun.value = true; shown.value = Math.round(props.score * (1 - (1 - t) ** 3)); }
    if (t < 1) frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
});
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>

<template><span class="score" aria-hidden="true"><PenMark mark="ring" :after="after" /><span v-show="begun">{{ shown }}</span></span></template>
