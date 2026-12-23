<script setup lang="ts">
/**
 * Mounts one HanziWriter for one character. With `grid` the writer draws into a
 * GridSvg of `size`; otherwise it builds its own svg inside a plain div.
 * The writer is created once on mount (props are read once): re-key the
 * component to start over with a fresh writer.
 */
import { markRaw, onBeforeUnmount, onMounted, ref } from "vue";
import { createWriter, safely, type Writer, type WriterOptions } from "../lib/writer";
import { cssVar } from "../lib/dom";
import GridSvg from "./GridSvg.vue";

const props = withDefaults(defineProps<{ char: string; options: WriterOptions; grid?: boolean; size?: number; marker?: boolean }>(), { grid: true, size: 0 });
const emit = defineEmits<{ ready: [writer: Writer] }>();

const gridRef = ref<InstanceType<typeof GridSvg>>();
const divRef = ref<HTMLDivElement>();
let writer: Writer | null = null;

const theme = window.matchMedia("(prefers-color-scheme: dark)");
function palette() {
  const ink = cssVar(props.marker ? "--marker" : "--ink");
  // HanziWriter caches a separate colour for radicals, even when it defaults to the stroke colour.
  return {
    strokeColor: ink, radicalColor: ink, drawingColor: ink,
    outlineColor: cssVar(props.grid ? "--trace" : "--grid"), highlightColor: cssVar("--good"),
  };
}
function recolor() {
  for (const [name, value] of Object.entries(palette())) {
    writer?.updateColor(name, value, { duration: 0 });
  }
}

onMounted(() => {
  theme.addEventListener("change", recolor);
  const el = props.grid ? gridRef.value!.$el : divRef.value;
  // markRaw: Vue must never wrap the writer in a reactive proxy.
  const w = markRaw(createWriter(el, props.char, { ...props.options, ...palette() }));
  writer = w;
  emit("ready", w);
});
onBeforeUnmount(() => {
  theme.removeEventListener("change", recolor);
  safely(() => writer?.cancelQuiz());
  safely(() => writer?.pauseAnimation());
});
</script>

<template>
  <GridSvg v-if="grid" ref="gridRef" :size="size" />
  <div v-else ref="divRef"></div>
</template>
