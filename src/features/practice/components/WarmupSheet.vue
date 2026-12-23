<script setup lang="ts">
/**
 * The first-round warm-up: the learner taps the writing style that looks like them, then starts
 * their first round in that mode. Emits the mode picked, or close (Escape: decide later).
 */
import Icon from "../../../components/Icon.vue";
import { ref } from "vue";
import { track } from "../../../lib/analytics";
import { useModal } from "../../../composables/useModal";
import StylePicker from "./StylePicker.vue";

const emit = defineEmits<{ choose: [strict: boolean]; close: [] }>();

const shownAt = Date.now();
const sheet = useModal(() => emit("close"));

const picked = ref<"strict" | "relaxed" | null>(null);
const NOTES = {
  strict: "Follow the textbook stroke order.",
  relaxed: "Join strokes and write in any order.",
};

const seconds = () => Math.round((Date.now() - shownAt) / 1000);
function start() {
  if (!picked.value) return;
  track("onboarding_warmup", { chosen: picked.value, seconds: seconds() });
  emit("choose", picked.value === "strict");
}
</script>

<template>
  <div class="modal warmup" role="dialog" aria-modal="true" aria-labelledby="warmup-title">
    <div ref="sheet" tabindex="-1" class="sheet">
      <button class="close corner" aria-label="Close" @click="emit('close')"><Icon name="close" /></button>
      <h2 id="warmup-title">How do you like to write?</h2>

      <StylePicker :chosen="picked" @pick="picked = $event" />

      <div class="wu-go" :class="{ shown: picked }">
        <p>{{ picked ? NOTES[picked] : "Pick one to start your first round." }}</p>
        <button class="btn primary" :disabled="!picked" @click="start">{{ picked === "relaxed" ? "Start in Relaxed" : picked ? "Start stroke by stroke" : "Start" }}</button>
      </div>
    </div>
  </div>
</template>
