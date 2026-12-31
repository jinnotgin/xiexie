<script setup lang="ts">
/** The top of the test paper: which 听写 it is, and the clock. */
import { dailyNumber } from "../../../lib/daily";

defineProps<{ day: string }>();
</script>

<template>
  <div class="paper-head"><h1 class="han">听写 #{{ dailyNumber(day) }}</h1><slot /></div>
</template>
