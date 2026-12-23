<script setup lang="ts">
/** A sheet that slides up from the bottom of a phone (a centred card on wide screens). Escape or a tap outside closes it. */
import Icon from "./Icon.vue";
import { useModal } from "../composables/useModal";

defineProps<{ title: string }>();
const emit = defineEmits<{ close: [] }>();
const el = useModal(() => emit("close"));
</script>

<template>
  <div class="modal bottom" @click.self="emit('close')">
    <div ref="el" class="sheet" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1">
      <header><h2>{{ title }}</h2><button class="close" aria-label="Close" @click="emit('close')"><Icon name="close" /></button></header>
      <slot />
    </div>
  </div>
</template>
