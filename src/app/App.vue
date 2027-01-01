<script setup lang="ts">
import WordModal from "../features/library/components/WordModal.vue";
import SyncConflict from "../features/account/components/SyncConflict.vue";
import { useStartSession } from "../features/practice/composables/useStartSession";
import { watch } from "vue";
import { useProgressStore } from "../stores/progress";
import { useDailyStore } from "../features/daily/stores/daily";
import { useAccountStore } from "../features/account/stores/account";
import AppDialog from "../components/AppDialog.vue";

const startSession = useStartSession();

// One go at the daily per account, on whichever device. The link to the account is saved with the learner's progress,
// so this is known without waiting for Google.
const learner = useProgressStore(), daily = useDailyStore();
useAccountStore().withDaily(daily);
watch(() => learner.status === "ready" ? learner.meta.sync?.uid ?? null : undefined, uid => { if (uid !== undefined) daily.playAs(uid); }, { immediate: true });
</script>

<template>
  <main>
    <RouterView />
  </main>
  <WordModal @practise="w => startSession([w])" />
  <SyncConflict />
  <AppDialog />
</template>
