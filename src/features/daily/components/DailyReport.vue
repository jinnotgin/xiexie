<script setup lang="ts">
/**
 * The end of the test: the result on a screen of its own, before it takes its place on home. Everything is on the card
 * from the start, at Primary 1. Each word's score then takes the bar up and rolls the level's number on (the
 * whole line, for going beyond Primary 6), and Momo reacts to the last one.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { COUNT, TOP, isRight, levelName, levelOf, standingLine, upTo, type DailyResult } from "../../../lib/daily";
import { LINES, pick } from "../../../lib/momo";
import { confetti, reduceMotion } from "../../../lib/dom";
import { useTimers } from "../../../composables/useTimers";
import Momo from "../../../components/Momo.vue";
import DailyMarks from "./DailyMarks.vue";
import DailyShare from "./DailyShare.vue";

const START_MS = 450, STEP_MS = 320, LAND_MS = 420;   // the first waits for the card to arrive, the last for the bar to settle

const props = defineProps<{ result: DailyResult }>();
defineEmits<{ done: []; more: [] }>();
const all = props.result.words.length + (props.result.bonus === null ? 0 : 1);
const shown = ref(reduceMotion ? all : 0);
const landed = ref(reduceMotion);
const sofar = computed(() => upTo(props.result, shown.value));
const level = computed(() => levelOf(sofar.value.words, sofar.value.bonus));
const right = computed(() => sofar.value.words.filter(isRight).length);
const nameOf = (n: number) => n === TOP ? "Beyond Primary 6" : levelName(n);

const final = levelOf(props.result.words, props.result.bonus), finalRight = props.result.words.filter(isRight).length;
const reaction = pick(final === TOP ? LINES.reportTop : finalRight === COUNT ? LINES.reportAll : finalRight ? LINES.reportSome : LINES.reportNone);

const title = ref<HTMLElement>();
const { later } = useTimers();
let burst: HTMLElement | undefined;
function step() {
  if (shown.value < all) { shown.value++; later(step, shown.value < all ? STEP_MS : LAND_MS); return; }
  landed.value = true;
  if (finalRight === COUNT) burst = confetti();
}
onMounted(() => {
  title.value?.focus({ preventScroll: true });
  if (!landed.value) later(step, START_MS);
});
onBeforeUnmount(() => burst?.remove());
</script>

<template>
  <div class="moment" id="report">
    <p class="aside"><Momo :mood="landed && finalRight === COUNT ? 'wow' : 'happy'" /><Transition name="line" mode="out-in"><span :key="+landed">{{ landed ? reaction : "Let's see…" }}</span></Transition></p>
    <section :class="['card', { beyond: level === TOP }]" aria-labelledby="report-title">
      <h1 id="report-title" ref="title" tabindex="-1" :aria-label="nameOf(final)"><small>{{ landed && !finalRight ? "Good try!" : level === TOP ? "You went" : "You reached" }}</small><span :class="['level', { landed }]"><Transition name="roll"><b v-if="level === TOP" key="beyond" class="past">{{ nameOf(level) }}</b><b v-else key="year">Primary&nbsp;<span class="digit"><Transition name="roll"><i :key="level">{{ level }}</i></Transition></span></b></Transition></span></h1>
      <p>{{ right }} of {{ COUNT }} right<template v-if="result.standing"> · <span>{{ standingLine(result.standing) }}</span></template></p>
      <DailyMarks :result="result" :shown="shown" />
    </section>
    <div class="moment-actions"><DailyShare :result="result" /><div class="dock"><button class="btn big" id="report-more" @click="$emit('more')">Practise 10 words</button><button class="quiet" id="report-done" @click="$emit('done')">Done</button></div></div>
  </div>
</template>
