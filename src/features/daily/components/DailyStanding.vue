<script setup lang="ts">
/** Where the day's points stand: a curve of everyone's, coloured up to the player's own. The names are a tap away, on days with enough of them. */
import { computed } from "vue";
import { BARS, MAX_POINTS, standingLine, type DailyResult } from "../../../lib/daily";

const props = defineProps<{ result: DailyResult }>();
const s = computed(() => props.result.standing!);
const onBoard = computed(() => s.value.top.some(t => t.you));

const W = 300, H = 100, BAR = MAX_POINTS / BARS, SPREAD = 1.1 * BAR;
// Few people score near nothing, so the curve starts a little below the lowest score there is.
const from = computed(() => Math.max(0, Math.min(MAX_POINTS / 2, (s.value.bars.findIndex(n => n > 0) - 2) * BAR)));
const curve = computed(() => {
  const height = (points: number) => s.value.bars.reduce((sum, n, i) => sum + n * Math.exp(-(((points - (i + .5) * BAR) / SPREAD) ** 2) / 2), 0);
  const at = Array.from({ length: 61 }, (_, i) => from.value + (MAX_POINTS - from.value) * i / 60);
  const most = Math.max(...at.map(height));
  const y = (points: number) => H - 4 - height(points) / most * (H - 8);
  return { line: at.map((p, i) => `${i ? "L" : "M"}${(i * W / 60).toFixed(1)} ${y(p).toFixed(1)}`).join(""), you: y(props.result.points) };
});
const x = computed(() => Math.max(0, props.result.points - from.value) / (MAX_POINTS - from.value) * 100);
</script>

<template>
  <div class="standing" role="img" :aria-label="`${standingLine(s)}. You have ${result.points} of ${MAX_POINTS} points.`">
    <div class="curve">
      <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none">
        <path class="all" :d="`${curve.line}V${H}H0Z`" />
        <path class="below" :d="`${curve.line}V${H}H0Z`" :style="{ clipPath: `inset(0 ${100 - x}% 0 0)` }" />
        <path class="edge" :d="curve.line" />
      </svg>
      <i :style="{ left: x + '%', top: curve.you + '%' }"></i>
      <b :style="{ left: `clamp(32px,${x}%,100% - 32px)`, top: curve.you + '%' }">You, {{ result.points }}</b>
    </div>
    <p><span>{{ from }}</span><span>{{ MAX_POINTS }} points</span></p>
  </div>
  <details v-if="s.top.length" class="names">
    <summary>Today's top {{ s.top.length }}</summary>
    <ol class="board">
      <li v-for="t in s.top" :key="t.rank + t.name + t.you" :class="{ you: t.you }"><span>{{ t.rank }}</span><b>{{ t.you ? "You, " : "" }}{{ t.name }}</b><em v-if="t.bonus" class="han" title="Found the secret word">密</em><strong>{{ t.points }}</strong></li>
      <li v-if="!onBoard" class="you apart"><span>{{ s.rank }}</span><b>You, {{ result.name }}</b><em v-if="result.bonus !== null" class="han" title="Found the secret word">密</em><strong>{{ result.points }}</strong></li>
    </ol>
  </details>
</template>
