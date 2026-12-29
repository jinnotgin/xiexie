<script setup lang="ts">
/** How today's five went, and where that stands. The standings are brought up to date each time it's shown. */
import { computed, onMounted, ref } from "vue";
import { barOf, MAX_POINTS, standingLine } from "../../../lib/daily";
import { track } from "../../../lib/analytics";
import { useDailyStore } from "../stores/daily";
import { useTimers } from "../../../composables/useTimers";

defineProps<{ endsIn: string }>();
const daily = useDailyStore();
const { later } = useTimers();
const r = computed(() => daily.saved.result!);
const s = computed(() => r.value.standing);
const tiles = computed(() => [...r.value.words, ...(r.value.bonus === null ? [] : [r.value.bonus])].map((score, i) => ({ score, w: daily.words[i].w })));
const onBoard = computed(() => s.value?.top.some(t => t.you));
const best = computed(() => Math.max(...daily.saved.past.map(p => p.match)));
const line = computed(() => {
  return standingLine(s.value) ?? (daily.saved.past.length > 1 ? (best.value > r.value.match ? `Your best is ${best.value}%` : "Your best so far") : "Your first one done");
});

const copied = ref(false);
async function share() {
  const day = new Date(r.value.day + "T00:00:00Z").toLocaleDateString("en-SG", { day: "numeric", month: "short", timeZone: "UTC" });
  const marks = r.value.words.map(n => n >= 85 ? "🟩" : n > 0 ? "🟨" : "⬜").join("") + (r.value.bonus === null ? "" : " 密");
  const text = [`写写 Daily, ${day}`, `${r.value.match}% match${s.value && s.value.better >= 20 ? `, better than ${s.value.better}%` : ""}`, marks, location.origin].join("\n");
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
    <p>{{ line }}</p>
    <ul class="scores" aria-label="Your words">
      <li v-for="(t, i) in tiles" :key="t.w" :class="{ bonus: i === 5 }"><span class="han">{{ t.w }}</span><small>{{ t.score }}<span v-if="i === 5" class="unseen"> for the secret word</span></small></li>
    </ul>
    <button class="btn primary big" id="share" @click="share">{{ copied ? "Copied" : "Share" }}</button>
  </section>
  <section class="card" id="daily-board" aria-labelledby="board-title">
    <header><h2 id="board-title">Leaderboard</h2><small v-if="s">New words in {{ endsIn }}</small></header>
    <template v-if="s">
      <div class="spread-out" role="img" :aria-label="`Everyone's points today. You have ${r.points} of ${MAX_POINTS}.`">
        <div><i v-for="(n, i) in s.bars" :key="i" :class="{ me: i === barOf(r.points) }" :style="{ height: n ? Math.max(4, n) + '%' : '2px' }"></i></div>
        <p><span>0</span><span>You: {{ r.points }} points</span><span>{{ MAX_POINTS }}</span></p>
      </div>
      <ol class="board" aria-label="Today's leaderboard">
        <li v-for="t in s.top" :key="t.rank + t.name + t.you" :class="{ you: t.you }"><span>{{ t.rank }}</span><b>{{ t.you ? "You, " : "" }}{{ t.name }}</b><em v-if="t.bonus" class="han" title="Found the secret word">密</em><strong>{{ t.points }}</strong></li>
        <li v-if="!onBoard" class="you apart"><span>{{ s.rank }}</span><b>You, {{ r.name }}</b><em v-if="r.bonus !== null" class="han" title="Found the secret word">密</em><strong>{{ r.points }}</strong></li>
      </ol>
    </template>
    <p v-else class="note">You're <b>{{ r.name }}</b>. It opens once a few more people have written today's words.</p>
  </section>
</template>
