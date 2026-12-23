<script setup lang="ts">
/**
 * The app's confirm/notice dialog (see lib/dialog.ts). Focuses the safe choice for anything that
 * can't be undone, keeps Tab inside the dialog, and hands focus back to where it was on close.
 */
import { answerDialog, openDialog } from "../lib/dialog";
import { useModal } from "../composables/useModal";

const sheet = useModal(() => answerDialog(false));
</script>

<template>
  <Transition name="dialog">
    <div v-if="openDialog" class="modal" @click.self="answerDialog(false)">
      <div ref="sheet" class="sheet dialog" :role="openDialog.cancel ? 'alertdialog' : 'dialog'" aria-modal="true"
        aria-labelledby="dialog-title" :aria-describedby="openDialog.message ? 'dialog-message' : undefined">
        <h2 id="dialog-title">{{ openDialog.title }}</h2>
        <p v-if="openDialog.message" id="dialog-message" class="answer">{{ openDialog.message }}</p>
        <div class="row sheet-actions">
          <button :data-initial-focus="!openDialog.danger || !openDialog.cancel ? '' : null" class="btn" :class="openDialog.danger ? 'danger' : 'primary'" @click="answerDialog(true)">{{ openDialog.confirm }}</button>
          <button v-if="openDialog.cancel" :data-initial-focus="openDialog.danger ? '' : null" class="btn" @click="answerDialog(false)">{{ openDialog.cancel }}</button>
        </div>
      </div>
    </div>
  </Transition>
</template>
