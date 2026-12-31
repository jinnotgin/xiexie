<script setup lang="ts">
/** How today's five went, and where that stands. The standings are brought up to date each time it's shown. */
import { computed, onMounted } from "vue";
import { COUNT, TOP, clockTime, dailyNumber, isRight, levelName, levelOf, standingLine } from "../../../lib/daily";
import { useDailyStore } from "../stores/daily";
import Icon from "../../../components/Icon.vue";
import DailyMarks from "./DailyMarks.vue";
import DailyShare from "./DailyShare.vue";
import DailyStanding from "./DailyStanding.vue";

defineProps<{ endsIn: string }>();
const daily = useDailyStore();
const r = computed(() => daily.saved.result!);
const s = computed(() => r.value.standing);
const number = computed(() => `听写 #${dailyNumber(r.value.day)}`);
const level = computed(() => levelOf(r.value.words, r.value.bonus));

/** Coming straight from the result's own screen. */
const still = document.documentElement.classList.contains("gliding");
onMounted(() => { daily.load(true); });
</script>

<template>
  <section :class="['card', { beyond: level === TOP, still }]" id="daily-result" aria-labelledby="daily-title">
    <h2 id="daily-title"><small><span class="han">{{ number }}</span><span v-if="r.ms" class="clock"><Icon name="stopwatch" /><span class="unseen">Time writing </span>{{ clockTime(r.ms) }}</span></small>{{ level === TOP ? "Beyond Primary 6" : levelName(level) }}</h2>
    <p>{{ r.words.filter(isRight).length }} of {{ COUNT }} right · <span>New words in {{ endsIn }}</span></p>
    <DailyMarks :result="r" />
    <DailyShare :result="r" />
  </section>
  <section v-if="s" class="card" id="daily-board">
    <details class="names" open><summary>How you compare</summary><p class="better">{{ standingLine(s) }}</p><DailyStanding :result="r" /></details>
  </section>
</template>
