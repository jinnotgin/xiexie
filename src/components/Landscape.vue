<script setup lang="ts">
/**
 * The view behind home and the summary (rules in lib/world.ts): sky and hills above, water below.
 * With `from`, it opens as it was then, and the sun and new colour move to where they are now.
 */
import { computed, onMounted, ref } from "vue";
import { PARTS, partsFor, sunFor, type Growth } from "../lib/world";

const props = withDefaults(defineProps<{ growth: Growth | null; from?: Growth | null }>(), { from: null });

const arrived = ref(!props.from);
onMounted(() => { if (!arrived.value) setTimeout(() => { arrived.value = true; }, 400); });
const at = computed(() => arrived.value ? props.growth : props.from);
const on = computed(() => Object.fromEntries(PARTS.map((p, i) => [p.id, !!at.value && i < partsFor(at.value)])));
const sunY = computed(() => 505 - 235 * (at.value ? sunFor(at.value) : 0));

const RANGES = [
  { id: "peaks", d: "M-40 600V470C40 440 110 330 180 322C250 316 290 430 360 412C430 394 460 292 530 284C590 278 620 372 690 388C760 402 800 330 870 320C950 310 990 410 1060 416C1120 420 1170 360 1240 350V600Z" },
  { id: "hills", d: "M-40 600V500C60 470 150 440 250 470C340 496 400 506 470 456C520 420 570 430 620 468C690 516 760 496 830 456C900 420 960 440 1030 478C1100 512 1170 490 1240 470V600Z" },
  { id: "near", d: "M-40 600V562C80 536 200 544 320 570C420 588 500 574 590 578C700 582 760 540 860 530C960 522 1060 566 1240 552V600Z" },
];
</script>

<template>
  <div class="view" aria-hidden="true">
    <div class="sky"><i :class="{ on: on.sky }"></i>
      <svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMax slice">
        <defs>
          <linearGradient v-for="r in RANGES" :id="'mist-' + r.id" :key="r.id" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#fff" /><stop offset="1" stop-color="#fff" :stop-opacity="r.id === 'near' ? .8 : .12" />
          </linearGradient>
          <mask v-for="r in RANGES" :id="'fade-' + r.id" :key="r.id"><path :d="r.d" :fill="`url(#mist-${r.id})`" /></mask>
        </defs>
        <circle class="sun" cx="700" cy="0" r="50" :style="{ transform: `translateY(${sunY}px)` }" />
        <g v-for="r in RANGES" :key="r.id" :mask="`url(#fade-${r.id})`">
          <path :d="r.d" class="base" /><path :d="r.d" :class="['ink', r.id]" /><path :d="r.d" :class="['tint', r.id, { on: on[r.id] }]" />
        </g>
      </svg>
    </div>
    <div class="water"><i :class="{ on: on.water }"></i></div>
  </div>
</template>
