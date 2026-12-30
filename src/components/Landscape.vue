<script setup lang="ts">
/**
 * The view behind home and the summary (rules in lib/world.ts): sky and hills above, water below.
 * With `from`, it opens as it was then, and the sun and new colour move to where they are now.
 */
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { PARTS, grownSince, sharesFor, sunFor, thingsFor, type Growth, type Thing } from "../lib/world";

const props = withDefaults(defineProps<{ growth: Growth | null; from?: Growth | null }>(), { from: null });
const uid = useId();

const arrived = ref(!props.from);
onMounted(() => { if (!arrived.value) setTimeout(() => { arrived.value = true; }, 400); });
const at = computed(() => arrived.value ? props.growth : props.from);
const share = computed(() => {
  const shares = at.value ? sharesFor(at.value) : [];
  return Object.fromEntries(PARTS.map((p, i) => [p.id, shares[i] ?? 0]));
});
// Masking a whole layer is heavy work for a phone, so once the colour has stopped spreading, a part that is all in
// colour (or has none) goes without its mask.
const SPREAD_MS = 2000;   // as in .view .spread
const still = ref(true);
let stop: ReturnType<typeof setTimeout> | undefined;
watch(share, (now, before) => {
  if (PARTS.every(p => now[p.id] === before[p.id])) return;
  still.value = false;
  clearTimeout(stop);
  stop = setTimeout(() => { still.value = true; }, SPREAD_MS + 100);
}, { flush: "sync" });
onBeforeUnmount(() => clearTimeout(stop));
const rest = (part: string) => still.value && { whole: share.value[part] === 1, bare: share.value[part] === 0 };
const things = computed(() => at.value ? Object.values(thingsFor(at.value)).map(t => t.id) : []);
const has = (...ids: Thing["id"][]) => ids.some(id => things.value.includes(id));

// After a round, what is new gets the glow. If only colour spread, it comes from the boat instead.
const grown = computed(() => props.from && props.growth ? grownSince(props.from, props.growth).map(t => t.spot) : []);
const isNew = (spot: Thing["spot"]) => grown.value.includes(spot);
const onlyColour = computed(() => !!props.from && !!props.growth && !grown.value.length && props.growth.written > props.from.written);
const LAND = { snow: [538, 308], house: [836, 446], tree: [374, 556], second: [420, 566] } as const;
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
    <div class="sky"><i :class="['spread up', rest('sky')]" :style="{ '--share': share.sky }"></i>
      <!-- Sized by height only, so the sun and hills sit in the same place at any width. -->
      <svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMax meet">
        <defs>
          <radialGradient id="glow"><stop offset="0" stop-opacity=".95" /><stop offset=".3" stop-opacity=".6" /><stop offset=".62" stop-opacity=".2" /><stop offset="1" stop-opacity="0" /></radialGradient>
          <clipPath id="peak"><path :d="RANGES[0].d" /></clipPath>
        </defs>
        <g class="sun" :style="{ transform: `translateY(${sunY}px)` }"><circle class="halo" cx="785" cy="0" r="92" /><circle class="halo" cx="785" cy="0" r="70" /><circle cx="785" cy="0" r="50" /></g>
      </svg>
      <!-- Each range is its own layer, and its colour one more on top, so the colour can spread out from Momo's boat. -->
      <template v-for="r in RANGES" :key="r.id">
        <svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMax meet">
          <defs>
            <linearGradient :id="`${uid}-wash-${r.id}`" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" :class="['ink', r.id]" /><stop offset="1" :class="['ink', r.id]" :stop-opacity="r.id === 'near' ? .8 : .12" />
            </linearGradient>
          </defs>
          <path :d="r.d" :fill="`url(#${uid}-wash-${r.id})`" />
        </svg>
        <div :class="['spread', rest(r.id)]" :style="{ '--share': share[r.id] }">
          <svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMax meet">
            <defs>
              <linearGradient :id="`${uid}-tint-${r.id}`" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" :class="['tint', r.id]" /><stop offset="1" :class="['tint', r.id]" :stop-opacity="r.id === 'near' ? .8 : .12" />
              </linearGradient>
            </defs>
            <path :d="r.d" :fill="`url(#${uid}-tint-${r.id})`" />
          </svg>
        </div>
      </template>
      <svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMax meet">
        <g v-if="onlyColour" class="glow wide"><circle v-for="n in 3" :key="n" cx="600" cy="560" r="300" /></g>
        <!-- A few spots where things come up and grow. Whatever is new gives off a soft light. -->
        <g clip-path="url(#peak)"><path :class="['snow', { on: has('snow', 'snowcap'), low: has('snowcap') }]" d="M440 250H680V298L604 304Q594 328 582 314T562 320Q552 346 540 322T520 326T498 330L440 334Z" /></g>
        <g v-for="(at, spot) in LAND" :key="spot" :class="{ shore: spot === 'tree' || spot === 'second' }"><g v-if="isNew(spot)" class="glow"><circle v-for="n in 3" :key="n" :cx="at[0]" :cy="at[1]" r="100" /></g></g>
        <g :class="['thing', { on: has('hut') }]"><g transform="translate(836 470)"><path class="wall" d="M-14-18h28v18h-28Z" /><path class="roof" d="M-24-16q22-4 24-18q2 14 24 18Z" /></g></g>
        <g :class="['thing', { on: has('pagoda') }]"><g transform="translate(6 4)"><path class="roof" d="M796 432q34-6 34-26q0 20 34 26ZM804 446q26-4 26-12q0 8 26 12Z" /><path class="wall" d="M810 446h40v20h-40ZM814 432h32v6h-32Z" /></g></g>
        <g class="trees shore">
        <g :class="['thing', { on: has('seedling') }]"><path d="M371 584v-14q-13 1-15-12q13-1 16 8q1-14 15-15q1 15-13 17v16Z" /></g>
        <g :class="['thing', { on: has('tree') }]"><path d="M372 584v-22h-16l16-20h-10l16-22 16 22h-10l16 20h-16v22Z" /></g>
        <g :class="['thing', { on: has('second') }]"><path d="M414 590v-16h-12l12-15h-7l12-17 12 17h-7l12 15h-12v16Z" /></g>
        </g>
      </svg>
    </div>
    <!-- Drawn at a fixed size just under the header, so nothing drifts behind the name at any width. -->
    <svg class="aloft" viewBox="-300 0 600 140" width="600" height="140">
      <g class="cloud"><path d="M345 150h118a17 17 0 0 0 0-34h-9a30 30 0 0 0-56-10 22 22 0 0 0-31 14h-22a15 15 0 0 0 0 30Z" transform="translate(-428 -52) scale(.66)" /></g>
      <g class="cloud slow"><path d="M770 214h84a13 13 0 0 0 0-26h-8a22 22 0 0 0-41-6 17 17 0 0 0-23 10h-12a11 11 0 0 0 0 22Z" transform="translate(-392 -104) scale(.66)" /></g>
      <g class="birds"><path d="M-62 30q7-8 13 0q7-8 13 0M-32 47q6-6 10 0q6-6 10 0M-84 52q5-6 9 0q5-6 9 0" /></g>
      <g v-if="isNew('lanterns')" class="glow"><circle v-for="n in 3" :key="n" cx="-150" cy="96" r="62" /></g>
      <g v-for="(at, i) in ['translate(-150 96)', 'translate(166 78) scale(.8)', 'translate(-186 52) scale(.6)']" :key="at" :class="['thing', 'lanterns', { on: i ? has('lanterns') : has('lantern', 'lanterns') }]">
        <g :transform="at">
          <circle class="shine" r="22" /><path d="M-11-4q0-13 11-13t11 13l-4 15h-14Z" /><path class="rim" d="M-7 11h14v3h-14Z" />
        </g>
      </g>
    </svg>
    <div class="water"><i :class="['spread', rest('water')]" :style="{ '--share': share.water }"></i>
      <svg viewBox="0 0 1200 300" preserveAspectRatio="xMidYMin meet" :class="{ bloom: isNew('lotus') }">
        <path class="ripple" d="M352 34h70M790 26h86M470 74h52M716 84h72M330 112h48M836 120h60" />
        <g class="lotus">
        <g v-if="isNew('lotus')" class="glow"><circle v-for="n in 3" :key="n" cx="798" cy="44" r="84" /></g>
        <g :class="['thing', 'far', { on: has('lotus') }]"><path class="pad" d="M828 76a22 7 0 1 0 44 0a22 7 0 1 0-44 0ZM362 80a30 9 0 1 0 60 0a30 9 0 1 0-60 0Z" /></g>
        <g :class="['thing', { on: has('bud', 'lotus') }]"><path class="pad" d="M764 58a34 10 0 1 0 68 0a34 10 0 1 0-68 0Z" /></g>
        <g :class="['thing', { on: has('bud') }]"><path class="petal" d="M798 55q-13-9 0-29q13 20 0 29Z" /></g>
        <g :class="['thing', { on: has('lotus') }]">
          <path class="petal" d="M798 54q-24-4-26-20q14 2 20 10q-2-12 6-22q8 10 6 22q6-8 20-10q-2 16-26 20Z" />
        </g>
        </g>
      </svg>
    </div>
  </div>
</template>
