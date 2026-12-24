<script setup lang="ts">
/** How today's five went, and where that stands. Also reached later from home, with the standings brought up to date. */
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { barOf, MAX_POINTS, standingLine } from "../../lib/daily";
import { track } from "../../lib/analytics";
import { useDailyStore } from "../../features/daily/stores/daily";
import { useTimers } from "../../composables/useTimers";
import Icon from "../../components/Icon.vue";

const daily = useDailyStore();
const router = useRouter();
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
  <section id="daily-result">
    <div class="topbar"><button class="close" aria-label="Back home" @click="router.push({ name: 'home' })"><Icon name="close" /></button></div>
    <header>
      <h1><strong>{{ r.match }}%</strong> match</h1>
      <p>{{ line }}</p>
    </header>
    <ul class="scores" aria-label="Your words">
      <li v-for="(t, i) in tiles" :key="t.w" :class="{ bonus: i === 5 }"><span class="han">{{ t.w }}</span><small>{{ t.score }}<span v-if="i === 5" class="unseen"> for the secret word</span></small></li>
    </ul>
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
    <p v-else class="note early">You're <b>{{ r.name }}</b> on the leaderboard. It opens once a few more people have written today's words.</p>
    <div class="dock"><button class="btn primary big" id="share" @click="share">{{ copied ? "Copied" : "Share" }}</button><button class="quiet" id="home-btn" @click="router.push({ name: 'home' })">Done</button></div>
  </section>
</template>
