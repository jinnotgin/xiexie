<script setup lang="ts">
/**
 * A transparent drawing layer for freehand mode: collects the learner's ink as
 * strokes of [x, y] points (screen pixels, y down) and draws it. It does no
 * checking itself; it reports each pen-down and pen-up to the parent.
 */
import { ref } from "vue";
import type { Pt } from "../lib/freehand";

// `locked`: the character is done; take no more ink (it would only vanish when the next one mounts).
const props = defineProps<{ size: number; width: number; locked?: boolean }>();
const emit = defineEmits<{ start: []; end: [] }>();

const strokes = ref<Pt[][]>([]);
const fading = ref(false);
const held = ref(false);
const svg = ref<SVGSVGElement>();
let active: number | null = null;

const at = (e: PointerEvent): Pt => {
  const r = svg.value!.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
};

function down(e: PointerEvent) {
  // A second finger, or a palm, doesn't draw. But only the first finger on the screen is primary, so if this one is, the
  // one that was drawing has gone without a word: finish its stroke, or the pad would never take ink again.
  if (active !== null && e.isPrimary) finish();
  if (active !== null || fading.value || props.locked) return;
  active = e.pointerId;
  try { svg.value!.setPointerCapture(e.pointerId); } catch { /* already lifted: its stroke ends like any other */ }
  strokes.value.push([at(e)]);
  emit("start");
}
function move(e: PointerEvent) {
  if (e.pointerId !== active) return;
  // Coalesced events keep fast strokes smooth on phones.
  const evs = e.getCoalescedEvents?.() ?? [e];
  strokes.value[strokes.value.length - 1].push(...(evs.length ? evs : [e]).map(at));
}
function up(e: PointerEvent) { if (e.pointerId === active) finish(); }
/** iOS can leave out a finger's pointerup. Its touchend still comes, after the pointerup when there is one. */
function lifted(e: TouchEvent) { if (active !== null && !e.touches.length) finish(); }
function finish() {
  active = null;
  emit("end");
}

const d = (s: Pt[]) => s.length === 1 ? `M${s[0][0]} ${s[0][1]}h0.1` : "M" + s.map(p => p[0].toFixed(1) + " " + p[1].toFixed(1)).join("L");

/** Removes all ink, optionally fading it out first. `hold` keeps it dimmed (and locked) that long before the fade. */
function clear(fade = false, hold = 0): Promise<void> {
  if (!fade) { active = null; strokes.value = []; return Promise.resolve(); }
  fading.value = true;
  held.value = hold > 0;
  return new Promise(res => setTimeout(() => {
    held.value = false;
    setTimeout(() => { strokes.value = []; fading.value = false; res(); }, 260);
  }, hold));
}

/** Removes the last stroke. Returns false when there was nothing to undo. */
function undo(): boolean {
  if (active !== null || fading.value || !strokes.value.length) return false;
  strokes.value.pop();
  return true;
}

/** Puts back ink saved from an earlier pad (the box was resized and the pad remounted). */
function load(ink: Pt[][]) { strokes.value = ink; }

defineExpose({ strokes, fading, clear, undo, load });
</script>

<template>
  <svg ref="svg" class="ink" :class="{ fading: fading && !held, held }" :width="size" :height="size"
    @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @lostpointercapture="up"
    @touchstart.prevent @touchend="lifted" @touchcancel="lifted" @contextmenu.prevent>
    <!-- Cancelling touchstart stops iOS from turning a held pen into a text selection / copy callout. -->
    <path v-for="(s, i) in strokes" :key="i" :d="d(s)" :stroke-width="width" />
  </svg>
</template>
