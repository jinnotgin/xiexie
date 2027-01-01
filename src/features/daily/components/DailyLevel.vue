<script setup lang="ts">
/** The day's level as a mark on the primary school years, further along its year the neater the writing. The secret word sends it off the end, where its dot turns into a glowing 密. */
import { computed, onMounted, ref, watch } from "vue";
import { TOP } from "../../../lib/daily";
import { reduceMotion } from "../../../lib/dom";

const props = defineProps<{ level: number; neat: number }>();
const YEARS = TOP - 1;
// Primary 1 means nothing was right, so there's no neatness to go by: the middle of its year.
const at = computed(() => props.level === TOP ? 1 : (props.level - .92 + .84 * (props.level === 1 ? .5 : props.neat)) / YEARS);
/** The bar and the dot's holder are both as long as the track, and slide back from its end. Only transforms: they don't lay the page out again. */
const slide = (x: number) => `translateX(${((x - 1) * 100).toFixed(3)}%)`;

const fill = ref<HTMLElement>(), mark = ref<HTMLElement>();
const PULL = 7, SETTLE_MS = 1100, FRAMES = 44;   // how hard a new level pulls the bar (1/s), and when it's as good as there
let long = 0;   // the bar's length, which going beyond changes
onMounted(() => { long = fill.value!.offsetWidth; });
let moving: Animation[] = [], path: ((t: number) => { x: number; v: number }) | undefined;
/** Heads for a new level like a weight on a spring, keeping the speed it already has: scores that come one after another make one movement. */
watch(at, (to, from) => {
  if (reduceMotion) return;
  const running = moving[0]?.playState === "running", now = running && path ? path(Number(moving[0].currentTime) / 1000) : { x: from, v: 0 };
  const was = long / (long = fill.value!.offsetWidth) || 1;
  const gap = now.x * was - to, push = now.v * was + PULL * gap;
  const next = path = t => {
    const fade = Math.exp(-PULL * t);
    return { x: to + (gap + push * t) * fade, v: (push - PULL * (gap + push * t)) * fade };
  };
  const frames = Array.from({ length: FRAMES + 1 }, (_, i) => ({ transform: slide(i === FRAMES ? to : next(i / FRAMES * SETTLE_MS / 1000).x) }));
  moving.forEach(m => m.cancel());
  moving = [fill.value, mark.value].flatMap(el => el ? [el.animate(frames, SETTLE_MS)] : []);
}, { flush: "post" });
</script>

<template>
  <div :class="['ladder', { beyond: level === TOP }]" aria-hidden="true">
    <div class="track"><i ref="fill" :style="{ transform: slide(at) }"></i></div>
    <span v-for="n in YEARS" :key="n" :class="{ here: n === Math.min(level, YEARS) }">P{{ n }}</span>
    <div v-if="level < TOP" ref="mark" class="pin" :style="{ transform: slide(at) }"><em></em></div>
    <div v-else class="burst"><u v-for="n in 14" :key="n" :style="{ '--turn': n * 360 / 14 + 'deg', '--far': n % 2 ? '58px' : '40px' }"></u><b class="han">密</b></div>
  </div>
</template>
