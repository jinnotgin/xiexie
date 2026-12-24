<script setup lang="ts">
/**
 * The view behind home and the summary (rules in lib/world.ts): sky and hills above, water below.
 * With `from`, it opens as it was then, and the sun and new colour move to where they are now.
 */
import { computed, onMounted, ref } from "vue";
import { PARTS, sharesFor, sunFor, type Growth } from "../lib/world";

const props = withDefaults(defineProps<{ growth: Growth | null; from?: Growth | null }>(), { from: null });

const arrived = ref(!props.from);
onMounted(() => { if (!arrived.value) setTimeout(() => { arrived.value = true; }, 400); });
const at = computed(() => arrived.value ? props.growth : props.from);
const share = computed(() => {
  const shares = at.value ? sharesFor(at.value) : [];
  return Object.fromEntries(PARTS.map((p, i) => [p.id, shares[i] ?? 0]));
});
const on = computed(() => Object.fromEntries(PARTS.map(p => [p.id, share.value[p.id] === 1])));
const sunY = computed(() => 505 - 235 * (at.value ? sunFor(at.value) : 0));

// One stretch of each skyline: a start, then curves (two handles and an end). Both ends are level, so it can be
// mirrored again and again to fill any width as one unbroken shape.
const TILES = 3; // on each side
const STRETCH = 1280, LEFT = -40;
const skyline = (points: number[][]) => {
  const all: number[][] = [];
  for (let t = -TILES; t <= TILES; t++) {
    const flipped = t % 2 !== 0;
    const tile = points.map(([x, y]) => [t * STRETCH + (flipped ? 2 * LEFT + STRETCH - x : x), y]);
    if (flipped) tile.reverse();
    all.push(...(t > -TILES ? tile.slice(1) : tile));
  }
  return `M${all[0][0]} 600V${all[0][1]}C${all.slice(1).map(p => p.join(" ")).join(" ")}V600Z`;
};
const RANGES = [
  { id: "peaks", d: skyline([[-40, 470], [30, 470], [110, 330], [180, 322], [250, 316], [290, 430], [360, 412], [430, 394], [460, 292], [530, 284], [590, 278], [620, 372], [690, 388], [760, 402], [800, 330], [870, 320], [950, 310], [990, 410], [1060, 416], [1120, 420], [1170, 350], [1240, 350]]) },
  { id: "hills", d: skyline([[-40, 500], [50, 500], [150, 440], [250, 470], [340, 496], [400, 506], [470, 456], [520, 420], [570, 430], [620, 468], [690, 516], [760, 496], [830, 456], [900, 420], [960, 440], [1030, 478], [1100, 512], [1160, 470], [1240, 470]]) },
  { id: "near", d: skyline([[-40, 562], [60, 562], [200, 544], [320, 570], [420, 588], [500, 574], [590, 578], [700, 582], [760, 540], [860, 530], [960, 522], [1100, 552], [1240, 552]]) },
];
</script>

<template>
  <div class="view" aria-hidden="true">
    <div class="sky"><i class="spread up" :style="{ '--share': share.sky }"></i>
      <!-- Sized by height only, so the sun and hills sit in the same place at any width. -->
      <svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMax meet">
        <defs>
          <linearGradient v-for="r in RANGES" :id="'mist-' + r.id" :key="r.id" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#fff" /><stop offset="1" stop-color="#fff" :stop-opacity="r.id === 'near' ? .8 : .12" />
          </linearGradient>
          <mask v-for="r in RANGES" :id="'fade-' + r.id" :key="r.id"><path :d="r.d" :fill="`url(#mist-${r.id})`" /></mask>
        </defs>
        <g class="sun" :style="{ transform: `translateY(${sunY}px)` }"><circle class="halo" cx="785" cy="0" r="92" /><circle class="halo" cx="785" cy="0" r="70" /><circle cx="785" cy="0" r="50" /></g>
      </svg>
      <!-- Each range is its own layer, and its colour one more on top, so the colour can spread out from Momo's boat. -->
      <template v-for="r in RANGES" :key="r.id">
        <svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMax meet"><g :mask="`url(#fade-${r.id})`"><path :d="r.d" class="base" /><path :d="r.d" :class="['ink', r.id]" /></g></svg>
        <div class="spread" :style="{ '--share': share[r.id] }"><svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMax meet"><path :d="r.d" :class="['tint', r.id]" :mask="`url(#fade-${r.id})`" /></svg></div>
      </template>
      <svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMax meet">
        <!-- Each part that has its colour back also brings something to look at. -->
        <g :class="['extra', { on: on.hills }]"><g transform="translate(-24 14)"><path class="roof" d="M796 432q34-6 34-26q0 20 34 26ZM804 446q26-4 26-12q0 8 26 12Z" /><path class="wall" d="M810 446h40v20h-40ZM814 432h32v6h-32Z" /></g></g>
        <g :class="['extra', 'trees', { on: on.near }]"><path d="M372 584v-22h-16l16-20h-10l16-22 16 22h-10l16 20h-16v22ZM414 590v-16h-12l12-15h-7l12-17 12 17h-7l12 15h-12v16Z" /></g>
      </svg>
    </div>
    <!-- Drawn at a fixed size just under the header, so nothing drifts behind the name at any width. -->
    <svg class="aloft" viewBox="-300 0 600 140" width="600" height="140">
      <g class="cloud"><path d="M345 150h118a17 17 0 0 0 0-34h-9a30 30 0 0 0-56-10 22 22 0 0 0-31 14h-22a15 15 0 0 0 0 30Z" transform="translate(-428 -52) scale(.66)" /></g>
      <g class="cloud slow"><path d="M770 214h84a13 13 0 0 0 0-26h-8a22 22 0 0 0-41-6 17 17 0 0 0-23 10h-12a11 11 0 0 0 0 22Z" transform="translate(-392 -104) scale(.66)" /></g>
      <g class="birds"><path d="M-62 30q7-8 13 0q7-8 13 0M-32 47q6-6 10 0q6-6 10 0M-84 52q5-6 9 0q5-6 9 0" /></g>
      <g :class="['extra', 'lanterns', { on: on.sky }]">
        <g v-for="at in ['translate(-150 96)', 'translate(166 78) scale(.8)', 'translate(-186 52) scale(.6)']" :key="at" :transform="at">
          <circle class="glow" r="22" /><path d="M-11-4q0-13 11-13t11 13l-4 15h-14Z" /><path class="rim" d="M-7 11h14v3h-14Z" />
        </g>
      </g>
    </svg>
    <div class="water"><i class="spread" :style="{ '--share': share.water }"></i>
      <svg viewBox="0 0 1200 300" preserveAspectRatio="xMidYMin meet">
        <path class="ripple" d="M352 34h70M790 26h86M470 74h52M716 84h72M330 112h48M836 120h60" />
        <g :class="['extra', 'lotus', { on: on.water }]">
          <path class="pad" d="M764 58a34 10 0 1 0 68 0a34 10 0 1 0-68 0ZM828 76a22 7 0 1 0 44 0a22 7 0 1 0-44 0ZM362 80a30 9 0 1 0 60 0a30 9 0 1 0-60 0Z" />
          <path class="petal" d="M798 54q-24-4-26-20q14 2 20 10q-2-12 6-22q8 10 6 22q6-8 20-10q-2 16-26 20Z" />
        </g>
      </svg>
    </div>
  </div>
</template>
