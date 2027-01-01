<script setup lang="ts">
/** How to put 写写 on an iPhone or iPad home screen. A page can't do it there, so this shows where to tap. */
import { inSafari } from "../lib/install";
import BottomSheet from "./BottomSheet.vue";
import GoogleMark from "./GoogleMark.vue";
import Icon from "./Icon.vue";

defineProps<{ canSignIn: boolean; busy: boolean }>();
const emit = defineEmits<{ close: []; signIn: [] }>();
const host = location.host;
</script>

<template>
  <BottomSheet title="Keep 写写 on your phone" @close="emit('close')">
    <!-- An iPhone gives the home screen app its own storage, so a guest's progress would stay behind in Safari. -->
    <div v-if="canSignIn" class="list-row sync-card" id="install-sign-in">
      <Icon name="cloud" class="sync-icon" />
      <p class="sync-text"><strong>Sign in first to keep your streak</strong><small>The app starts fresh, so sign in there too.</small></p>
      <button class="btn google small" aria-label="Sign in with Google" :disabled="busy" @click="emit('signIn')"><GoogleMark />Sign in</button>
    </div>
    <!-- Newer iPhones keep Share inside the address bar's menu; other Safari layouts show it in the toolbar. -->
    <div v-if="inSafari" class="safari-bar" aria-hidden="true">
      <i><Icon name="chevron" /></i>
      <p><b><Icon name="menu" /></b><span>{{ host }}</span><Icon name="reset" /></p>
      <i><Icon name="tabs" /></i>
    </div>
    <ol class="steps">
      <li v-if="inSafari"><span>Tap the address bar menu<small>See a Share button? Skip to step 2.</small></span><Icon name="menu" /></li>
      <li><span>Tap Share<small v-if="!inSafari">Look near your browser's address bar.</small></span><Icon name="share" /></li>
      <li><span>Tap Add to Home Screen<small>{{ inSafari ? "Not there? Tap View More first." : "Not there? Open this page in Safari." }}</small></span><Icon name="install" /></li>
    </ol>
  </BottomSheet>
</template>
