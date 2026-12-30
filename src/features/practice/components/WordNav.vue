<script setup lang="ts">
import { ref } from "vue";
import Icon from "../../../components/Icon.vue";
import { useSessionStore } from "../stores/session";

defineProps<{ disabled: boolean }>();
const emit = defineEmits<{ jump: [number] }>();
const session = useSessionStore();
const picker = ref<HTMLDialogElement>();

function choose(i: number) {
  picker.value?.close();
  emit("jump", i);
}
function status(i: number) {
  if (session.results[i]) return session.results[i]?.skipped ? "Skipped" : "Done";
  if (i === session.idx) return "Current";
  return session.cards[i] ? "In progress" : "New";
}
</script>

<template>
  <button class="choose-word" aria-haspopup="dialog" :aria-label="`Choose word, ${session.idx + 1} of ${session.queue.length}`"
    title="Choose a word" :disabled="disabled" @click="picker?.showModal()" />
  <dialog ref="picker" aria-labelledby="word-title" @click.self="picker?.close()">
    <div>
      <header>
        <h2 id="word-title">Choose a word</h2>
        <button class="close" aria-label="Close" @click="picker?.close()"><Icon name="close" /></button>
      </header>
      <div class="numbers">
        <button v-for="(_, i) in session.queue" :key="i" :aria-current="i === session.idx ? 'step' : undefined"
          :aria-label="`Word ${i + 1}, ${status(i)}`" :class="{ done: session.results[i], started: session.cards[i] && !session.results[i] }"
          @click="choose(i)">{{ i + 1 }}</button>
      </div>
      <p>{{ session.completedCount }} of {{ session.queue.length }} finished · Your writing stays here</p>
    </div>
  </dialog>
</template>

<style scoped>
.choose-word{position:absolute;inset:50% 0 auto;width:100%;height:44px;transform:translateY(-50%);border:none;padding:0;background:transparent;border-radius:12px}
dialog{border:0;background:var(--card);color:var(--ink);border-radius:26px;padding:0;width:min(380px,calc(100% - 24px));white-space:normal}
dialog::backdrop{background:var(--scrim)}
dialog>div{padding:18px}
header{display:flex;align-items:center;justify-content:space-between}
.numbers{display:grid;grid-template-columns:repeat(auto-fit,minmax(44px,1fr));gap:8px;margin:18px 0}
@media(min-width:320px){.numbers{grid-template-columns:repeat(5,1fr)}}
.numbers button{background:var(--hair);position:relative;border:0;padding:0;min-height:44px;border-radius:16px}
.numbers .done{background:var(--good);color:var(--card)}
.numbers .started::after{content:"";position:absolute;bottom:4px;width:5px;height:5px;left:calc(50% - 2.5px);border-radius:50%;background:var(--accent)}
.numbers [aria-current]{box-shadow:inset 0 0 0 2px var(--accent);background:var(--card);color:var(--accent)}
p{font-size:.85rem;line-height:1.4;text-align:center;color:var(--soft);font-weight:500}
</style>
