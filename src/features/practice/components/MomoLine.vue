<script setup lang="ts">
/**
 * Momo and one line of speech under the practice card. Momo keeps one spot whatever the line's length.
 * Ambient lines fade over; a "nudge" shows at once and pops, so the moments that matter stand out.
 */
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { MomoLineState } from "../composables/useMomoLine";
import Momo from "../../../components/Momo.vue";

const FADE = 150;   // matches the opacity transition on #momo-say

const props = defineProps<{ line: MomoLineState }>();

const root = ref<HTMLElement>();
const fading = ref(false);
const shown = ref({ text: props.line.text, glyph: props.line.glyph });
const parts = computed(() => shown.value.glyph ? shown.value.text.split(shown.value.glyph) : [shown.value.text]);

function show() {
  shown.value = { text: props.line.text, glyph: props.line.glyph };
  fading.value = false;
}
function pop() {
  const el = root.value;
  if (!el) return;
  el.classList.remove("pop");
  void el.offsetWidth;   // restarts the animation when two nudges follow each other
  el.classList.add("pop");
}

let timer: ReturnType<typeof setTimeout> | undefined;
watch(() => props.line.seq, () => {
  clearTimeout(timer);
  if (props.line.tone === "nudge") { show(); pop(); }
  else if (props.line.text === shown.value.text) show();
  else { fading.value = true; timer = setTimeout(show, FADE); }
});
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div ref="root" class="momo-line">
    <Momo id="momo-small" :mood="line.mood" />
    <span id="momo-say" role="status" :data-fading="fading || undefined">
      <template v-for="(part, i) in parts" :key="i"><b v-if="i" class="momo-glyph">{{ shown.glyph }}</b>{{ part }}</template>
    </span>
  </div>
</template>
