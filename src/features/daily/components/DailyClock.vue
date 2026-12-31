<script setup lang="ts">
/** The time spent writing: filled in while it runs, an outline while it's paused. */
import { clockTime } from "../../../lib/daily";
import Icon from "../../../components/Icon.vue";

defineProps<{ ms: number; running: boolean }>();
</script>

<template>
  <span :class="['clock', running ? 'running' : 'paused']" role="timer">
    <template v-if="ms || running"><Icon :name="running ? 'stopwatch' : 'pause'" /><span class="unseen">{{ running ? "Time" : "Paused" }}</span>{{ clockTime(ms) }}</template>
    <template v-else>Starts when you write</template>
  </span>
</template>
