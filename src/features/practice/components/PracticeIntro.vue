<script setup lang="ts">
/** The blackboard once more, for practice: what is different from the daily. After the daily its 听写 gets wiped off. */
import { onMounted, ref } from "vue";
import { LINES } from "../../../lib/momo";
import Icon from "../../../components/Icon.vue";
import Momo from "../../../components/Momo.vue";

defineProps<{ afterDaily: boolean }>();
defineEmits<{ start: []; later: [] }>();
const title = ref<HTMLElement>();
onMounted(() => title.value?.focus({ preventScroll: true }));
</script>

<template>
  <section id="practice">
    <div class="topbar"><button class="close" aria-label="Back home" @click="$emit('later')"><Icon name="close" /></button></div>
    <div class="moment" id="practice-intro">
      <p class="aside"><Momo mood="happy" />{{ afterDaily ? LINES.introAfterDaily[0] : LINES.intro[0] }}</p>
      <section class="card" aria-labelledby="intro-title">
        <div class="blackboard">
          <h1 id="intro-title" ref="title" tabindex="-1" aria-label="Practice"><span class="han" aria-hidden="true"><s v-if="afterDaily">听写</s><b>练习</b></span><small aria-hidden="true">Practice</small></h1>
        </div>
        <dl>
          <div><dt><svg viewBox="0 0 24 24" role="img" aria-label="No Submit"><path d="M5 13l4.5 4.5L19 7" /></svg></dt><dd>I check as you write</dd></div>
          <div><dt>Hint</dt><dd>Traces your next stroke</dd></div>
          <div><dt>Show me</dt><dd>Shows it, then you write</dd></div>
        </dl>
      </section>
      <div class="moment-actions"><button class="btn primary big" id="intro-start" @click="$emit('start')">Start practising</button><button class="quiet" id="intro-later" @click="$emit('later')">Not now</button></div>
    </div>
  </section>
</template>
