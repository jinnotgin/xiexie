<script setup lang="ts">
/** The classroom blackboard: which 听写 it is today. */
import { computed } from "vue";
import { dailyNumber, dateInChinese } from "../../../lib/daily";
import { useDailyStore } from "../stores/daily";

const daily = useDailyStore();
const date = computed(() => dateInChinese(daily.saved.daily!.day));
</script>

<template>
  <div class="blackboard">
    <div class="han" aria-hidden="true"><span v-for="part in date" :key="part">{{ part }}</span></div>
    <h2 id="daily-title" class="han">听写 #{{ dailyNumber(daily.saved.daily!.day) }}</h2>
  </div>
</template>
