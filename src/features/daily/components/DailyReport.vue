<script setup lang="ts">
/** The end of the test: the result on a screen of its own, before it takes its place on home. */
import { computed, onMounted, ref } from "vue";
import { COUNT, TOP, isRight, levelName, levelOf, standingLine, type DailyResult } from "../../../lib/daily";
import { LINES, pick } from "../../../lib/momo";
import Momo from "../../../components/Momo.vue";
import DailyMarks from "./DailyMarks.vue";
import DailyShare from "./DailyShare.vue";

const props = defineProps<{ result: DailyResult }>();
defineEmits<{ done: [] }>();
const level = computed(() => levelOf(props.result.words, props.result.bonus));
const right = computed(() => props.result.words.filter(isRight).length);
const line = pick(level.value === TOP ? LINES.reportTop : right.value === COUNT ? LINES.reportAll : right.value ? LINES.reportSome : LINES.reportNone);
const title = ref<HTMLElement>();
onMounted(() => title.value?.focus({ preventScroll: true }));
</script>

<template>
  <div class="moment" id="report">
    <p class="aside"><Momo :mood="right === COUNT ? 'wow' : 'happy'" />{{ line }}</p>
    <section :class="['card', { beyond: level === TOP }]" aria-labelledby="report-title">
      <h1 id="report-title" ref="title" tabindex="-1"><small>{{ level === TOP ? "You went" : right ? "You reached" : "Good try!" }}</small>{{ level === TOP ? "Beyond Primary 6" : levelName(level) }}</h1>
      <p>{{ right }} of {{ COUNT }} right<template v-if="result.standing"> · <span>{{ standingLine(result.standing) }}</span></template></p>
      <DailyMarks :result="result" />
    </section>
    <div class="moment-actions"><DailyShare :result="result" /><button class="quiet" id="report-done" @click="$emit('done')">Done</button></div>
  </div>
</template>
