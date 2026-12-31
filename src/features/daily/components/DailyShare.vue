<script setup lang="ts">
import { ref } from "vue";
import { shareText, type DailyResult } from "../../../lib/daily";
import { track } from "../../../lib/analytics";
import { useTimers } from "../../../composables/useTimers";
import Icon from "../../../components/Icon.vue";

const props = defineProps<{ result: DailyResult }>();
const { later } = useTimers();
const copied = ref(false);
async function share() {
  const text = shareText(props.result, location.origin + "/daily");
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try { await navigator.share({ text }); track("daily_shared", { how: "sheet" }); } catch { /* closed without sharing */ }
    return;
  }
  try { await navigator.clipboard.writeText(text); } catch { return; }
  track("daily_shared", { how: "copied" });
  copied.value = true;
  later(() => { copied.value = false; }, 2000);
}
</script>

<template>
  <button class="btn primary big" id="share" @click="share"><Icon name="share" />{{ copied ? "Copied" : "Share my result" }}</button>
</template>
