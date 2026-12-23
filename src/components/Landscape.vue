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
        <g class="sun" :style="{ transform: `translateY(${sunY}px)` }"><circle class="halo" cx="700" cy="0" r="92" /><circle class="halo" cx="700" cy="0" r="70" /><circle cx="700" cy="0" r="50" /></g>
        <g class="cloud"><path d="M345 150h118a17 17 0 0 0 0-34h-9a30 30 0 0 0-56-10 22 22 0 0 0-31 14h-22a15 15 0 0 0 0 30Z" /></g>
        <g class="cloud slow"><path d="M770 214h84a13 13 0 0 0 0-26h-8a22 22 0 0 0-41-6 17 17 0 0 0-23 10h-12a11 11 0 0 0 0 22Z" /></g>
        <g class="birds"><path d="M520 176q9-10 17 0q9-10 17 0M560 200q7-8 13 0q7-8 13 0M492 208q6-7 11 0q6-7 11 0" /></g>
        <g v-for="r in RANGES" :key="r.id" :mask="`url(#fade-${r.id})`">
          <path :d="r.d" class="base" /><path :d="r.d" :class="['ink', r.id]" /><path :d="r.d" :class="['tint', r.id, { on: on[r.id] }]" />
        </g>
        <!-- Each part that has its colour back also brings something to look at. -->
        <g :class="['extra', { on: on.hills }]"><g transform="translate(-52 30)"><path class="roof" d="M796 432q34-6 34-26q0 20 34 26ZM804 446q26-4 26-12q0 8 26 12Z" /><path class="wall" d="M810 446h40v20h-40ZM814 432h32v6h-32Z" /></g></g>
        <g :class="['extra', 'trees', { on: on.near }]"><path d="M372 584v-22h-16l16-20h-10l16-22 16 22h-10l16 20h-16v22ZM414 590v-16h-12l12-15h-7l12-17 12 17h-7l12 15h-12v16Z" /></g>
        <g :class="['extra', 'lanterns', { on: on.sky }]"><path d="M452 262q14-9 28 0v24q-14 9-28 0ZM628 128q11-7 22 0v19q-11 7-22 0ZM782 296q12-8 24 0v21q-12 8-24 0Z" /></g>
      </svg>
    </div>
    <div class="water"><i :class="{ on: on.water }"></i>
      <svg viewBox="0 0 1200 300" preserveAspectRatio="xMidYMin slice">
        <path class="ripple" d="M352 34h70M790 26h86M470 74h52M716 84h72M330 112h48M836 120h60" />
        <g :class="['extra', 'lotus', { on: on.water }]">
          <path class="pad" d="M764 58a34 10 0 1 0 68 0a34 10 0 1 0-68 0ZM828 76a22 7 0 1 0 44 0a22 7 0 1 0-44 0ZM362 80a30 9 0 1 0 60 0a30 9 0 1 0-60 0Z" />
          <path class="petal" d="M798 54q-24-4-26-20q14 2 20 10q-2-12 6-22q8 10 6 22q6-8 20-10q-2 16-26 20Z" />
        </g>
      </svg>
    </div>
  </div>
</template>
