<script setup lang="ts">
/** A practice round. Someone who has never practised meets the blackboard first. */
import { ref } from "vue";
import { useRouter } from "vue-router";
import { track } from "../../lib/analytics";
import { useProgressStore } from "../../stores/progress";
import { useSessionStore } from "../../features/practice/stores/session";
import { useDailyStore } from "../../features/daily/stores/daily";
import PracticeIntro from "../../features/practice/components/PracticeIntro.vue";
import PracticeView from "./PracticeView.vue";

const learner = useProgressStore();
const session = useSessionStore();
const daily = useDailyStore();
const router = useRouter();
const intro = ref(session.counts && learner.needsIntro());

function start() {
  track("practice_intro_answered", { answer: "start" });
  learner.markIntroSeen();
  intro.value = false;
}
function later() {
  track("practice_intro_answered", { answer: "later" });
  router.replace(session.returnTo);
}
</script>

<template>
  <PracticeIntro v-if="intro" :after-daily="daily.done" @start="start" @later="later" />
  <PracticeView v-else />
</template>
