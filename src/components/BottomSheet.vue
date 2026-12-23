<script setup lang="ts">
/** A sheet that slides up from the bottom of a phone (a centred card on wide screens). Escape or a tap outside closes it. */
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { openDialog } from "../lib/dialog";
import { useKeydown } from "../composables/useKeydown";

defineProps<{ title: string }>();
const emit = defineEmits<{ close: [] }>();
const el = ref<HTMLElement>();
const back = document.activeElement as HTMLElement | null;
onMounted(async () => { await nextTick(); el.value?.focus({ preventScroll: true }); });
onBeforeUnmount(() => back?.focus?.({ preventScroll: true }));

useKeydown(e => {
  if (openDialog.value) return;   // a confirm dialog is on top and handles its own keys
  if (e.key === "Escape") { e.preventDefault(); emit("close"); return; }
  if (e.key !== "Tab" || !el.value) return;
  const all = [...el.value.querySelectorAll<HTMLElement>("button:not(:disabled),a[href]")];
  const first = all[0], last = all[all.length - 1], now = document.activeElement;
  if (e.shiftKey && (now === first || now === el.value)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && now === last) { e.preventDefault(); first.focus(); }
});
</script>

<template>
  <div class="modal bottom" @click.self="emit('close')">
    <div ref="el" class="sheet" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1">
      <header><h2>{{ title }}</h2><button class="close" aria-label="Close" @click="emit('close')">✕</button></header>
      <slot />
    </div>
  </div>
</template>
