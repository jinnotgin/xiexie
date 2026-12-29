<script setup lang="ts">
/**
 * The daily five: each word from memory, one go, free writing for everyone so scores compare. A character is
 * locked in as soon as it reads as itself, and the word shows how close it came. Whoever writes all five without
 * Show me or Skip finds a sixth. Each finished word is kept, so leaving and coming back carries on.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { useRouter } from "vue-router";
import { COUNT, matchOf, packInk, wordScore, type Ink } from "../../lib/daily";
import { closeness, type CharMedians, type Pt } from "../../features/practice/lib/relaxed";
import { charData } from "../../lib/chardata";
import { confetti, reduceMotion } from "../../lib/dom";
import { speak, speechOk } from "../../lib/speech";
import { track } from "../../lib/analytics";
import { homeTab } from "../homeTab";
import { useProgressStore } from "../../stores/progress";
import { useDailyStore } from "../../features/daily/stores/daily";
import { useSessionStore } from "../../features/practice/stores/session";
import { useMomoLine } from "../../features/practice/composables/useMomoLine";
import { useRelaxedInk } from "../../features/practice/composables/useRelaxedInk";
import { useTimers, type Timer } from "../../composables/useTimers";
import { safely, type Writer } from "../../lib/writer";
import MomoLine from "../../features/practice/components/MomoLine.vue";
import InkPad from "../../features/practice/components/InkPad.vue";
import GridSvg from "../../components/GridSvg.vue";
import HanziStage from "../../components/HanziStage.vue";
import Icon from "../../components/Icon.vue";
import Momo from "../../components/Momo.vue";

const daily = useDailyStore();
const learner = useProgressStore();
const session = useSessionStore();
const router = useRouter();
const timers = useTimers();
const { later, cancel } = timers;
const { line: momo, say } = useMomoLine();

const phase = ref<"writing" | "done" | "bonus" | "sending" | "failed" | "late">("writing");
const cur = computed(() => session.cur);
const at = ref(0);                       // which of today's words is on the card
const onBonus = computed(() => at.value >= COUNT);
const score = ref(0);

const stageEl = ref<HTMLDivElement>();
const padArea = ref<HTMLElement>();
const nextBtn = ref<HTMLButtonElement>();
const inkPad = ref<InstanceType<typeof InkPad>>();
const writerSize = ref(0);
const mountId = ref(0);
const charPassed = ref(false);
const writerOpts = shallowRef<Record<string, unknown>>({});
let writer: Writer | null = null;
let inks: Ink[] = [];                    // the word so far, by character, as it will be sent
let matches: number[] = [];
let burst: HTMLElement | undefined;

const ink = useRelaxedInk({ inkPad, writerSize, relaxed: ref(true), charPassed, mountId, timers, say, shake, pass });
const { rivalChar } = ink;
const rivalOpts = computed(() => ({ width: writerSize.value, height: writerSize.value, padding: Math.round(writerSize.value * 0.07), showCharacter: true, showOutline: false }));
const cell = computed(() => {
  const n = cur.value?.word.w.length ?? 1, size = writerSize.value;
  return n === 1 ? size : Math.floor(Math.min(size * 0.92 / n, size * 0.5));
});
const finalOpts = computed(() => ({ width: cell.value, height: cell.value, padding: Math.round(cell.value * 0.07), showOutline: true }));

function shake() {
  const stage = stageEl.value;
  if (reduceMotion || !stage) return;
  stage.classList.remove("shake"); void stage.offsetWidth; stage.classList.add("shake");
}

function startWord(i: number) {
  at.value = i;
  inks = []; matches = [];
  // The session's card is what the ink checker writes to. One word at a time, and nothing here is recorded as practice.
  const { w, p, e } = daily.words[i];
  session.start([{ w, p, e, l: "", id: "daily:" + w }], "/", { relaxed: true, counts: false });
  session.beginCard();
  phase.value = "writing";
  say("happy", i >= COUNT ? "Just this one. No hurry." : i ? "Next one, from memory." : "From memory, one go each.");
  nextTick(mountWriter);
}

/** A fresh pad for the current character, at the size there is now. */
function mountWriter() {
  if (!padArea.value) return;
  cancel(peek); peek = undefined;
  const size = padArea.value.clientWidth - 4;   // the square's border
  writerSize.value = size;
  charPassed.value = false;
  ink.reset();
  writerOpts.value = { width: size, height: size, padding: Math.round(size * 0.07), showCharacter: false, showOutline: false, strokeAnimationSpeed: 1.1 };
  writer = null;
  mountId.value++;
}
function onReady(w: Writer) { writer = w; ink.warm(); }

function pass() {
  const c = session.cur!, ch = c.word.w[c.ci];
  charPassed.value = true;
  const packed = packInk(inkPad.value!.strokes as Pt[][], writerSize.value);
  inks[c.ci] = packed;
  // The same sum the server does, so what is shown here is what counts.
  matches[c.ci] = matchOf(closeness(packed, (charData()[ch] as CharMedians).medians));
  say("happy", `${ch} was a ${matches[c.ci]}% match.`, { tone: "nudge", glyph: ch });
  inkPad.value!.clear(true);
  safely(() => writer?.showCharacter({ duration: 300 }));
  later(charDone, 750);
}
function charDone() {
  const c = session.cur!;
  if (c.done) return;
  c.filled[c.ci] = true;
  if (c.ci + 1 < c.filled.length) { c.ci++; mountWriter(); } else finishWord(false);
}

async function finishWord(skipped: boolean) {
  const c = session.cur!;
  cancel(peek); peek = undefined;
  ink.reset();
  c.done = true;
  if (skipped) c.filled = c.filled.map(() => true);
  const a = { ink: skipped ? [] : inks, shown: c.revealed, skipped };
  score.value = wordScore(matches, a);
  daily.add({ ...a, score: score.value });
  phase.value = "done";
  if (skipped) say("hmm", "No worries. That's how it's written.", { tone: "nudge" });
  else if (c.revealed) say("happy", "With a peek, so 50 at most. Still counts!", { tone: "nudge" });
  else if (score.value >= 90) { say("wow", "Wah, lovely writing!", { tone: "nudge" }); burst = confetti(); }
  else say("happy", "From memory. That's the hard part.", { tone: "nudge" });
  await nextTick();
  nextBtn.value?.focus({ preventScroll: true });
}

let ignoreTapUntil = 0;   // a second tap on Next can land on Show me or Skip in the new card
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
  const chars = attempts.map((a, i) => a.skipped ? "" : daily.words[i].w).join("");
  if (!daily.saved.counted && chars) { daily.markCounted(); await learner.countDaily(chars); }
  const sent = await daily.send();
  if (!timers.alive()) return;
  if (sent !== "ok") { phase.value = sent; return; }
  const r = daily.saved.result!;
  track("daily_completed", { match: r.match, points: r.points, bonus_written: r.bonus !== null });
  router.replace({ name: "home" });
}

let peek: Timer | undefined;
function showMe() {
  const c = session.cur;
  if (!writer || !c || c.done || charPassed.value) return;
  c.revealed = true;
  const w = writer;
  say("happy", "Take a good look…");
  cancel(peek);
  w.showOutline();
  peek = later(() => {
    if (w !== writer || c.done) return;
    safely(() => w.hideOutline());
    say("happy", "Now finish it from memory.");
  }, 2500);
}
function skip() {
  if (!session.cur || session.cur.done || charPassed.value) return;
  finishWord(true);
}

// The square changed size (rotation, split view): fit the ink to it once it settles.
let refitTimer: Timer | undefined;
const resized = new ResizeObserver(() => {
  cancel(refitTimer);
  refitTimer = later(() => {
    const size = (padArea.value?.clientWidth ?? 4) - 4;
    if (!writerSize.value || size <= 0 || size === writerSize.value) return;
    if (phase.value === "done") { writerSize.value = size; mountId.value++; return; }
    if (phase.value !== "writing" || charPassed.value) return;
    const k = size / writerSize.value;
    const kept = (inkPad.value?.strokes ?? []).map(s => s.map(([x, y]): Pt => [x * k, y * k]));
    mountWriter();
    if (kept.length) nextTick(() => inkPad.value?.load(kept));
  }, 150);
});

onMounted(() => {
  homeTab.value = "daily";
  resized.observe(padArea.value!);
  if (!daily.saved.attempts.length) track("daily_started");
  next();
});
onBeforeUnmount(() => { burst?.remove(); resized.disconnect(); session.start([], "/", { relaxed: true, counts: false }); });
</script>

<template>
  <section id="practice" class="daily-side">
    <div class="topbar">
      <button class="close" id="quit" aria-label="Back home. Today's words are kept" @click="router.replace({ name: 'home' })"><Icon name="close" /></button>
      <div v-if="!onBonus" class="round"><span>{{ at + 1 }} / {{ COUNT }}</span><div class="bar" role="progressbar" aria-label="Today's five" :aria-valuenow="daily.saved.attempts.length * 20"><i :style="{ width: daily.saved.attempts.length * 20 + '%' }"></i></div></div>
      <div v-else class="round"><span class="secret-tag"><span class="han" aria-hidden="true">密</span>Secret word</span></div>
    </div>
    <div v-show="phase === 'writing' || phase === 'done'" class="sheet">
      <div class="prompt">
        <div class="prompt-py"><span id="p-py">{{ cur?.word.p }}</span><button class="speak" aria-label="Hear it" :hidden="!speechOk" @click="cur && speak(cur.word.w)"><Icon name="speaker" /></button></div>
        <p class="prompt-en" id="p-en">{{ cur?.word.e }}</p>
      </div>
      <div class="slots" role="group" aria-label="Characters in this word">
        <template v-if="cur"><span v-for="(ch, i) in [...cur.word.w]" :key="i" :class="['slot han', cur.filled[i] ? 'done' : i === cur.ci && 'now']">{{ cur.filled[i] ? ch : "" }}</span></template>
      </div>
      <div ref="padArea" class="pad-area">
        <div class="stage" ref="stageEl" :style="writerSize ? { width: writerSize + 4 + 'px', height: writerSize + 4 + 'px' } : undefined">
          <template v-if="cur && phase === 'writing' && writerSize">
            <HanziStage :key="mountId" :char="cur.word.w[cur.ci]" :size="writerSize" :options="writerOpts" @ready="onReady" />
            <InkPad :key="'ink' + mountId" ref="inkPad" :locked="charPassed" :size="writerSize" :width="Math.max(6, Math.round(writerSize / 35))" @start="ink.onInkStart" @end="ink.onInkEnd" />
            <Transition name="rival">
              <div v-if="rivalChar" :key="rivalChar + mountId" class="rival-ghost"><HanziStage marker :grid="false" :char="rivalChar" :options="rivalOpts" /></div>
            </Transition>
          </template>
          <template v-else-if="cur && phase === 'done'">
            <GridSvg :size="writerSize" />
            <div class="final-word"><HanziStage v-for="(ch, i) in [...cur.word.w]" :key="mountId + ':' + at + ':' + i" :grid="false" :char="ch" :options="finalOpts" /></div>
            <span :class="['stamp', 'match', score >= 85 ? 'perfect' : score ? 'good' : 'skipped']"><b>{{ score }}<i>%</i></b><small>{{ score ? "Match" : "Skipped" }}</small></span>
          </template>
        </div>
      </div>
      <div class="says"><MomoLine v-if="momo.text" :line="momo" /></div>
      <div class="actions split" :hidden="phase === 'done'" @click.capture="guardTap">
        <div class="btn-set">
          <button class="quiet icon-btn" aria-label="Undo" title="Undo" @click="ink.undo"><Icon name="undo" /></button>
          <button class="quiet icon-btn" aria-label="Clear" title="Clear" @click="ink.clear"><Icon name="clear" /></button>
        </div>
        <div class="btn-set">
          <button class="quiet" id="showme" @click="showMe">Show me</button>
          <button class="quiet" id="skip" @click="skip">Skip</button>
        </div>
      </div>
      <div class="actions" id="next-wrap" :hidden="phase !== 'done'"><button class="btn primary" id="next" ref="nextBtn" @click="next">Next</button></div>
    </div>

    <div v-if="phase === 'bonus'" class="moment" id="bonus">
      <p class="note">All five, from memory</p>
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
