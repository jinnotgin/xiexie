<script setup lang="ts">
/** The classroom blackboard: which 听写 it is today, and what it takes. */
import { computed } from "vue";
import { COUNT, dailyNumber } from "../../../lib/daily";
import { useDailyStore } from "../stores/daily";

const daily = useDailyStore();
const day = computed(() => new Date(daily.saved.daily!.day + "T00:00:00Z"));
const date = computed(() => `${day.value.getUTCMonth() + 1}月${day.value.getUTCDate()}日`);
const weekday = computed(() => "星期" + "日一二三四五六"[day.value.getUTCDay()]);
const written = computed(() => Math.min(COUNT, daily.saved.attempts.length));
</script>

<template>
  <div class="blackboard">
    <div class="han" aria-hidden="true"><span>{{ date }}</span><span>{{ weekday }}</span></div>
    <h2 id="daily-title" class="han">听写 #{{ dailyNumber(daily.saved.daily!.day) }}</h2>
    <p>{{ written ? `${written} of ${COUNT} written` : "5 words, P1 to P6. Get your level." }}</p>
  </div>
</template>
