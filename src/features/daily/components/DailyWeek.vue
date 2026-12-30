<script setup lang="ts">
/** The last seven days of the daily on this device, today at the end. */
import { computed } from "vue";
import { TOP, levelName } from "../../../lib/daily";
import { useDailyStore } from "../stores/daily";

const daily = useDailyStore();
const days = computed(() => {
  const today = Date.parse(daily.saved.daily!.day + "T00:00:00Z");
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today - (6 - i) * 86400000), day = d.toISOString().slice(0, 10);
    const name = (weekday: "narrow" | "long") => d.toLocaleDateString("en-SG", { weekday, timeZone: "UTC" });
    return { day, short: name("narrow"), long: i === 6 ? "Today" : name("long"), level: daily.saved.past.find(p => p.day === day)?.level };
  });
});
const best = computed(() => Math.max(...daily.saved.past.map(p => p.level ?? 0)));
</script>

<template>
  <section class="card" id="daily-week" aria-labelledby="week-title">
    <header><h2 id="week-title">Your week</h2><small>Best so far {{ levelName(best) }}</small></header>
    <ol class="week">
      <li v-for="(d, i) in days" :key="d.day" :class="{ today: i === 6, played: d.level !== undefined, beyond: d.level === TOP }">
        <span aria-hidden="true">{{ d.short }}</span><span class="unseen">{{ d.long }}: {{ d.level === undefined ? "not played" : levelName(d.level) }}</span><b aria-hidden="true">{{ d.level === undefined ? "" : d.level === TOP ? "密" : d.level >= 1 ? `P${Math.floor(d.level)}` : "–" }}</b>
      </li>
    </ol>
  </section>
</template>
