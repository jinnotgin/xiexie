<script setup lang="ts">
/** A round's level on the school years, and each word with its mark, which opens to show the writing. On the result's own screen and on home. */
import { computed, ref, watch } from "vue";
import { COUNT, levelOf, marksOf, upTo, type DailyResult } from "../../../lib/daily";
import { useDailyStore } from "../stores/daily";
import DailyAttempt from "./DailyAttempt.vue";
import DailyLevel from "./DailyLevel.vue";
import WordMark from "./WordMark.vue";

/** `shown` is how many words have their mark out so far. They open once `ready`. */
const props = withDefaults(defineProps<{ result: DailyResult; shown?: number; ready?: boolean }>(), { shown: COUNT + 1, ready: true });
const daily = useDailyStore();
/** The word that is open, by its place. */
const open = ref<number | null>(null);
watch(() => props.result.day, () => { open.value = null; });
const level = computed(() => levelOf(upTo(props.result, props.shown)));
const tiles = computed(() => marksOf(props.result).map((mark, i) => {
  const chars = [...daily.words[i].w].map((c, k) => ({ c, right: props.result.chars?.[i]?.[k] }));
  const missed = chars.filter(x => x.right === false).map(x => x.c).join(", ");
  return { mark, chars, w: daily.words[i].w, out: i < props.shown, said: mark === "right" ? "right" : `${mark === "partly" ? "partly right" : "not right"}${missed && ": " + missed}` };
}));
</script>

<template>
  <DailyLevel :level="level" />
  <ul :class="['words', { six: tiles.length > COUNT }]" aria-label="Your words">
    <li v-for="(t, i) in tiles" :key="t.w" :class="{ bonus: i === COUNT && t.out, missed: t.out && t.mark !== 'right', open: open === i }"><button :disabled="!ready" :aria-expanded="open === i" :aria-controls="open === i ? 'attempt' : undefined" @click="open = open === i ? null : i"><span class="han"><span v-for="(x, k) in t.chars" :key="k" :class="t.out && t.mark !== 'right' && x.right !== undefined ? x.right ? 'yes' : 'no' : undefined">{{ x.c }}</span></span><small><template v-if="t.out"><WordMark :mark="t.mark" /><span class="unseen">, {{ t.said }}</span></template></small></button></li>
  </ul>
  <DailyAttempt v-if="open !== null" :at="open" />
</template>
