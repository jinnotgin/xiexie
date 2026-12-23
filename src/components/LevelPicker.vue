<script setup lang="ts">
/** Picks a level in two steps: the stage (Primary, Secondary, Business), then the year within it. */
import { computed } from "vue";
import { STAGES, type Stage } from "../data/levels";

// `muted` shows nothing as chosen, for when a search covers every level.
const props = defineProps<{ level: string; muted?: boolean }>();
const emit = defineEmits<{ pick: [level: string] }>();

const stage = computed(() => STAGES.find(S => S.levels.some(L => L.id === props.level)) ?? STAGES[0]);
// A new stage starts at its first level; tapping the current one keeps the choice.
const pickStage = (S: Stage) => emit("pick", S === stage.value ? props.level : S.levels[0].id);
</script>

<template>
  <div class="level-picker">
    <div class="seg" role="group" aria-label="Stage">
      <button v-for="S in STAGES" :key="S.id" :aria-pressed="!muted && S === stage" @click="pickStage(S)">{{ S.name }}</button>
    </div>
    <div v-if="stage.levels.length > 1" class="seg" role="group" :aria-label="`${stage.name} level`">
      <button v-for="L in stage.levels" :key="L.id" :aria-label="L.name" :aria-pressed="!muted && L.id === level"
        @click="emit('pick', L.id)">{{ L.name.replace(/\D/g, "") }}</button>
    </div>
  </div>
</template>
