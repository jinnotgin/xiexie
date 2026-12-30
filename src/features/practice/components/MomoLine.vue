<script setup lang="ts">
/**
 * Momo and one line of speech, centred as a pair under the practice card. When a new line needs Momo
 * somewhere else they glide there while the words fade over; a small shift leaves them where they are.
 * A "nudge" shows at once and its words pop, so the moments that matter stand out.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { MomoLineState } from "../composables/useMomoLine";
import Momo from "../../../components/Momo.vue";

const FADE = 150;       // matches the opacity transition on #momo-say
const GLIDE = 380;
const STAY_WITHIN = 12; // px off centre that isn't worth moving for

const props = defineProps<{ line: MomoLineState }>();

const root = ref<HTMLElement>();
const say = ref<HTMLElement>();
const fading = ref(false);
const shown = ref({ text: props.line.text, glyph: props.line.glyph, mark: props.line.mark });
const special = computed(() => shown.value.glyph || shown.value.mark);   // the one bit of the line that stands out
const parts = computed(() => special.value ? shown.value.text.split(special.value) : [shown.value.text]);

const drop = () => root.value?.querySelector("svg");
let offset = 0;         // how far the pair currently sits from true centre
let glide: Animation | undefined;

// A wrapped line's box stays at its max-width, so the pair would sit left of centre. Find the narrowest width that
// keeps the same number of lines. Only box sizes are compared: Range rects for wrapped text differ between browsers.
function fit() {
  const el = say.value;
  if (!el) return;
  el.style.width = "";
  if (!el.offsetWidth) return;   // not laid out: nothing to measure
  const height = el.offsetHeight;
  let lo = 0, hi = el.offsetWidth + 1;   // offsetWidth is rounded, so +1 never cuts off a line that just fits
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    el.style.width = `${mid}px`;
    if (el.offsetHeight > height || el.scrollWidth > el.clientWidth) lo = mid; else hi = mid;
  }
  el.style.width = `${hi}px`;
}
function setOffset(px: number) {
  offset = px;
  if (root.value) root.value.style.translate = px ? `${px}px` : "";
}
/** Centres the pair at once, for the first line and whenever the page changes size. */
function centre() {
  glide?.cancel();
  setOffset(0);
  fit();
}

async function show(pop: boolean) {
  const from = drop()?.getBoundingClientRect().left;
  shown.value = { text: props.line.text, glyph: props.line.glyph, mark: props.line.mark };
  await nextTick();
  const el = root.value, momo = drop();
  if (!el || !momo || from === undefined) return;
  glide?.cancel();
  fit();
  const shift = from - (el.getBoundingClientRect().left - offset);
  if (Math.abs(shift) < STAY_WITHIN) setOffset(shift);
  else {
    setOffset(0);
    if (!matchMedia("(prefers-reduced-motion:reduce)").matches) {
      const lean = shift > 0 ? -5 : 5;
      glide = momo.animate(
        [{ transform: `translateX(${shift}px)` }, { transform: `translateX(${shift / 2}px) rotate(${lean}deg)` }, { transform: "none" }],
        { duration: GLIDE, easing: "ease-in-out" });
    }
  }
  fading.value = false;
  if (pop && say.value) {
    say.value.classList.remove("pop");
    void say.value.offsetWidth;   // restarts the animation when two nudges follow each other
    say.value.classList.add("pop");
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
watch(() => props.line.seq, () => {
  clearTimeout(timer);
  if (props.line.tone === "nudge") show(true);
  else if (props.line.text === shown.value.text) fading.value = false;
  else {
    fading.value = true;
    timer = setTimeout(() => show(false), FADE);
  }
});

let width = 0;
const resized = new ResizeObserver(([entry]) => {
  if (entry.contentRect.width === width) return;
  width = entry.contentRect.width;
  centre();
});
onMounted(() => {
  centre();
  document.fonts?.ready.then(centre);
  if (root.value?.parentElement) resized.observe(root.value.parentElement);
});
onBeforeUnmount(() => { clearTimeout(timer); resized.disconnect(); });
</script>

<template>
  <div ref="root" class="momo-line">
    <Momo id="momo-small" :mood="line.mood" />
    <span id="momo-say" ref="say" role="status" :data-fading="fading || undefined">
      <template v-for="(part, i) in parts" :key="i"><b v-if="i" :class="shown.glyph ? 'momo-glyph' : 'momo-mark'">{{ special }}</b>{{ part }}</template>
    </span>
  </div>
</template>
