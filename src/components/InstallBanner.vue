<script setup lang="ts">
/**
 * Offers to put 写写 on the home screen, once someone has finished a round and so knows what they'd be keeping.
 * Shown after `delay`, so it doesn't interrupt the result. Closing it, or answering the browser's own prompt,
 * is remembered on this device: it never asks again. The small Install button on home stays for later.
 */
import { onBeforeUnmount, onMounted, ref } from "vue";
import { bannerAllowed, dismissInstallBanner, install, promptInstall } from "../lib/install";
import Icon from "./Icon.vue";

const props = defineProps<{ delay: number }>();
const due = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
onMounted(() => { if (bannerAllowed()) timer = setTimeout(() => { due.value = true; }, props.delay); });
onBeforeUnmount(() => clearTimeout(timer));

function close() {
  due.value = false;
  dismissInstallBanner();
}
async function add() {
  await promptInstall();
  due.value = false;
}
</script>

<template>
  <Transition name="install-banner">
    <!-- Chrome may offer its prompt late, so this waits on install.mode too. -->
    <aside v-if="due && install.mode" class="install-banner" id="install-banner" aria-label="Install the app">
      <img src="/icon-192.png" alt="" width="44" height="44">
      <div>
        <strong>{{ install.mode === 'prompt' ? 'Add 写写 to your home screen' : 'Keep 写写 on your phone' }}</strong>
        <p v-if="install.mode === 'ios'">Tap <span class="key" role="img" aria-label="Share"><Icon name="share" /></span> then <b>Add to Home Screen</b></p>
      </div>
      <button v-if="install.mode === 'prompt'" class="btn" id="install-banner-add" @click="add">Install</button>
      <button class="close" aria-label="Dismiss" @click="close"><Icon name="close" /></button>
    </aside>
  </Transition>
</template>
