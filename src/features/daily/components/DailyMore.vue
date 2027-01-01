<script setup lang="ts">
/** After "Play more": when the next 听写 is, and practice until then. The blackboard's 听写 gets wiped off for it. */
import { onMounted, ref } from "vue";
import { timeLeft } from "../../../lib/daily";
import LevelPicker from "../../../components/LevelPicker.vue";
import Momo from "../../../components/Momo.vue";

const props = defineProps<{ day: string; level: string }>();
defineEmits<{ pick: [level: string]; start: []; later: [] }>();
const nextIn = timeLeft(props.day);
const title = ref<HTMLElement>();
onMounted(() => title.value?.focus({ preventScroll: true }));
</script>

<template>
  <div class="moment" id="more">
    <p class="aside"><Momo mood="happy" /><span><span>Next 听写 in {{ nextIn }}.</span> <span>Want to practise instead?</span></span></p>
    <section class="card" aria-labelledby="more-title">
      <div class="blackboard">
        <h1 id="more-title" ref="title" tabindex="-1" aria-label="Practice"><span class="han" aria-hidden="true"><s>听写</s><b>练习</b></span><small aria-hidden="true">Practice</small></h1>
      </div>
      <p>Pick a level</p>
      <LevelPicker :level="level" @pick="$emit('pick', $event)" />
    </section>
    <div class="moment-actions"><button class="btn primary big" id="more-start" @click="$emit('start')">Start practising</button><button class="quiet" id="more-later" @click="$emit('later')">Not now</button></div>
  </div>
</template>
