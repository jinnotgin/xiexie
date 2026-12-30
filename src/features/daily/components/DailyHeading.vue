<script setup lang="ts">
/** The top of the test paper: which 听写 it is, and the date. */
import { dailyNumber, dateInChinese } from "../../../lib/daily";

defineProps<{ day: string }>();
</script>

<template>
  <h1 class="paper-head han"><span>听写 #{{ dailyNumber(day) }}</span><small><span v-for="part in dateInChinese(day)" :key="part">{{ part }}</span></small></h1>
</template>
