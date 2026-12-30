<script setup lang="ts">
import { install, promptInstall } from "../lib/install";
import Icon from "./Icon.vue";

// iOS can't be prompted from a page, so there the button opens the steps instead.
const emit = defineEmits<{ steps: [] }>();
const onClick = () => install.mode === "prompt" ? promptInstall() : emit("steps");
</script>

<template>
  <button v-if="install.mode" class="list-row" id="install" @click="onClick"><Icon name="install" />Add to your home screen</button>
</template>
