<script setup lang="ts">
/** How today's five went, and where that stands. The standings are brought up to date each time it's shown. */
import { computed, onMounted, ref } from "vue";
import { COUNT, TOP, clockTime, dailyNumber, isRight, levelName, levelOf, neatness, shareText, standingLine } from "../../../lib/daily";
import { track } from "../../../lib/analytics";
import { useDailyStore } from "../stores/daily";
import Icon from "../../../components/Icon.vue";
import DailyLevel from "./DailyLevel.vue";
import DailyStanding from "./DailyStanding.vue";
import { useTimers } from "../../../composables/useTimers";

defineProps<{ endsIn: string }>();
const daily = useDailyStore();
const { later } = useTimers();
const r = computed(() => daily.saved.result!);
const s = computed(() => r.value.standing);
const tiles = computed(() => [...r.value.words, ...(r.value.bonus === null ? [] : [r.value.bonus])].map((score, i) => ({ score, w: daily.words[i].w })));
const number = computed(() => `听写 #${dailyNumber(r.value.day)}`);
const level = computed(() => levelOf(r.value.words, r.value.bonus));

const copied = ref(false);
async function share() {
  const text = shareText(r.value, location.origin + "/daily");
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try { await navigator.share({ text }); track("daily_shared", { how: "sheet" }); } catch { /* closed without sharing */ }
    return;
  }
  try { await navigator.clipboard.writeText(text); } catch { return; }
  track("daily_shared", { how: "copied" });
  copied.value = true;
  later(() => { copied.value = false; }, 2000);
}

onMounted(() => { daily.load(true); });
</script>

<template>
  <section :class="['card', { beyond: level === TOP }]" id="daily-result" aria-labelledby="daily-title">
    <h2 id="daily-title"><small><span class="han">{{ number }}</span><span v-if="r.ms" class="clock"><Icon name="stopwatch" /><span class="unseen">Time writing </span>{{ clockTime(r.ms) }}</span></small>{{ level === TOP ? "Beyond Primary 6" : levelName(level) }}</h2>
    <p>{{ r.words.filter(isRight).length }} of {{ COUNT }} right · <span>New words in {{ endsIn }}</span></p>
    <DailyLevel :level="level" :neat="neatness(r.words)" />
    <ul class="scores" aria-label="Your words">
      <li v-for="(t, i) in tiles" :key="t.w" :class="{ bonus: i === COUNT, missed: !isRight(t.score) }"><span class="han">{{ t.w }}</span><small>{{ t.score }}<span v-if="!isRight(t.score)" class="unseen">, not right</span></small></li>
    </ul>
    <button class="btn primary big" id="share" @click="share"><Icon name="share" />{{ copied ? "Copied" : "Share my result" }}</button>
  </section>
  <section v-if="s" class="card" id="daily-board">
    <details class="names" open><summary>How you compare</summary><p class="better">{{ standingLine(s) }}</p><DailyStanding :result="r" /></details>
  </section>
</template>
