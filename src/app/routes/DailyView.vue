<script setup lang="ts">
/**
 * The daily five, a test: write each word from memory, then Submit or Skip. Nothing is checked or hinted at while
 * writing. One character can be left blank, which gets it wrong. Submitting marks the word in red pen, above the answer, and there is no second go. Getting part of all
 * five finds a sixth. Each marked word is kept, so leaving and coming back carries on.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { COUNT, levelOf, packInk, rightCount, scoreOf, timeOf, type Attempt, type Ink } from "../../lib/daily";
import { freehandChecker } from "../../features/practice/lib/checker";
import { markWord } from "../../features/practice/lib/daily/markWord";
import { confetti, glide, reduceMotion } from "../../lib/dom";
import { LINES, pick } from "../../lib/momo";
import { speak, speechOk } from "../../lib/speech";
import { showTab } from "../homeTab";
import { roundFinished } from "../../lib/install";
import { track } from "../../lib/analytics";
import { WORDS } from "../../data/words";
import { useProgressStore } from "../../stores/progress";
import { useDailyStore } from "../../features/daily/stores/daily";
import { useTimers, type Timer } from "../../composables/useTimers";
import InkPad from "../../features/practice/components/InkPad.vue";
import { useStartSession } from "../../features/practice/composables/useStartSession";
import { useWritingClock } from "../../features/daily/composables/useWritingClock";
import DailyClock from "../../features/daily/components/DailyClock.vue";
import DailyHeading from "../../features/daily/components/DailyHeading.vue";
import DailyMore from "../../features/daily/components/DailyMore.vue";
import DailyReport from "../../features/daily/components/DailyReport.vue";
import DailyPaper from "../../features/daily/components/DailyPaper.vue";
import PenMark from "../../features/daily/components/PenMark.vue";
import PrintedChar from "../../features/daily/components/PrintedChar.vue";
import WordMark from "../../features/daily/components/WordMark.vue";
import WrittenInk from "../../features/daily/components/WrittenInk.vue";
import GridSvg from "../../components/GridSvg.vue";
import Icon from "../../components/Icon.vue";
import Momo from "../../components/Momo.vue";

const daily = useDailyStore();
const learner = useProgressStore();
const router = useRouter();
const startSession = useStartSession();
const timers = useTimers();
const { later, cancel } = timers;

const BOX = 1000;   // ink is kept in a box this wide, whatever size the pad is

const phase = ref<"writing" | "marking" | "done" | "bonus" | "sending" | "result" | "more" | "failed" | "late">("writing");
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
const seen = ref<boolean[]>([]);         // which characters have been on the pad: one left empty after that is a blank
const marked = computed(() => daily.saved.attempts[at.value]);   // once it's submitted or skipped
const clock = useWritingClock();
/** Adds up over the five words. The sixth is timed too, but finding it shouldn't make the total look slower. */
const spent = computed(() => (timeOf(daily.saved.attempts.map(a => a.ms)) ?? 0) + (onBonus.value ? 0 : clock.ms.value));
const settled = ref(false);              // the marks are on the page
let burst: HTMLElement | undefined;

/** The word with what's on the pad right now, for the small copies of it. */
const live = computed(() => {
  const strokes = inkPad.value?.strokes, k = BOX / size.value;
  return drafts.value.map((d, i): Ink => i === ci.value && strokes ? strokes.map(s => s.map(([x, y]): [number, number] => [x * k, y * k])) : d);
});
const hasInk = computed(() => !!inkPad.value?.strokes.length);
const soundOf = (i: number) => word.value.p.split(" ")[i] ?? "";
/** The character still to come, or -1 once each has had its turn. */
const nextUp = computed(() => chars.value.findIndex((_, i) => i !== ci.value && !seen.value[i]));
/** What the main button leads to while there is more to come: the next character, by its sound. */
const nextSound = computed(() => nextUp.value < 0 ? "" : soundOf(nextUp.value));
const blanks = computed(() => chars.value.flatMap((_, i) => live.value[i]?.length ? [] : [i]));
/** Every character has had its turn and at least one is written. */
const ready = computed(() => nextUp.value < 0 && blanks.value.length < chars.value.length);
/** Said above Submit before a word goes in with a blank. By sound: the character itself would be a hint. */
const blankNote = computed(() => phase.value === "writing" && ready.value && blanks.value.length ? `${blanks.value.map(soundOf).join(", ")} left blank` : "");
// How marking plays out, in ms: the writing settles, each character is marked, then the word, the answer, the paper.
const markAt = (i: number) => 450 + i * 450;
const wordAt = computed(() => markAt(chars.value.length) + 50);
const answerAt = computed(() => wordAt.value + 550);
/** Where a character's box starts from: the one on the pad shrinks out of it, the others slide in from below. */
const from = (i: number) => i === ci.value ? { "--x": (chars.value.length / 2 - i - .5) * 100 + "%", "--y": "50%", "--k": chars.value.length } : { "--x": "0%", "--y": "60%", "--k": .4 };
const nextLabel = computed(() => daily.finished ? "See my result" : daily.canBonus ? "Next" : "Next word");
const verdict = computed(() => {
  const m = marked.value;
  if (!m) return "";
  return m.skipped ? `Skipped. It's ${word.value.w}.` : m.wrong.length ? `${daily.marks[at.value] === "partly" ? "Partly right" : "Not right"}. Look at ${m.wrong.map(k => chars.value[k]).join(", ")}.` : "All correct.";
});

function startWord(i: number) {
  at.value = i;
  drafts.value = chars.value.map(() => []);
  seen.value = [];
  phase.value = "writing";
  settled.value = false;
  clock.reset();
  nextTick(() => openChar(0));
}

/** Puts a character on the pad, with whatever is already written of it, at the size there is now. */
function openChar(i: number) {
  if (!padArea.value) return;
  ci.value = i;
  seen.value[i] = true;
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
function warm() { if (!freehandChecker().warm()) later(warm, 16); }

async function submit() {
  if (phase.value !== "writing") return;
  if (nextUp.value >= 0) { ignoreTapUntil = performance.now() + 400; return goTo(nextUp.value); }
  if (!ready.value) return;
  const ms = clock.pause();
  keepInk();
  phase.value = "marking";
  const i = at.value, w = chars.value;
  const ink = drafts.value.map(d => packInk(d, BOX));
  await new Promise(res => setTimeout(res, 50));   // the button changes before the checker takes over
  if (!timers.alive() || daily.saved.attempts.length !== i) return;
  const { marks, wrong, matches } = markWord(ink, w);
  track("daily_word_marked", { word: w.join(""), wrong: wrong.length, matches, marks });
  finishWord({ ink, wrong, marks, skipped: false, ms }, matches);
}
function skip() { if (phase.value === "writing") finishWord({ ink: [], wrong: [], skipped: true }, []); }

function finishWord(a: Attempt, matches: number[]) {
  clock.reset();   // what it had is in the attempt now, or dropped with a skip
  // The same sum the server does, so its mark here is the one that counts.
  daily.add({ ...a, score: scoreOf(matches, a) });
  phase.value = "done";
  if (a.skipped || reduceMotion) settle(); else later(settle, wordAt.value + 650);
}

/** Marking is over: Submit's place is taken by the way on. */
async function settle() {
  settled.value = true;
  ignoreTapUntil = performance.now() + 400;
  await nextTick();
  nextBtn.value?.focus({ preventScroll: true });
}

let ignoreTapUntil = 0;   // a second tap on Submit can land on Next, and one on Next on Submit, which can't be undone
function guardTap(e: MouseEvent) { if (e.detail && performance.now() < ignoreTapUntil) e.stopPropagation(); }
/** Whatever comes after the words written so far: the next word, the bonus, or the result. */
function next() {
  burst?.remove();
  ignoreTapUntil = performance.now() + 400;
  if (daily.finished) return finish();
  if (daily.canBonus) { phase.value = "bonus"; burst = confetti(); return; }
  startWord(daily.saved.attempts.length);
}
function passBonus() { burst?.remove(); daily.passBonus(); finish(); }

const ADDING_MS = 1800;                  // long enough to read Momo's line, however fast the server is
const adding = ref("");
/** Momo's lines take turns if the server is slow. */
function sayAdding() {
  if (phase.value !== "sending") return;
  adding.value = pick(LINES.adding);
  later(sayAdding, 2600);
}
async function finish() {
  phase.value = "sending";
  const shown = performance.now();
  sayAdding();
  const { attempts } = daily.saved;
  const written = attempts.map((a, i) => [...daily.words[i].w].filter((_, k) => a.ink[k]?.length).join("")).join("");
  if (!daily.saved.counted && written) { daily.markCounted(); await learner.countDaily(written); }
  if (!daily.saved.added) {
    daily.markAdded();
    // Skipped counts as wrong. Right but messy doesn't.
    const missed = attempts.flatMap((_, i) => daily.chars[i].length && daily.chars[i].every(Boolean) ? []
      : WORDS.find(w => w.w === daily.words[i].w && w.l !== "biz") ?? []);
    if (missed.length) { await learner.recordMissed(missed); track("daily_words_added", { word_count: missed.length }); }
  }
  const sent = await daily.send();
  if (!timers.alive()) return;
  if (sent !== "ok") { phase.value = sent; return; }
  if (written) roundFinished("daily");
  const r = daily.saved.result!;
  await learner.suggestLevel("p" + Math.min(6, levelOf(r)));   // the secret word's level is past the last there is
  track("daily_completed", { match: r.match, points: r.points, bonus_written: r.bonus !== null });
  later(() => glide(async () => { phase.value = "result"; await nextTick(); }), Math.max(0, ADDING_MS - (performance.now() - shown)));
}
const home = () => router.replace({ name: "home" });
/** From the result or what follows it, the card shrinks into its place on home. */
const leave = () => phase.value === "result" || phase.value === "more" ? glide(home) : home();
let goingOn = false;
/** There is only one test a day, so more means practice. The result's card turns into the blackboard's. */
function playMore() {
  if (goingOn) return;
  goingOn = true;
  track("daily_play_more", { right: rightCount(daily.saved.result!) });
  void glide(async () => { phase.value = "more"; await nextTick(); });
}
/** The round comes back to the practice side of home. */
function practise() {
  track("daily_practice_started", { level: learner.meta.levels[0] });
  showTab("practice");
  startSession();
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
  <section id="practice" :class="['test', { bonus: onBonus }]">
    <div class="topbar">
      <button class="close" id="quit" aria-label="Back home. Today's words are kept" @click="leave"><Icon name="close" /></button>
      <DailyHeading v-if="phase !== 'more'" :day="daily.saved.daily!.day"><DailyClock :ms="spent" :running="clock.running.value && !onBonus" /></DailyHeading>
    </div>
    <div v-show="phase === 'writing' || phase === 'marking' || phase === 'done'" class="sheet">
      <DailyPaper :at="at" :ci="ci" :drafts="live" :sixth="onBonus" :mark-after="marked?.skipped ? 0 : answerAt" />
      <div class="ask" @click.capture="guardTap">
        <button v-if="speechOk" class="speak" aria-label="Hear it" @click="word && speak(word.w)"><Icon name="speaker" /></button>
        <div class="ask-word"><p id="p-py">{{ word?.p }}</p><p id="p-en">{{ word?.e }}</p></div>
        <button v-if="phase !== 'done'" class="quiet" id="skip" :disabled="phase === 'marking'" @click="skip">Skip</button>
        <span v-else-if="marked?.skipped" class="note">Skipped</span>
        <WordMark v-else-if="marked" :key="at" :mark="daily.marks[at]" :after="wordAt" />
      </div>
      <div class="desk">
        <div ref="padArea" class="pad-area">
          <div class="stage" :class="{ marked: phase === 'done' }" :style="size ? { width: size + 4 + 'px', height: size + 4 + 'px' } : undefined">
            <template v-if="size && (phase === 'writing' || phase === 'marking')">
              <GridSvg :size="size" />
              <InkPad :key="mountId" ref="inkPad" :locked="phase === 'marking'" :size="size" :width="Math.max(6, Math.round(size / 35))" @start="clock.start" />
            </template>
            <template v-else-if="phase === 'done' && marked">
              <div v-if="!marked.skipped" class="yours"><div v-for="(d, i) in marked.ink" :key="i" :style="from(i)"><WrittenInk :ink="d" /><PenMark :mark="!d.length ? 'line' : marked.wrong.includes(i) ? 'ring' : 'tick'" :after="markAt(i)" /></div></div>
              <div :class="['correct', { boxed: marked.skipped }]" :style="{ animationDelay: (marked.skipped ? 0 : answerAt) + 'ms' }"><div v-for="(ch, i) in chars" :key="i" :class="{ wrong: marked.wrong.includes(i) }"><PrintedChar :char="ch" :write-after="marked.wrong.includes(i) ? answerAt + 150 : undefined" /></div></div>
            </template>
          </div>
        </div>
        <div v-if="chars.length > 1" :class="['picks', { off: phase === 'done' }]" role="group" aria-label="Characters in this word">
          <button v-for="(_, i) in chars" :key="i" :class="['slot', i === ci ? 'now' : live[i]?.length ? 'done' : hasInk && i === nextUp && 'up']" :disabled="phase !== 'writing'" :aria-label="`Character ${i + 1}, ${live[i]?.length ? 'written' : 'empty'}`" :aria-current="i === ci" @click="goTo(i)"><WrittenInk v-if="live[i]?.length" :ink="live[i]" /><template v-else>{{ i + 1 }}</template></button>
        </div>
      </div>
      <p class="unseen" role="status">{{ phase === "done" ? verdict : "" }}</p>
      <div class="actions" @click.capture="guardTap">
        <template v-if="!settled">
          <button class="quiet icon-btn" aria-label="Undo" title="Undo" :disabled="phase !== 'writing'" @click="inkPad?.undo()"><Icon name="undo" /></button>
          <button class="quiet icon-btn" aria-label="Clear" title="Clear" :disabled="phase !== 'writing'" @click="inkPad?.clear()"><Icon name="clear" /></button>
          <div class="submit"><p class="blank-note" role="status">{{ blankNote }}</p><button class="btn primary" id="submit" :class="{ waiting: phase === 'writing' && !nextSound && !ready, busy: phase !== 'writing' }" :disabled="phase !== 'writing'" :aria-disabled="!nextSound && !ready" @keydown.enter="e => e.repeat && e.preventDefault()" @click="submit"><template v-if="phase === 'writing' && nextSound">Next: {{ nextSound }}<Icon name="next" /></template><template v-else>{{ phase === "writing" ? "Submit" : "Marking…" }}</template></button></div>
        </template>
        <button v-else class="btn primary" id="next" ref="nextBtn" @click="next">{{ nextLabel }}</button>
      </div>
    </div>

    <div v-if="phase === 'bonus'" class="moment" id="bonus">
      <DailyPaper sixth />
      <div class="found" aria-hidden="true"><span class="han">密</span></div>
      <h1>You found the secret word</h1>
      <p class="aside"><Momo mood="wow" />{{ daily.chars.flat().every(Boolean) ? "All five right! Write this one and you go beyond Primary 6." : "You got some of every word. Write this one and your level goes up." }}</p>
      <div class="moment-actions"><button class="btn primary big" id="bonus-yes" @click="startWord(COUNT)">Write it</button><button class="quiet" id="bonus-no" @click="passBonus">Skip it</button></div>
    </div>
    <div v-else-if="phase === 'sending'" class="moment" id="adding" role="status"><Momo mood="happy" /><Transition name="line" mode="out-in"><h1 :key="adding">{{ adding }}</h1></Transition></div>
    <DailyReport v-else-if="phase === 'result'" :result="daily.saved.result!" @done="leave" @more="playMore" />
    <DailyMore v-else-if="phase === 'more'" :day="daily.saved.daily!.day" :level="learner.meta.levels[0]" @pick="learner.setLevel" @start="practise" @later="leave" />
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
