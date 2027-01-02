<script setup lang="ts">
/**
 * The writing card. Session data lives in the session store; this view drives
 * one character at a time and shows the graded result. Strict mode runs the
 * HanziWriter quiz, stroke by stroke; freehand mode collects free ink on an InkPad
 * and checks the whole character at once (composables/useFreehandInk.ts). Quiz rounds use the home
 * page's mode and are recorded. Practice picked from the library is never recorded and
 * can switch modes from the top bar without changing the home setting.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { useRouter } from "vue-router";
import type { Grade, Mood } from "../../types";
import type { Pt } from "../../features/practice/lib/freehand";
import { LINES, pick } from "../../lib/momo";
import { STAMPS, noteKind } from "../../lib/srs";
import { confetti, reduceMotion } from "../../lib/dom";
import { speak, speechOk } from "../../lib/speech";
import { track } from "../../lib/analytics";
import { useProgressStore } from "../../stores/progress";
import { useSessionStore } from "../../features/practice/stores/session";
import { useKeydown } from "../../composables/useKeydown";
import { useMomoLine } from "../../features/practice/composables/useMomoLine";
import { useFreehandInk } from "../../features/practice/composables/useFreehandInk";
import { resultLines } from "../../features/practice/lib/resultLine";
import { stallReporter } from "../../features/practice/lib/strictStall";
import { useTimers, type Timer } from "../../composables/useTimers";
import { animate, outlineShowing, quizProgress, safely, type Writer } from "../../lib/writer";
import MomoLine from "../../features/practice/components/MomoLine.vue";
import GridSvg from "../../components/GridSvg.vue";
import HanziStage from "../../components/HanziStage.vue";
import Icon from "../../components/Icon.vue";
import WordNav from "../../features/practice/components/WordNav.vue";
import InkPad from "../../features/practice/components/InkPad.vue";

const learner = useProgressStore();
const session = useSessionStore();
const router = useRouter();

const stageEl = ref<HTMLDivElement>();
const nextBtn = ref<HTMLButtonElement>();
const { line: momo, say: setMomo } = useMomoLine();
const timers = useTimers();
const { later, cancel } = timers;

const padArea = ref<HTMLElement>();
const padObserver = new ResizeObserver(() => scheduleRefit());

const cur = computed(() => session.cur);
const phase = ref<"writing" | "done">("writing");
const grade = ref<Grade>("perfect");
const skippedWord = ref(false);
// An extra go at a word that needed Show me. It is written on a card of its own, so the result and progress stay as they were.
const extraGo = ref(false);
const canRewrite = computed(() => grade.value === "again" && !skippedWord.value);

// Writing phase: one HanziStage, re-keyed for every character / restart.
const mountId = ref(0);
const writerSize = ref(0);
const stageBox = ref<number | null>(null);
const writerOpts = shallowRef<Record<string, unknown>>({});
let writer: Writer | null = null;
const LENIENCY = 1.25;
let stall: ReturnType<typeof stallReporter> | undefined;   // strict mode: reports strokes that keep being refused
function dropStall() { stall?.drop(); stall = undefined; }

// Freehand mode: free writing, re-checked as a whole after every pen-up until it's close enough.
const freehand = ref(false);
const inkPad = ref<InstanceType<typeof InkPad>>();
const inkWidth = ref(8);
const charPassed = ref(false);   // also locks the ink pad until the next character replaces it
function setFace(mood: Mood) { const before = momo.mood; momo.mood = mood; return before; }
const ink = useFreehandInk({ inkPad, writerSize, freehand, charPassed, mountId, timers, say: setMomo, face: setFace, shake: shakeStage, pass: passChar });
const { rivalChar } = ink;
type Drafts = Map<number, { size: number; strokes: Pt[][] }>;
const savedInk = new Map<number, Drafts>();
let drafts: Drafts = new Map();
const canEdit = computed(() => !charPassed.value && !inkPad.value?.fading && !!inkPad.value?.strokes.length);
const rivalOpts = computed(() => ({
  width: writerSize.value, height: writerSize.value, padding: Math.round(writerSize.value * 0.07),
  showCharacter: true, showOutline: false,
}));

// Result phase: the whole word, the verdict and an optional stroke-order replay.
const finalSize = ref(0);
const finalOpts = shallowRef<Record<string, unknown>>({});
const replayHidden = ref(true);
const replayBusy = ref(false);
let finalWriters: Writer[] = [];
let burst: HTMLElement | undefined;
function resetReplay() {
  // A pending animation belongs to the previous array of writers.
  finalWriters = [];
  replayBusy.value = false;
}

let peekTimer: Timer | undefined;
function cancelPeek() { cancel(peekTimer); peekTimer = undefined; }

const verdict = ref(false);   // the line under the square is the word's result
const doneShare = computed(() => session.completedCount / session.queue.length);
// Words that come round again are counted on their own, so the goal doesn't move.
const counter = computed(() => {
  const n = Math.min(session.idx + 1, session.queue.length), extra = session.queue.length - session.total;
  return n <= session.total ? `${n} / ${session.total}` : `Once more: ${n - session.total} / ${extra}`;
});
const slotClass = (i: number) => {
  const c = cur.value!;
  return "slot han" + (c.filled[i] ? " done" : i === c.ci ? " now" : "");
};

function stageSize() {
  return padArea.value!.clientWidth - 4; // allow for the square's border
}

/** Shakes the writing box: that stroke or attempt was wrong. Restarts the animation if it's still running. */
function shakeStage() {
  const stage = stageEl.value;
  if (reduceMotion || !stage) return;
  stage.classList.remove("shake"); void stage.offsetWidth; stage.classList.add("shake");
}

// The card changed width (rotation, split view, window resize): fit the square to it again once it settles.
let refitTimer: Timer | undefined;
function scheduleRefit() {
  cancel(refitTimer);
  refitTimer = later(() => { refitTimer = undefined; refit(); }, 150);
}

function refit() {
  const c = session.cur;
  if (!c || !stageEl.value) return;
  const size = stageSize();
  if (phase.value === "done") {
    if (size === finalSize.value) return;
    // The finished word is just a drawing: lay it out again. A replay in progress is dropped.
    resetReplay();
    layoutFinal(size);
    mountId.value++;
    return;
  }
  if (size === writerSize.value || c.done || charPassed.value) return;
  if (freehand.value) {
    // Ink is kept, scaled to the new box. The checker normalises it, so its verdict doesn't change.
    const k = size / writerSize.value;
    const scaled = (inkPad.value?.strokes ?? []).map(st => st.map(([x, y]): Pt => [x * k, y * k]));
    mountWriter({ keepStall: true });
    if (scaled.length) restoreInk(scaled);
    return;
  }
  // Strict: the quiz tracks strokes against the old size, so a character in progress starts over.
  const q = quizProgress(writer);
  if (q && !q.active) return;   // just finished; the next character mounts at the new size
  const started = !!q && q.next > 0;
  safely(() => writer?.cancelQuiz());
  cancelPeek();
  mountWriter();
  if (started) setMomo("hmm", "The screen changed size. Start this one again.", { tone: "nudge" });
}

const startLine = () => pick(session.freehand ? LINES.freehandStart : LINES.start);

function renderCard() {
  cancelPeek();
  drafts = savedInk.get(session.idx) ?? new Map();
  savedInk.delete(session.idx);
  const again = session.beginCard();
  const result = session.results[session.idx];
  if (result) {
    // Completed cards are read-only. Never record a second result on a visit.
    resetReplay();
    layoutFinal(stageSize());
    mountId.value++;
    phase.value = "done";
    grade.value = result.grade;
    skippedWord.value = result.skipped;
    verdict.value = true;
    replayHidden.value = false;
    setMomo("happy", `You've finished this word. ${canRewrite.value ? "Write it again" : "Watch it"} or keep going.`);
    return;
  }
  phase.value = "writing";
  verdict.value = false;
  resetReplay();
  setMomo("happy", drafts.size ? "Carry on where you left off." : again ? "This one again. You've seen it, now from memory." : learner.progress.size || session.completedCount ? startLine() : LINES.firstWord[0]);
  mountWriter();
}

function restoreInk(strokes: Pt[][]) {
  const id = mountId.value;
  nextTick(() => {
    if (id !== mountId.value || !inkPad.value) return;
    inkPad.value.load(strokes);
    ink.onInkEnd();
  });
}

/** Mounts a fresh writer (and ink pad) for the current character at the current size. */
function mountWriter({ keepStall = false } = {}) {
  dropStall();
  const size = stageSize();
  writerSize.value = size;
  stageBox.value = size + 4;
  freehand.value = session.freehand;
  charPassed.value = false;
  ink.reset({ keepStall });
  inkWidth.value = Math.max(8, Math.round(size / 26));
  writerOpts.value = {
    width: size, height: size, padding: Math.round(size * 0.07),
    showCharacter: false, showOutline: false,
    drawingWidth: inkWidth.value,
    strokeHighlightSpeed: 0.5, strokeAnimationSpeed: 1.1, delayBetweenStrokes: 140,
  };
  writer = null;
  mountId.value++;
  const index = session.cur!.ci;
  const draft = drafts.get(index);
  if (freehand.value && draft) {
    drafts.delete(index);
    const k = size / draft.size;
    restoreInk(draft.strokes.map(st => st.map(([x, y]): Pt => [x * k, y * k])));
  }
}

function onWriterReady(w: Writer) {
  writer = w;
  const c = session.cur!;
  const ch = c.word.w[c.ci];
  if (freehand.value) { ink.warm(); return; }
  const report = stall = stallReporter(track, {
    character: ch, leniency: LENIENCY, padSize: writerSize.value,
    build: document.querySelector<HTMLMetaElement>('meta[name="build-commit"]')?.content ?? "",
    countsProgress: session.counts && !extraGo.value,
    help: () => ({ hint_count: c.hints, was_revealed: c.revealed }),
  });
  w.quiz({
    showHintAfterMisses: 3, highlightOnComplete: true, leniency: LENIENCY,
    onMistake: d => {
      report.miss(d, outlineShowing(w));
      c.mistakes++;
      shakeStage();
      if (d.missingHook) setMomo("hmm", LINES.missingHook[d.missingHook], { tone: "nudge" });
      else if (d.mistakesOnStroke >= 3) setMomo("hmm", "Watch the stroke light up, then draw it the same way.", { tone: "nudge" });
      else setMomo("hmm", pick(LINES.mistake));
    },
    // One slip put right only gets Momo's smile back; a word of cheer is for a stroke that took a few tries.
    onCorrectStroke: d => {
      report.hit(d, outlineShowing(w));
      if (d.missingHook) { setMomo("happy", LINES.hookForgiven[d.missingHook], { tone: "nudge" }); return; }
      if (momo.mood !== "hmm") return;
      if (d.mistakesOnStroke >= 2) setMomo("happy", pick(LINES.back));
      else momo.mood = "happy";
    },
    onComplete: d => {
      const b = d.backwards?.length ?? 0;
      // Misplaced strokes are accepted quietly: no note, no effect on the grade
      if (!c.revealed && b) c.notes.push({ ch, order: 0, backwards: b });
      charPassed.value = true;
      later(charDone, 380);
    },
  });
}

function passChar(clean = true) {
  charPassed.value = true;
  if (!clean) setMomo("happy", "Just caught that one. Counts!");
  inkPad.value?.clear(true);
  safely(() => writer?.showCharacter({ duration: 300 }));
  later(charDone, 650);
}

/** Switches this round's mode. A character in progress starts over in the new mode; finished ones stay. */
function setMode(v: boolean) {
  if (session.freehand === v) return;
  drafts.clear();
  savedInk.clear();
  session.freehand = v;
  const c = session.cur;
  if (!c || c.done || phase.value !== "writing" || charPassed.value) return;   // takes effect from the next character
  track("practice_mode_switched", { mode: v ? "freehand" : "strict" });
  safely(() => writer?.cancelQuiz());
  cancelPeek();
  setMomo("happy", startLine());
  mountWriter();
}

/** Freehand slots double as back navigation. Keep drafts by position, including repeated characters. */
function pickChar(i: number) {
  const c = session.cur;
  if (!c || c.done || (c.filled[i] && !freehand.value) || i === c.ci || phase.value !== "writing" || charPassed.value) return;
  if (freehand.value) {
    if (canEdit.value) drafts.set(c.ci, { size: writerSize.value, strokes: inkPad.value!.strokes });
    c.filled[i] = false;
  }
  safely(() => writer?.cancelQuiz());
  cancelPeek();
  c.ci = i;
  setMomo("happy", drafts.has(i) ? "Carry on where you left off." : "Okay, this one first.");
  mountWriter();
}

function charDone() {
  const c = session.cur!;
  if (c.done) return;
  c.filled[c.ci] = true;
  // On to the next empty box, or back to one that was passed over.
  const after = c.filled.indexOf(false, c.ci + 1), next = after < 0 ? c.filled.indexOf(false) : after;
  if (next >= 0) {
    c.ci = next;
    setMomo("happy", "Good. Now the next one.");
    mountWriter();
  } else finishWord();
}

async function finishWord(skipped = false) {
  if (extraGo.value) return endExtraGo(true);
  const c = session.cur!;
  dropStall();
  safely(() => writer?.cancelQuiz());
  cancelPeek();
  const g = session.finishCard(skipped);
  track("practice_word_completed", {
    grade: g,
    character_count: [...c.word.w].length,
    mistake_count: c.mistakes,
    hint_count: c.hints,
    shaky_count: c.shaky,
    was_revealed: c.revealed,
    was_skipped: skipped,
    mode: freehand.value ? "freehand" : "strict",
    counts_progress: session.counts,
  });
  // Skipping leaves saved progress and the streak alone.
  if (session.counts && !skipped) await learner.record(c.word, g);
  if (!timers.alive()) return;

  // Show the whole word in the box, with the verdict under it.
  layoutFinal(stageSize());
  grade.value = g;
  skippedWord.value = skipped;
  phase.value = "done";

  // The verdict, or what was different about it.
  verdict.value = true;
  const kind = g === "good" ? noteKind(c.notes) : null;
  const chars = c.notes.map(n => n.ch).join(" and ");
  const noteLine = kind && {
    both: `Correct! The strokes in ${chars} went a bit differently from usual.`,
    order: `Correct! Only the stroke order in ${chars} was different.`,
    backwards: `Correct! A stroke in ${chars} went the other way.`,
  }[kind];
  if (skipped) setMomo("happy", "Here's the word. Watch it written or move on.", { tone: "nudge" });
  else setMomo(g === "perfect" ? "wow" : "happy", noteLine || pick(resultLines(g, c, session.counts)), { tone: "nudge" });
  // Offer the usual stroke order unless it was just written perfectly, and always after free writing.
  replayHidden.value = g === "perfect" && !freehand.value;
  await nextTick();
  if (g === "perfect") burst = confetti();
  nextBtn.value?.focus({ preventScroll: true });
}

function writeAgain() {
  session.beginExtraGo();
  extraGo.value = true;
  drafts = new Map();
  resetReplay();
  verdict.value = false;
  phase.value = "writing";
  setMomo("happy", pick(LINES.rewrite));
  mountWriter();
}

/** Back to the word's result, with the extra go written or given up. */
function endExtraGo(written: boolean) {
  const c = session.cur!;
  extraGo.value = false;
  dropStall();
  safely(() => writer?.cancelQuiz());
  ink.reset();
  charPassed.value = false;
  renderCard();
  if (written) setMomo("happy", pick(c.revealed || c.hints ? LINES.rewrittenHelped : LINES.rewritten), { tone: "nudge" });
}

function layoutFinal(size: number) {
  const n = session.cur!.word.w.length;
  const cell = n === 1 ? size : Math.floor(Math.min(size * 0.92 / n, size * 0.5));
  stageBox.value = size + 4;
  finalSize.value = size;
  finalOpts.value = {
    width: cell, height: cell, padding: Math.round(cell * 0.07), showOutline: true,
    strokeAnimationSpeed: 1, delayBetweenStrokes: 220,
  };
}

async function replay() {
  const c = session.cur;
  const writers = finalWriters;
  if (!c || !writers.length || replayBusy.value) return;
  replayBusy.value = true;
  // Replay the characters that had notes first; if none had notes, replay them all.
  const withNotes = new Set(c.notes.map(n => n.ch));
  const targets = writers.filter((_, i) => !withNotes.size || withNotes.has(c.word.w[i]));
  for (const w of targets) safely(() => w.hideCharacter());
  for (const w of targets) {
    await animate(w);
    if (!timers.alive() || writers !== finalWriters) return;
  }
  replayBusy.value = false;
}

// A second tap on Next can land on Show me or Skip in the new card.
let ignoreTapUntil = 0;
function guardTap(e: MouseEvent) {
  if (e.detail && performance.now() < ignoreTapUntil) e.stopPropagation();
}

function jumpWord(i: number) {
  if (i === session.idx || i < 0 || i >= session.queue.length) return;
  if (phase.value === "writing") {
    if (!cur.value || cur.value.done || charPassed.value) return;
    if (canEdit.value) drafts.set(cur.value.ci, { size: writerSize.value, strokes: inkPad.value!.strokes });
    if (drafts.size && !extraGo.value) savedInk.set(session.idx, drafts);
    extraGo.value = false;
  }
  burst?.remove();
  ink.reset();
  charPassed.value = false;
  session.idx = i;
  renderCard();
}

function next() {
  burst?.remove();
  ignoreTapUntil = performance.now() + 400;
  if (session.advance()) return renderCard();
  track("practice_session_completed", {
    initial_word_count: session.total,
    completed_card_count: session.completedCount,
    requeued_word_count: session.requeued.size,
  });
  router.replace({ name: "summary" });
}

function hint() {
  const c = session.cur;
  if (!writer || !c || c.done || charPassed.value) return;
  // Hint: trace just the next stroke to write, once, then it fades.
  const q = freehand.value ? null : quizProgress(writer);
  const next = freehand.value ? ink.nextHint() : q?.active && q.next < q.strokes ? q.next : -1;
  if (next < 0) return;
  ink.stopNudge();
  c.hints++;
  track("practice_hint_requested", { hint_count: c.hints });
  setMomo("happy", "Watch where it starts, and which way it goes.");
  safely(() => writer?.highlightStroke(next));
}

function showMe() {
  const c = session.cur;
  if (!writer || !c || c.done || charPassed.value) return;
  if (!c.revealed) track("practice_word_revealed");
  c.revealed = true;
  // Show me: flash the whole character, keep the strokes already written.
  const w = writer;
  setMomo("happy", "Take a good look…");
  cancelPeek();
  w.showOutline();
  peekTimer = later(() => {
    if (w !== writer || c.done) return;
    safely(() => w.hideOutline());
    setMomo("happy", "Now try it from memory.");
  }, 2500);
}

function skip() {
  if (!session.cur || session.cur.done || charPassed.value) return;
  ink.reset();
  track("practice_word_skipped");
  finishWord(true);
}

function quit() {
  track("practice_session_abandoned", {
    initial_word_count: session.total,
    completed_card_count: session.completedCount,
  });
  safely(() => writer?.cancelQuiz());
  if (session.completedCount) router.replace({ name: "summary" });
  else router.replace(session.returnTo);
}

useKeydown(e => {
  if (document.querySelector("dialog[open]") || e.defaultPrevented || e.target instanceof HTMLButtonElement) return;
  if (e.key === "Enter" && phase.value === "done") { e.preventDefault(); next(); }
});

onMounted(() => { renderCard(); padObserver.observe(padArea.value!); });
onBeforeUnmount(() => { dropStall(); burst?.remove(); padObserver.disconnect(); });
</script>

<template>
  <section id="practice">
    <div class="topbar">
      <button class="close" id="quit" aria-label="End session" @click="quit"><Icon name="close" /></button>
      <div class="round" :hidden="session.total < 2">
        <WordNav v-if="session.freehand && session.total > 1" :disabled="phase === 'writing' && (charPassed || !!cur?.done)" @jump="jumpWord" />
        <span>{{ counter }}</span>
        <div class="bar" id="dots" role="progressbar" aria-label="Round" :aria-valuenow="Math.round(doneShare * 100)"><i :style="{ width: doneShare * 100 + '%' }"></i></div></div>
      <div v-if="!session.counts" class="seg mode-switch" id="mode-switch" role="group" aria-label="Writing mode for this round">
        <button id="round-freehand" :aria-pressed="session.freehand" @click="setMode(true)">Freehand</button>
        <button id="round-strict" :aria-pressed="!session.freehand" @click="setMode(false)">Stroke by stroke</button>
      </div>
    </div>
    <div class="sheet">
      <div class="prompt">
        <div :class="['prompt-py', { long: (cur?.word.p.length ?? 0) > 11 }]"><span id="p-py">{{ cur?.word.p }}</span><button class="speak" id="p-speak" aria-label="Hear it" :hidden="!speechOk" @click="cur && speak(cur.word.w)"><Icon name="speaker" /></button></div>
        <p class="prompt-en" id="p-en">{{ cur?.word.e }}</p>
      </div>
      <div class="slots" id="slots" role="group" aria-label="Characters in this word">
        <template v-if="cur"><button v-for="(ch, i) in [...cur.word.w]" :key="i" :class="slotClass(i)" :disabled="cur.done || charPassed || (cur.filled[i] && !freehand)" :aria-current="i === cur.ci && !cur.done ? 'step' : undefined"
          :aria-label="cur.filled[i] ? freehand && !cur.done ? `Rewrite ${ch}` : `${ch}, written` : `Write character ${i + 1}`" @click="pickChar(i)">{{ cur.filled[i] ? ch : "" }}</button></template>
      </div>
      <div ref="padArea" class="pad-area">
        <div :class="['stage', { replaying: replayBusy }]" id="stage" ref="stageEl" :style="stageBox ? { width: stageBox + 'px', height: stageBox + 'px' } : undefined">
          <HanziStage v-if="cur && phase === 'writing' && writerSize" :key="mountId" :char="cur.word.w[cur.ci] ?? ''"
            :size="writerSize" :options="writerOpts" @ready="onWriterReady" />
          <InkPad v-if="cur && phase === 'writing' && writerSize && freehand" :key="'ink' + mountId" ref="inkPad" :locked="charPassed"
            :size="writerSize" :width="Math.max(6, Math.round(inkWidth * 0.75))" @start="ink.onInkStart" @end="ink.onInkEnd" />
          <template v-else-if="cur && phase === 'done'">
            <GridSvg :size="finalSize" />
            <div class="final-word">
              <HanziStage v-for="(ch, i) in [...cur.word.w]" :key="mountId + ':' + i" :grid="false" :char="ch"
                :options="finalOpts" @ready="(w: Writer) => (finalWriters[i] = w)" />
            </div>
            <span :class="['stamp', skippedWord ? 'skipped' : grade]"><span class="han" aria-hidden="true">{{ skippedWord ? "跳" : STAMPS[grade].ch }}</span><small>{{ skippedWord ? "Skipped" : STAMPS[grade].label }}</small></span>
          </template>
          <Transition name="rival">
            <div v-if="rivalChar && phase === 'writing'" :key="rivalChar + mountId" class="rival-ghost">
              <HanziStage marker :grid="false" :char="rivalChar" :options="rivalOpts" />
            </div>
          </Transition>
        </div>
      </div>
      <div :class="['says', verdict && ['verdict', grade]]"><MomoLine v-if="momo.text" :line="momo" /></div>
      <div class="actions" id="actions" @click.capture="guardTap" :class="{ split: freehand }" :hidden="phase === 'done'">
        <div v-if="freehand" class="btn-set" id="ink-actions">
          <button class="quiet icon-btn" id="undo" :disabled="!canEdit" aria-label="Undo" title="Undo" @click="ink.undo"><Icon name="undo" /></button>
          <button class="quiet icon-btn" id="clear" :disabled="!canEdit" aria-label="Clear" title="Clear" @click="ink.clear"><Icon name="clear" /></button>
        </div>
        <div class="btn-set">
          <button :disabled="charPassed || !!inkPad?.fading" class="quiet" id="hint" @click="hint">Hint</button>
          <button :disabled="charPassed || !!inkPad?.fading" class="quiet" id="showme" @click="showMe">Show me</button>
          <button v-if="extraGo" class="quiet" id="end-extra" :disabled="charPassed" @click="endExtraGo(false)">Done</button>
          <button v-else class="quiet" id="skip" :disabled="charPassed" @click="skip">Skip</button>
        </div>
      </div>
      <div class="actions" id="next-wrap" :hidden="phase !== 'done'">
        <button class="btn primary" id="next" ref="nextBtn" @click="next">Next</button>
        <button v-if="canRewrite" class="quiet" id="rewrite" @click="writeAgain">Write it again</button>
        <button v-else class="quiet" id="replay" :hidden="replayHidden" :disabled="replayBusy" @click="replay">Watch it written</button>
      </div>
    </div>
    <p v-if="!session.counts" class="tip practice-note" id="practice-note">Practice only. Progress stays the same.</p>
  </section>
</template>
