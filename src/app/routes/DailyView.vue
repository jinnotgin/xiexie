<script setup lang="ts">
/**
 * The daily five, a test: write each word from memory, then Submit or Skip. Nothing is checked or hinted at while
 * writing. Submitting marks the word and shows it next to the answer, and there is no second go. Getting all five
 * right finds a sixth. Each marked word is kept, so leaving and coming back carries on.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { COUNT, isRight, matchOf, packInk, wordScore, type Ink } from "../../lib/daily";
import { closeness, type CharMedians } from "../../features/practice/lib/relaxed";
import { relaxedChecker } from "../../features/practice/lib/checker";
import { markInk } from "../../features/practice/lib/mark";
import { charData } from "../../lib/chardata";
import { confetti } from "../../lib/dom";
import { speak, speechOk } from "../../lib/speech";
import { track } from "../../lib/analytics";
import { useProgressStore } from "../../stores/progress";
import { useDailyStore } from "../../features/daily/stores/daily";
import { useMomoLine } from "../../features/practice/composables/useMomoLine";
import { useTimers, type Timer } from "../../composables/useTimers";
import MomoLine from "../../features/practice/components/MomoLine.vue";
import InkPad from "../../features/practice/components/InkPad.vue";
import WrittenInk from "../../features/daily/components/WrittenInk.vue";
import GridSvg from "../../components/GridSvg.vue";
import HanziStage from "../../components/HanziStage.vue";
import Icon from "../../components/Icon.vue";
import Momo from "../../components/Momo.vue";

const daily = useDailyStore();
const learner = useProgressStore();
const router = useRouter();
const timers = useTimers();
const { later, cancel } = timers;
const { line: momo, say } = useMomoLine();

const BOX = 1000;   // ink is kept in a box this wide, whatever size the pad is

const phase = ref<"writing" | "marking" | "done" | "bonus" | "sending" | "failed" | "late">("writing");
const at = ref(0);                       // which of today's words is on the card
const word = computed(() => daily.words[at.value]);
const chars = computed(() => [...word.value?.w ?? ""]);
const onBonus = computed(() => at.value >= COUNT);

const padArea = ref<HTMLElement>();
const nextBtn = ref<HTMLButtonElement>();
const inkPad = ref<InstanceType<typeof InkPad>>();
const size = ref(0);
const mountId = ref(0);
const ci = ref(0);                       // which character the pad is for
const drafts = ref<Ink[]>([]);           // the word as written so far, by character
const marked = computed(() => daily.saved.attempts[at.value]);   // once it's submitted or skipped
let burst: HTMLElement | undefined;

const hasInk = computed(() => !!inkPad.value?.strokes.length);
/** The character to write after this one, or -1 when this is the last. */
const nextEmpty = computed(() => {
  const empty = chars.value.map((_, i) => i).filter(i => i !== ci.value && !drafts.value[i]?.length);
  return empty.find(i => i > ci.value) ?? empty[0] ?? -1;
});
const answerOpts = computed(() => {
  const cell = Math.floor(size.value / Math.max(2, chars.value.length));
  return { width: cell, height: cell, padding: Math.round(cell * 0.07), showOutline: true };
});

function startWord(i: number) {
  at.value = i;
  drafts.value = chars.value.map(() => []);
  phase.value = "writing";
  say("happy", i >= COUNT ? "Just this one. No hurry." : i ? "Next one, from memory." : "One go each. Submit when you're done.");
  nextTick(() => openChar(0));
}

/** Puts a character on the pad, with whatever is already written of it, at the size there is now. */
function openChar(i: number) {
  if (!padArea.value) return;
  ci.value = i;
  size.value = padArea.value.clientWidth - 4;   // the square's border
  mountId.value++;
  const kept = drafts.value[i].map(s => s.map(([x, y]): [number, number] => [x * size.value / BOX, y * size.value / BOX]));
  if (kept.length) nextTick(() => inkPad.value?.load(kept));
}
/** Takes what is on the pad into the word. */
function keepInk() {
  const k = BOX / size.value;
  drafts.value[ci.value] = (inkPad.value?.strokes ?? []).map(s => s.map(([x, y]): [number, number] => [x * k, y * k]));
}
function goTo(i: number) {
  if (phase.value !== "writing" || i === ci.value) return;
  keepInk();
  openChar(i);
}

/** Builds the checker's reference paths in small slices while the learner writes, so marking is quick. */
function warm() { if (!relaxedChecker().warm()) later(warm, 16); }

async function submit() {
  if (phase.value !== "writing" || !hasInk.value) return;
  if (nextEmpty.value >= 0) return goTo(nextEmpty.value);
  keepInk();
  phase.value = "marking";
  const i = at.value, w = chars.value;
  const ink = drafts.value.map(d => packInk(d, BOX));
  await new Promise(res => setTimeout(res, 50));   // the button changes before the checker takes over
  const right = await Promise.all(ink.map((d, k) => markInk(d, w[k], BOX)));
  if (!timers.alive() || daily.saved.attempts.length !== i) return;
  // The same sum the server does, so what is shown here is what counts.
  const matches = ink.map((d, k) => matchOf(closeness(d, (charData()[w[k]] as CharMedians).medians)));
  const wrong = right.flatMap((ok, k) => ok ? [] : [k]);
  track("daily_word_marked", { word: w.join(""), wrong: wrong.length, matches });
  finishWord(ink, wrong, matches);
}
function skip() { if (phase.value === "writing") finishWord([], [], []); }

async function finishWord(ink: Ink[], wrong: number[], matches: number[]) {
  const skipped = !ink.length, a = { ink, wrong, skipped };
  const score = wordScore(matches, a);
  daily.add({ ...a, score });
  phase.value = "done";
  ignoreTapUntil = performance.now() + 400;
  if (skipped) say("hmm", "No worries. That's how it's written.", { tone: "nudge" });
  else if (wrong.length === 1) say("hmm", `Check ${chars.value[wrong[0]]} against yours.`, { tone: "nudge", glyph: chars.value[wrong[0]] });
  else if (wrong.length) say("hmm", "Not this time. Have a look at the answer.", { tone: "nudge" });
  else if (score >= 90) { say("wow", "Wah, lovely writing!", { tone: "nudge" }); burst = confetti(); }
  else say("happy", isRight(score) ? "Correct! From memory, too." : "Correct, just a bit wobbly.", { tone: "nudge" });
  await nextTick();
  nextBtn.value?.focus({ preventScroll: true });
}

let ignoreTapUntil = 0;   // a second tap on Submit can land on Next, and one on Next can land on Skip
function guardTap(e: MouseEvent) { if (e.detail && performance.now() < ignoreTapUntil) e.stopPropagation(); }
/** Whatever comes after the words written so far: the next word, the bonus, or the result. */
function next() {
  burst?.remove();
  ignoreTapUntil = performance.now() + 400;
  if (daily.finished) return finish();
  if (daily.canBonus) { phase.value = "bonus"; return; }
  startWord(daily.saved.attempts.length);
}
function passBonus() { daily.passBonus(); finish(); }

async function finish() {
  phase.value = "sending";
  const { attempts } = daily.saved;
  const written = attempts.map((a, i) => a.skipped ? "" : daily.words[i].w).join("");
  if (!daily.saved.counted && written) { daily.markCounted(); await learner.countDaily(written); }
  const sent = await daily.send();
  if (!timers.alive()) return;
  if (sent !== "ok") { phase.value = sent; return; }
  const r = daily.saved.result!;
  track("daily_completed", { match: r.match, points: r.points, bonus_written: r.bonus !== null });
  router.replace({ name: "home" });
}

// The square changed size (rotation, split view): fit the ink to it once it settles.
let refitTimer: Timer | undefined;
const resized = new ResizeObserver(() => {
  cancel(refitTimer);
  refitTimer = later(() => {
    const now = (padArea.value?.clientWidth ?? 4) - 4;
    if (!size.value || now <= 0 || now === size.value) return;
    if (phase.value === "writing") { keepInk(); openChar(ci.value); }
    else { size.value = now; mountId.value++; }
  }, 150);
});

onMounted(() => {
  resized.observe(padArea.value!);
  if (!daily.saved.attempts.length) track("daily_started");
  next();
  later(warm, 300);
});
onBeforeUnmount(() => { burst?.remove(); resized.disconnect(); });
</script>

<template>
  <section id="practice" class="daily-side">
    <div class="topbar">
      <button class="close" id="quit" aria-label="Back home. Today's words are kept" @click="router.replace({ name: 'home' })"><Icon name="close" /></button>
      <div v-if="!onBonus" class="round"><span>{{ at + 1 }} / {{ COUNT }}</span><div class="bar" role="progressbar" aria-label="Today's five" :aria-valuenow="daily.saved.attempts.length * 20"><i :style="{ width: daily.saved.attempts.length * 20 + '%' }"></i></div></div>
      <div v-else class="round"><span class="secret-tag"><span class="han" aria-hidden="true">密</span>Secret word</span></div>
    </div>
    <div v-show="phase === 'writing' || phase === 'marking' || phase === 'done'" class="sheet">
      <div class="prompt">
        <div class="prompt-py"><span id="p-py">{{ word?.p }}</span><button class="speak" aria-label="Hear it" :hidden="!speechOk" @click="word && speak(word.w)"><Icon name="speaker" /></button></div>
        <p class="prompt-en" id="p-en">{{ word?.e }}</p>
      </div>
      <div class="slots" role="group" aria-label="Characters in this word">
        <template v-if="phase === 'done'"><span v-for="(ch, i) in chars" :key="i" :class="['slot han done', marked && !marked.skipped && (marked.wrong.includes(i) ? 'wrong' : 'right')]">{{ ch }}</span></template>
        <template v-else><button v-for="(_, i) in chars" :key="i" :class="['slot', i === ci ? 'now' : drafts[i]?.length && 'done']" :disabled="phase === 'marking'" :aria-label="`Character ${i + 1}, ${drafts[i]?.length ? 'written' : 'empty'}`" :aria-current="i === ci" @click="goTo(i)"><WrittenInk v-if="i !== ci && drafts[i]?.length" :ink="drafts[i]" /></button></template>
      </div>
      <div ref="padArea" class="pad-area">
        <div class="stage" :style="size ? { width: size + 4 + 'px', height: size + 4 + 'px' } : undefined">
          <template v-if="size">
            <GridSvg :size="size" />
            <InkPad v-if="phase === 'writing' || phase === 'marking'" :key="mountId" ref="inkPad" :locked="phase === 'marking'" :size="size" :width="Math.max(6, Math.round(size / 35))" />
            <div v-else-if="phase === 'done' && marked" class="marked">
              <div v-if="!marked.skipped" class="yours"><span v-if="size > 240" class="tag">Yours</span><div v-for="(d, i) in marked.ink" :key="i" :class="{ wrong: marked.wrong.includes(i) }"><WrittenInk :ink="d" /></div></div>
              <div class="answer"><span v-if="!marked.skipped && size > 240" class="tag">Answer</span><HanziStage v-for="(ch, i) in chars" :key="mountId + ':' + at + ':' + i" :grid="false" :char="ch" :options="answerOpts" /></div>
              <span :class="['stamp', 'match', marked.skipped ? 'skipped' : marked.wrong.length ? 'off' : marked.score >= 85 ? 'perfect' : 'good']"><b>{{ marked.score }}<i>%</i></b><small>{{ marked.skipped ? "Skipped" : marked.wrong.length ? "Not quite" : "Match" }}</small></span>
            </div>
          </template>
        </div>
      </div>
      <div class="says"><MomoLine v-if="momo.text" :line="momo" /></div>
      <div class="actions split" :hidden="phase === 'done'" @click.capture="guardTap">
        <div class="btn-set">
          <button class="quiet icon-btn" aria-label="Undo" title="Undo" :disabled="phase === 'marking'" @click="inkPad?.undo()"><Icon name="undo" /></button>
          <button class="quiet icon-btn" aria-label="Clear" title="Clear" :disabled="phase === 'marking'" @click="inkPad?.clear()"><Icon name="clear" /></button>
        </div>
        <div class="btn-set">
          <button class="quiet" id="skip" :disabled="phase === 'marking'" @click="skip">Skip</button>
          <button class="btn primary" id="submit" :disabled="phase === 'marking' || !hasInk" :aria-label="nextEmpty >= 0 ? 'Next character' : undefined" @click="submit">{{ phase === "marking" ? "Marking…" : nextEmpty >= 0 ? "Next" : "Submit" }}</button>
        </div>
      </div>
      <div class="actions" id="next-wrap" :hidden="phase !== 'done'" @click.capture="guardTap"><button class="btn primary" id="next" ref="nextBtn" @click="next">Next</button></div>
    </div>

    <div v-if="phase === 'bonus'" class="moment" id="bonus">
      <p class="note">All five right</p>
      <h1>You found the secret word</h1>
      <div class="secret" aria-hidden="true">?<span class="stamp han">密</span></div>
      <p class="aside"><Momo mood="wow" />Psst. One more, a hard one. Up to 100 extra points.</p>
      <div class="moment-actions"><button class="btn primary big" id="bonus-yes" @click="startWord(COUNT)">Write it</button><button class="quiet" id="bonus-no" @click="passBonus">See my result</button></div>
    </div>
    <div v-else-if="phase === 'sending'" class="moment" role="status"><Momo mood="happy" /><h1>Adding up your strokes…</h1></div>
    <div v-else-if="phase === 'failed'" class="moment" role="alert">
      <Momo mood="hmm" /><h1>Couldn't send your words</h1><p class="note">They're safe on this device. Send them before midnight in Singapore.</p>
      <div class="moment-actions"><button class="btn primary big" @click="finish">Try again</button><button class="quiet" @click="router.replace({ name: 'home' })">Later</button></div>
    </div>
    <div v-else-if="phase === 'late'" class="moment" role="alert">
      <Momo mood="hmm" /><h1>That day is over</h1><p class="note">New words are up. Your streak still counts these ones.</p>
      <div class="moment-actions"><button class="btn primary big" @click="router.replace({ name: 'home' })">Back home</button></div>
    </div>
  </section>
</template>
