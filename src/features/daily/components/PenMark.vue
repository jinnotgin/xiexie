<script setup lang="ts">
/** The teacher's red pen: a tick, a ring around a mistake, or a line through a blank. Fills its box. */
const MARKS = {
  tick: "M14 56C24 62 32 72 38 84C48 54 64 30 90 12",
  ring: "M60 6C22 0 2 26 4 54C6 86 34 98 58 95C88 91 99 66 95 42C91 16 70 4 40 9",
  line: "M8 62C34 54 62 46 93 36",
};
defineProps<{ mark: keyof typeof MARKS; after?: number }>();   // `after`: when the pen comes down, in ms
</script>

<template><svg :class="['pen-mark', mark]" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path :d="MARKS[mark]" pathLength="1" :style="{ animationDelay: (after ?? 0) + 'ms' }" /></svg></template>
