<script setup lang="ts">
/** How today's five went, and where that stands. The standings are brought up to date each time it's shown. */
import { computed, onMounted, ref } from "vue";
import { standingLine } from "../../../lib/daily";
import { track } from "../../../lib/analytics";
import { useDailyStore } from "../stores/daily";
import DailyStanding from "./DailyStanding.vue";
import { useTimers } from "../../../composables/useTimers";

defineProps<{ endsIn: string }>();
const daily = useDailyStore();
const { later } = useTimers();
const r = computed(() => daily.saved.result!);
const s = computed(() => r.value.standing);
const tiles = computed(() => [...r.value.words, ...(r.value.bonus === null ? [] : [r.value.bonus])].map((score, i) => ({ score, w: daily.words[i].w })));
const best = computed(() => Math.max(...daily.saved.past.map(p => p.match)));
const line = computed(() => daily.saved.past.length > 1 ? (best.value > r.value.match ? `Your best is ${best.value}%` : "Your best so far") : "Your first one done");

const copied = ref(false);
async function share() {
  const day = new Date(r.value.day + "T00:00:00Z").toLocaleDateString("en-SG", { day: "numeric", month: "short", timeZone: "UTC" });
  const marks = r.value.words.map(n => n >= 85 ? "🟩" : n > 0 ? "🟨" : "⬜").join("") + (r.value.bonus === null ? "" : " 密");
  const text = [`写写 Daily, ${day}`, `${r.value.match}% match${s.value && s.value.better >= 20 ? `, better than ${s.value.better}%` : ""}`, marks, location.origin + "/daily"].join("\n");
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
  <section class="card" id="daily-result" aria-labelledby="daily-title">
    <h2 id="daily-title"><strong>{{ r.match }}%</strong> match</h2>
    <p>{{ line }} · New words in {{ endsIn }}</p>
    <ul class="scores" aria-label="Your words">
      <li v-for="(t, i) in tiles" :key="t.w" :class="{ bonus: i === 5 }"><span class="han">{{ t.w }}</span><small>{{ t.score }}<span v-if="i === 5" class="unseen"> for the secret word</span></small></li>
    </ul>
    <button class="btn big" id="share" @click="share">{{ copied ? "Copied" : "Share" }}</button>
  </section>
  <section class="card" id="daily-board" aria-labelledby="board-title">
    <template v-if="s">
      <header><h2 id="board-title">{{ standingLine(s) }}</h2></header>
      <DailyStanding :result="r" />
    </template>
    <template v-else>
      <header><h2 id="board-title">Where you stand</h2></header>
      <p class="note">You're one of the first, <b>{{ r.name }}</b>. This fills in once there are more rounds to compare yours with.</p>
    </template>
  </section>
</template>
