<script setup lang="ts">
/** One word of today's round, opened from its tile: what was written, marked in red pen, and the answer. */
import { computed, onMounted, useTemplateRef, watch } from "vue";
import { reduceMotion } from "../../../lib/dom";
import { useDailyStore } from "../stores/daily";
import { attemptFor } from "../attempt";
import { speak, speechOk } from "../../../lib/speech";
import Icon from "../../../components/Icon.vue";
import PenMark from "./PenMark.vue";
import WrittenInk from "./WrittenInk.vue";

const props = defineProps<{ at: number }>();   // which of today's words
const daily = useDailyStore();
const word = computed(() => daily.words[props.at]);
const chars = computed(() => [...word.value.w]);
const mine = computed(() => attemptFor(daily.saved.result!, daily.saved.attempts, props.at));
const skipped = computed(() => mine.value === "skipped");
/** Each character's box: its writing, how the pen marks it. */
const boxes = computed(() => typeof mine.value === "string" ? [] : mine.value.ink.map((ink, i) => {
  const a = mine.value as Exclude<typeof mine.value, string>, wrong = a.wrong.includes(i) || !ink.length;
  return { ink, mark: !ink.length ? "line" as const : wrong ? "ring" as const : "tick" as const, wrong };
}));
/** It opens under the words, which can be past the end of the screen: scrolls just enough to see all of it. */
const box = useTemplateRef("box");
const show = () => box.value?.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
onMounted(show);
watch(() => props.at, show, { flush: "post" });
const said = { tick: "right", ring: "not right", line: "left blank" };
</script>

<template>
  <section id="attempt" ref="box" :aria-label="`Word ${at + 1}`">
    <div class="ask">
      <button v-if="speechOk" class="speak" aria-label="Hear it" @click="speak(word.w)"><Icon name="speaker" /></button>
      <div class="ask-word"><strong>{{ word.p }}</strong><p>{{ word.e }}</p></div>
    </div>
    <div v-if="boxes.length" class="yours">
      <figure v-for="(b, i) in boxes" :key="`${at}-${i}`"><div><WrittenInk :ink="b.ink" /><PenMark :mark="b.mark" :after="120 + i * 180" /></div><figcaption class="unseen">{{ chars[i] }}, {{ said[b.mark] }}</figcaption></figure>
    </div>
    <p v-else class="note">{{ skipped ? "You skipped this one." : "Your writing isn't on this device." }}</p>
    <p class="answer"><small>Answer</small><span class="han"><span v-for="(c, i) in chars" :key="i" :class="{ wrong: skipped || boxes[i]?.wrong }">{{ c }}</span></span></p>
  </section>
</template>
