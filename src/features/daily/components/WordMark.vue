<script setup lang="ts">
/** A word's mark, in red pen. Said in words by whatever it sits beside. */
import type { WordMark } from "../../../lib/daily";
import PenMark from "./PenMark.vue";

defineProps<{ mark: WordMark; after?: number }>();
const PEN = { right: "tick", partly: "half", wrong: "cross" } as const;
</script>

<template><span :class="['word-mark', mark]"><PenMark :mark="PEN[mark]" :after="after" /></span></template>
