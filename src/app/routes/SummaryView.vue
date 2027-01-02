<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from "vue";
import { useRouter } from "vue-router";
import type { Grade, Result } from "../../types";
import { noteKind } from "../../lib/srs";
import { confetti } from "../../lib/dom";
import { LINES, pick } from "../../lib/momo";
import { PARTS, grownSince, nextPart, partsFor } from "../../lib/world";
import Landscape from "../../components/Landscape.vue";
import Momo from "../../components/Momo.vue";
import Icon from "../../components/Icon.vue";
import { roundFinished } from "../../lib/install";
import { useProgressStore } from "../../stores/progress";
import { useSessionStore } from "../../features/practice/stores/session";
import { useStartSession } from "../../features/practice/composables/useStartSession";

const session = useSessionStore();
const learner = useProgressStore();
const router = useRouter();
const startSession = useStartSession();

// Keep only the last result per word (requeued words appear twice)
const list = computed(() => {
  const last = new Map<string, Result>();
  session.results.forEach(r => { if (r) last.set(r.word.id, r); });
  return [...last.values()];
});
const perfect = computed(() => list.value.filter(r => r.grade === "perfect").length);
const complete = computed(() => session.completedCount === session.queue.length);
// Every go, so a word that needed a second try doesn't count as a clean round.
const allPerfect = computed(() => complete.value && list.value.length > 0 && session.results.every(r => !r || r.grade === "perfect"));
const title = computed(() => {
  if (!complete.value) return "Round ended";
  if (allPerfect.value) return "全对！";
  return perfect.value >= list.value.length / 2 ? "不错！" : "加油！";
});
// The words under the result they got, best first, so each result is named once instead of on every box
const ORDER: Grade[] = ["perfect", "good", "ok", "again"];
const NAMES: Record<Grade, string> = { perfect: "Perfect", good: "Good", ok: "Improving", again: "Still learning" };
const REVISABLE = new Set<Grade>(["ok", "again"]);
const groups = computed(() => ORDER.map(grade => ({ grade, results: list.value.filter(r => r.grade === grade) })).filter(g => g.results.length));
const revise = (rs: Result[]) => startSession(rs.map(r => r.word));

// A short note only for words whose strokes differed from the usual order or direction
function reason(r: Result): string | null {
  const kind = noteKind(r.notes);
  if (!kind) return null;
  const chars = "\u00a0" + [...new Set(r.notes.map(n => n.ch))].join(" ");
  return { both: "check strokes in", order: "check order in", backwards: "check direction in" }[kind] + chars;
}

// A round picked from the library offers the same words again and a way back to them.
const fromLibrary = computed(() => router.resolve(session.returnTo).name === "library");
// A review leads on to the rest of the due words, then back to the level.
const reviewsLeft = computed(() => session.review ? learner.due().length : 0);
const again = () => fromLibrary.value ? startSession(session.queue.slice(0, session.total)) : startSession(reviewsLeft.value ? "review" : undefined);


// What this round did to the valley: it opens as it was when the round began, then the new colour washes in
// and anything new glows. The same news in words is for screen readers.
const now = learner.growth(session.before?.level);
const gained = session.before ? PARTS.slice(partsFor(session.before), partsFor(now)) : [];
const grown = session.before ? grownSince(session.before, now) : [];
const coming = nextPart(now);
const news = computed(() => {
  if (!session.counts) return "";
  if (gained.length || grown.length) return [...gained.map(p => p.back), ...grown.map(t => t.news)].join(" ");
  if (now.written === session.before?.written) return "";
  return coming ? `Colour is reaching ${coming.name}. ${coming.words} new word${coming.words > 1 ? "s" : ""} to go.` : "";
});

// A real round played to the end is what earns the offer to go on the home screen. Momo makes it back at home.
if (session.counts && complete.value && session.results.some(r => r && !r.skipped)) roundFinished("practice");

const saved = (lines: string[]) => session.counts ? lines : [];
const line = pick(allPerfect.value ? LINES.roundPerfect : perfect.value >= list.value.length / 2
  ? [...LINES.roundGood, ...saved(LINES.roundGoodSaved)] : [...LINES.roundHard, ...saved(LINES.roundHardSaved)]);

let burst: HTMLElement | undefined;
onMounted(() => { if (allPerfect.value) burst = confetti(); });
onBeforeUnmount(() => burst?.remove());
</script>

<template>
  <section id="summary" class="scene">
    <Landscape :growth="now" :from="session.before" />
    <header><h1 :class="complete ? 'han' : 'partial'" id="sum-title">{{ title }}</h1></header>
    <div class="boat"><p :class="['speech', { later: news }]">{{ line }}</p><Momo :mood="grown.length || allPerfect ? 'wow' : 'happy'" /><i></i></div>
    <div class="deck">
      <p v-if="news" class="unseen" id="sum-news">{{ news }}</p>
      <p v-if="!session.counts" class="note" id="sum-sub">Practice only, so your progress stays as it was.</p>
      <div class="wall" id="wall">
        <section v-for="g in groups" :key="g.grade" :aria-labelledby="'got-' + g.grade">
          <div class="wall-head">
            <h2 :id="'got-' + g.grade"><i :class="g.grade"></i>{{ NAMES[g.grade] }} <span>{{ g.results.length }}</span></h2>
            <button v-if="REVISABLE.has(g.grade)" class="linkish revise-link" :aria-label="`Revise ${NAMES[g.grade].toLowerCase()} words`" @click="revise(g.results)">
              Revise<Icon name="chevron" />
            </button>
          </div>
          <ul>
            <li v-for="r in g.results" :key="r.word.id" :class="{ long: r.word.w.length > 2 }">
              <span class="han">{{ r.word.w }}</span><small>{{ r.word.p }}</small><small v-if="reason(r)">{{ reason(r) }}</small>
            </li>
          </ul>
        </section>
      </div>
      <div class="foot">
      <div class="dock">
        <button class="btn primary big" id="again" @click="again">{{ fromLibrary ? "Practise again" : reviewsLeft ? "Review more" : "Another round" }}</button>
        <button v-if="fromLibrary" class="quiet" id="back-btn" aria-label="Back to words" @click="router.push(session.returnTo)">Back</button>
        <button v-else class="quiet" id="home-btn" @click="router.push({ name: 'home' })">Done</button>
      </div>
      </div>
    </div>
  </section>
</template>
