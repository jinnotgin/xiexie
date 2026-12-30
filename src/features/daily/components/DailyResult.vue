<script setup lang="ts">
/** How today's five went, and where that stands. The standings are brought up to date each time it's shown. */
import { computed, onMounted, ref } from "vue";
import { BEYOND, dailyNumber, isRight, levelName, levelOf, standingLine } from "../../../lib/daily";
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
  const marks = r.value.words.map(n => n >= 85 ? "🟩" : n > 0 ? "🟨" : "⬜").join("") + (r.value.bonus === null ? "" : " 密");
  const text = [`写写 ${number.value}: ${levelName(level.value)}`, `${r.value.match}% match`, marks, location.origin + "/daily"].join("\n");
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
  <section :class="['card', { beyond: level === BEYOND }]" id="daily-result" aria-labelledby="daily-title">
    <h2 id="daily-title"><small><span class="han">{{ number }}</span>{{ level === BEYOND ? " Secret word found" : "" }}</small>{{ levelName(level) }}</h2>
    <p>{{ r.match }}% match · New words in {{ endsIn }}</p>
    <DailyLevel :level="level" />
    <ul class="scores" aria-label="Your words">
      <li v-for="(t, i) in tiles" :key="t.w" :class="{ bonus: i === 5, missed: !isRight(t.score) }"><span class="han">{{ t.w }}</span><small>{{ t.score }}<span v-if="!isRight(t.score)" class="unseen">, not right</span></small></li>
    </ul>
    <button class="btn primary big" id="share" @click="share"><Icon name="share" />{{ copied ? "Copied" : "Share my result" }}</button>
  </section>
  <section v-if="s" class="card" id="daily-board">
    <details class="names" open><summary>How did others do?</summary><p v-if="standingLine(s)">{{ standingLine(s) }}</p><DailyStanding :result="r" /></details>
  </section>
</template>
