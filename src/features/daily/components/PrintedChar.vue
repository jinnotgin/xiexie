<script setup lang="ts">
/** A character as it should be written, from the stroke data, in the text colour. */
import { charData } from "../../../lib/chardata";

const props = defineProps<{ char: string; writeAfter?: number }>();   // `writeAfter`: written stroke by stroke from then, in ms
const strokes = (charData()[props.char] as { strokes: string[] }).strokes;
</script>

<template><svg class="printed" viewBox="0 0 1024 1024" aria-hidden="true"><g transform="translate(0 900) scale(1 -1)"><path v-for="(d, i) in strokes" :key="i" :d="d" :class="{ stroke: writeAfter }" :style="writeAfter ? { animationDelay: writeAfter + i * 110 + 'ms' } : undefined" /></g></svg></template>
