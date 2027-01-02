<script lang="ts">
import { ref as vueRef } from "vue";
// Keep the splash up for a beat from app start, so a fast load doesn't just flash it.
const SPLASH_MIN_MS = 1400;
const splashHeld = vueRef(true);
setTimeout(() => { splashHeld.value = false; }, SPLASH_MIN_MS);
</script>

<script setup lang="ts">
import { track } from "../../lib/analytics";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { LEVELS, STAGES } from "../../data/levels";
import { WORDS, wordsIn } from "../../data/words";
import { TOP, COUNT, dailyKey, endOfDaily, levelName, timeLeft } from "../../lib/daily";
import { PARTS, nextPart, sharesFor } from "../../lib/world";
import { LINES, pick } from "../../lib/momo";
import { DAY, streakLive, writtenThisWeek } from "../../lib/srs";
import { homeTab, openOnNew, showTab } from "../homeTab";
import { useProgressStore } from "../../stores/progress";
import { useDailyStore } from "../../features/daily/stores/daily";
import { useAccountStore } from "../../features/account/stores/account";
import { cloudError } from "../../features/account/lib/cloud";
import { ask, tell } from "../../lib/dialog";
import { askDeclined, askDue, askShown, install, promptInstall } from "../../lib/install";
import { useStartSession } from "../../features/practice/composables/useStartSession";
import { useTimers } from "../../composables/useTimers";
import Momo from "../../components/Momo.vue";
import Landscape from "../../components/Landscape.vue";
import BottomSheet from "../../components/BottomSheet.vue";
import LevelPicker from "../../components/LevelPicker.vue";
import GoogleMark from "../../components/GoogleMark.vue";
import Icon from "../../components/Icon.vue";
import InstallButton from "../../components/InstallButton.vue";
import InstallSteps from "../../components/InstallSteps.vue";
import DailyBoard from "../../features/daily/components/DailyBoard.vue";
import DailyResult from "../../features/daily/components/DailyResult.vue";
import DailyWeek from "../../features/daily/components/DailyWeek.vue";
import StylePicker from "../../features/practice/components/StylePicker.vue";

const learner = useProgressStore();
const account = useAccountStore();
const router = useRouter();
const startSession = useStartSession();

// Home has two sides: the daily, then practice. It opens on the daily until that's played, then on
// the side last used.
const daily = useDailyStore();
const hasDaily = computed(() => daily.status !== "off");
// If today's words can't be had, this visit starts on practice instead, unless a side was already picked.
const picked = ref(false), stranded = ref(false);
watch(() => daily.status, s => { if (s === "offline" && !picked.value) stranded.value = true; }, { immediate: true });
const tab = computed(() => hasDaily.value && !stranded.value ? homeTab.value : "practice");
function openTab(t: "daily" | "practice") {
  picked.value = true;
  stranded.value = false;
  showTab(t);
  said.value = "";
  window.scrollTo(0, 0);
}
const now = ref(Date.now());
const endsIn = computed(() => timeLeft(daily.saved.daily!.day, now.value));
const tick = () => { if (document.hidden) return; now.value = Date.now(); daily.load(); };
/** Opens on today's 听写 if it hasn't been played. Words not fetched yet can't have been. */
function checkNew() {
  const today = dailyKey();
  if (!openOnNew(today, daily.done && daily.saved.daily?.day === today)) return;
  picked.value = stranded.value = false;
}
checkNew();
async function back() {
  if (document.hidden) return;
  now.value = Date.now();
  checkNew();
  await daily.catchUp();
  checkNew();
}
const clock = setInterval(tick, 30000);
onMounted(() => { back(); document.addEventListener("visibilitychange", back); });
onBeforeUnmount(() => { clearInterval(clock); document.removeEventListener("visibilitychange", back); });
/** The two lowest of today's five, to offer for review. */
const tricky = computed(() => {
  const r = daily.saved.result;
  if (!r || daily.saved.added) return [];
  return r.words.map((score, i) => ({ score, w: daily.words[i].w })).filter(x => x.score < 90).sort((a, b) => a.score - b.score).slice(0, 2)
    .flatMap(x => WORDS.find(w => w.w === x.w && w.l !== "biz") ?? []);
});
async function addTricky() {
  const words = tricky.value;
  daily.markAdded();
  await learner.reviewSoon(words);
  track("daily_words_added", { word_count: words.length });
  react(["Added. They're with your reviews now."]);
}
/** The daily is done and there's been no practice today. */
const practiceNext = computed(() => daily.status === "ready" && daily.done && !learner.practisedSince(endOfDaily(daily.saved.daily!.day) - DAY));

/** Momo's opening line for the daily: the dare the first time, then a nudge to beat the last level. */
const classLines = computed(() => {
  if (daily.saved.attempts.length) return LINES.dailyPaused;
  const last = daily.saved.past.filter(p => p.level).at(-1);
  if (!last) return LINES.daily;
  const when = last.day === dailyKey(now.value - 86400000) ? "Yesterday" : "Last time";
  return [`${when}, ${levelName(last.level!).replace(" ", "\u00a0")}. ${last.level === TOP ? "Again, can?" : "Go higher today?"}`];
});
// Momo greets each visit, and answers a tap. `said` is a passing remark over the greeting.
const said = ref("");
const greeting = computed(() => pick(tab.value === "daily" ? (daily.done ? LINES.dailyDone : classLines.value) : learner.isEmpty() ? LINES.hello : due.value.length ? LINES.due : LINES.home));
const speech = computed(() => said.value || greeting.value);
// Back home after a finished round or daily, Momo may offer to go on the home screen.
const offer = ref(askDue());
const offering = computed(() => offer.value && install.mode !== null && !said.value);
function declineOffer() {
  offer.value = false;
  askDeclined();
  react(LINES.notNow);
}
function acceptOffer() {
  offer.value = false;
  if (install.mode === "prompt") return promptInstall();
  openSteps("offer");
}
function openSteps(from: "offer" | "menu") {
  track("install_steps_opened", { from });
  sheet.value = "install";
}
// Momo's loading lines take turns while the splash is up.
const loadingLine = ref(pick(LINES.loading));
const loadingTurn = setInterval(() => { if (ready.value) clearInterval(loadingTurn); else loadingLine.value = pick(LINES.loading); }, 2200);
onBeforeUnmount(() => clearInterval(loadingTurn));
const ready = computed(() => learner.status === "ready" && !splashHeld.value);
// Counted when it's really there: Android only says it can install a moment after loading. A poke hides it for a while,
// and its return isn't a second offer.
let offered = false;
watch(() => ready.value && offering.value, up => { if (up && !offered) { offered = true; askShown(); } }, { immediate: true });
const failed = computed(() => learner.status === "error");
const pct = computed(() => learner.loaded === null ? null : Math.round(learner.loaded * 100));
const unpacking = computed(() => pct.value === null || pct.value >= 100);

const stage = computed(() => STAGES.find(S => S.levels.some(L => learner.meta.levels.includes(L.id))) ?? STAGES[0]);
function pickLevel(id: string) {
  if (!learner.meta.levels.includes(id)) learner.setLevel(id);
}
const MODE_NOTES = { strict: "Every stroke, in the right order.", freehand: "Any order, joined-up strokes and all." };
const strict = computed(() => learner.meta.freehand === false);
const levels = computed(() => LEVELS.filter(L => learner.meta.levels.includes(L.id)));
const LEVEL_KIND: Record<string, string> = { pri: "Primary", sec: "Secondary" };
const levelTitle = computed(() => levels.value.map(L => LEVEL_KIND[stage.value.id] ? `${LEVEL_KIND[stage.value.id]} ${L.name.replace(/\D/g, "")}` : L.name).join(" + "));
const levelNote = computed(() => `${levels.value.map(L => L.sub).join(" + ")} · ${learner.meta.levels.flatMap(wordsIn).length} words`);
const growth = computed(() => learner.growth());
const shares = computed(() => sharesFor(growth.value));
const coming = computed(() => nextPart(growth.value));
const streak = computed(() => streakLive(learner.meta) ? learner.meta.streak : 0);
// Looked at again as the clock ticks: words come due while the app stays open.
const due = computed(() => now.value ? learner.due() : []);
/** The next words to review, as many as fit beside the button. */
const dueShown = computed(() => due.value.slice(0, (due.value[0]?.w + (due.value[1]?.w ?? "")).length > 5 ? 1 : 2));

// Everything that isn't "write" lives in a sheet: the two choices behind a round, and progress.
const sheet = ref<"level" | "mode" | "you" | "install" | null>(null);

// After a reset, sign-in or sign-out, show Momo, who says what just happened.
const timers = useTimers();
const fresh = ref(0); // bumped per reaction, so a second reset replays the animation
const celebrating = ref(false);
let freshTimer: ReturnType<typeof timers.later> | undefined;
function freshStart(lines: string[]) {
  sheet.value = null;
  react(lines);
}
function react(lines: string[]) {
  said.value = pick(lines);
  timers.cancel(freshTimer);
  fresh.value++;
  celebrating.value = true;
  freshTimer = timers.later(() => { celebrating.value = false; said.value = ""; }, 5000);
}

async function reset() {
  if (account.signedIn) {
    if (!(await ask({
      title: "Reset all your progress?",
      message: "This clears your progress, streak, level and writing mode settings in your Google account and on all your devices. It can't be undone.",
      confirm: "Reset everywhere", danger: true,
    }))) return;
    try { await account.resetAll(); }
    catch (e) { await tell("Couldn't reset your account", cloudError(e) || "Please try again."); return; }
  } else {
    if (!(await ask({
      title: "Reset your progress?",
      message: "This clears your progress, streak, level and writing mode settings on this device. It can't be undone.",
      confirm: "Reset", danger: true,
    }))) return;
    await learner.wipe();
  }
  track("progress_reset", { reset_scope: account.signedIn ? "account" : "device" });
  freshStart(LINES.reset);
}

onMounted(() => { if (!account.signedIn) account.prepare(); });

// A short status line, plus a quieter detail line (the account's email, or a hint).
const storageNote = computed(() => {
  if (account.signedIn) {
    const who = account.user!.email || account.user!.name || "your Google account";
    const title = {
      idle: "Signed in", busy: "Saving…", synced: "Progress saved",
      offline: "Offline, will try again later", error: "Couldn't save, will try again",
    }[account.state];
    return { title, detail: who, warn: account.state === "error" };
  }
  if (account.state === "busy") return { title: "Signing in…", detail: "" };
  if (account.lapsed) return { title: "You've been signed out", detail: "Sign in again to keep your progress." };
  if (account.unsupported) return learner.persistent
    ? { title: "Sign-in doesn't work in this browser", detail: "Your progress is still saved here." }
    : { title: "Sign-in doesn't work in this browser", detail: "Try opening 写写 in another browser to keep your progress.", warn: true };
  if (!learner.persistent) {
    if (!account.enabled) return { title: "This browser won't save your progress", detail: "Progress lasts until you close this page.", warn: true };
    const n = learner.progress.size;
    if (!n) return { title: "Sign in to keep your progress", detail: "This browser forgets it when you close the page." };
    return { title: `Don't lose your ${n === 1 ? "1 word" : `${n} words`}`, detail: `This browser forgets ${n === 1 ? "it" : "them"} when closed. Sign in to keep ${n === 1 ? "it" : "them"}.`, warn: true };
  }
  return { title: account.enabled ? "Progress saved here" : "Saved on this browser", detail: account.enabled ? "Sign in to back it up." : "" };
});

// Where sign-in can't work and nothing is saved, the way out is this page in another browser.
const copied = ref(false);
async function copyLink() {
  const url = location.origin + location.pathname;
  try { await navigator.clipboard.writeText(url); }
  catch { return tell("Copy this link", url); }
  copied.value = true;
  timers.later(() => { copied.value = false; }, 2000);
}
// Stamped into <meta name="build-commit"> by vite.config.ts.
const buildCommit = document.querySelector<HTMLMetaElement>('meta[name="build-commit"]')?.content;

const canSignIn = computed(() => account.enabled && !account.signedIn && !account.unsupported);
const syncHealthy = computed(() => account.signedIn && account.state !== "offline" && account.state !== "error");

// signIn() returns once Google says yes; linking (and any conflict prompt) finishes later,
// so Momo reacts when the account settles, and only if this device ended up signed in.
let signingIn = false;
watch(() => account.state, s => {
  if (!signingIn || s === "busy") return;
  signingIn = false;
  if (!account.signedIn) return;
  if (sheet.value === "install") react(LINES.signedIn);   // the steps come next, so they stay open
  else freshStart(LINES.signedIn);
});
async function signIn() {
  signingIn = true;
  try { await account.signIn(); }
  catch (e) {
    signingIn = false;
    // The button goes away after this, so say why.
    if (account.unsupported) return tell("Sign-in doesn't work in this browser", "Open 写写 in Safari or Chrome to sign in." + (learner.persistent ? " Your progress is still saved here." : ""));
    const msg = cloudError(e);
    if (msg) await tell("Couldn't sign in", msg);
  }
}

async function signOut() {
  if (!(await ask({
    title: "Sign out?",
    message: "Your progress stays in your Google account, and this device starts fresh.",
    confirm: "Sign out",
  }))) return;
  if (!(await account.signOut())) {
    if (!(await ask({
      title: "Some progress hasn't been saved",
      message: "Progress from this device hasn't reached your account yet (you may be offline). If you sign out now, it's lost.",
      confirm: "Sign out and lose it", cancel: "Stay signed in", danger: true,
    }))) return;
    await account.signOut(true);
  }
  freshStart(LINES.signedOut);
}
</script>

<template>
  <Transition name="splash" mode="out-in">
  <section v-if="!ready" id="splash" class="scene" :aria-busy="!failed">
    <Landscape :growth="null" />
    <header><h1 class="mark"><img src="/icon.svg" alt="" width="36" height="36">Xiě Xiě</h1></header>
    <div class="boat"><p v-if="!failed" class="speech">{{ loadingLine }}</p><Momo :mood="failed ? 'hmm' : 'happy'" /><i></i></div>
    <div class="deck">
      <p v-if="failed" role="alert">This browser can't unpack the stroke data. Try an up-to-date Chrome, Safari or Firefox.</p>
      <template v-else>
        <div class="loadbar" :class="{ busy: unpacking }" role="progressbar" aria-label="Loading"
          aria-valuemin="0" aria-valuemax="100" :aria-valuenow="unpacking ? undefined : pct!">
          <span :style="{ width: unpacking ? '100%' : pct + '%' }"></span>
        </div>
        <p>Remember how to write, one stroke at a time.</p>
      </template>
    </div>
  </section>

  <section v-else id="home" :class="['scene', { tabbed: hasDaily, 'daily-side': tab === 'daily' }]">
    <Landscape :growth="growth" />
    <header>
      <h1 class="mark"><img src="/icon.svg" alt="" width="36" height="36">Xiě Xiě</h1>
      <div class="me">
        <button class="pill" id="you" :aria-label="`${streak}-day streak. Your progress and account`" @click="sheet = 'you'">
          <Icon name="flame" />{{ streak }}<Icon v-if="account.signedIn" name="cloud" class="cloud" />
        </button>
        <button v-if="canSignIn" class="pill" id="sign-in-top" :disabled="account.state === 'busy'" @click="signIn"><GoogleMark />Sign in</button>
      </div>
    </header>
    <nav v-if="hasDaily" class="tabs" aria-label="Daily or practice">
      <button id="tab-daily" :aria-pressed="tab === 'daily'" @click="openTab('daily')">Daily<template v-if="daily.status === 'ready' && !daily.done"><i class="dot"></i><span class="unseen">, not played yet</span></template></button>
      <button id="tab-practice" :aria-pressed="tab === 'practice'" @click="openTab('practice')">Practice<template v-if="practiceNext"><i class="dot"></i><span class="unseen">, not done today</span></template></button>
    </nav>
    <div class="boat">
      <div role="status" class="announcement"><Transition name="line" mode="out-in"><p v-if="!offering" :key="speech" class="speech" id="home-bubble">{{ speech }}</p></Transition></div>
      <div v-if="offering" class="speech offer" id="install-offer" role="group" aria-labelledby="offer-text">
        <p id="offer-text">{{ install.after === "daily" ? "Keep me on your phone for tomorrow?" : "Want to keep me on your phone?" }}</p>
        <button class="btn" @click="declineOffer">Not now</button>
        <button class="btn primary" @click="acceptOffer">{{ install.mode === "prompt" ? "Install" : "Show me how" }}</button>
      </div>
      <button class="poke" aria-label="Say hi to Momo" @click="react(LINES.poke)">
        <Momo :class="{ cheer: celebrating }" :key="'momo' + fresh" id="momo-big" :mood="celebrating ? 'wow' : 'happy'" />
      </button><i></i>
    </div>
    <div :class="['deck', { 'daily-deck': tab === 'daily' }]">
      <button v-if="storageNote.warn || account.lapsed" class="quiet notice" id="notice" @click="sheet = 'you'">{{ storageNote.title }}</button>
      <template v-if="tab === 'daily'">
        <section v-if="daily.status !== 'ready'" class="card" id="daily-offline">
          <div role="status">
            <p v-if="daily.status === 'loading'" class="note">Getting today's 听写…</p>
            <template v-else><h2>{{ daily.unplugged ? "You're offline" : "Couldn't get today's 听写" }}</h2><p class="note">{{ daily.unplugged ? "Practice still works without a connection." : "Practice still works in the meantime." }}</p></template>
          </div>
          <button v-if="daily.status === 'offline'" class="btn primary big" @click="daily.reload()">Try again</button>
        </section>
        <DailyResult v-else-if="daily.done" :ends-in="endsIn" />
        <section v-else class="card" id="daily-card" aria-labelledby="daily-title">
          <DailyBoard />
          <button class="btn primary big" id="daily-start" @click="router.push({ name: 'daily' })">{{ daily.finished ? "See my result" : daily.saved.attempts.length ? `Carry on, ${Math.min(COUNT, daily.saved.attempts.length)} of ${COUNT} done` : "Start today's test" }}</button>
          <p class="ends">New words in {{ endsIn }}</p>
        </section>
        <DailyWeek v-if="daily.status === 'ready' && daily.saved.past.length" />
      </template>

      <template v-else>
        <div v-if="tricky.length" class="tricky"><span><small>Trickiest today</small><span class="han"><b v-for="w in tricky" :key="w.id">{{ w.w }}</b></span></span><button class="btn small" id="add-tricky" @click="addTricky">Add to review</button></div>
        <div v-if="due.length" class="tricky" id="due"><span><small>{{ due.length }} to review</small><span class="han"><b v-for="w in dueShown" :key="w.id">{{ w.w }}</b></span></span><button class="btn small" id="review" :aria-label="`Review ${due.length} due word${due.length === 1 ? '' : 's'}`" @click="startSession('review')">Review</button></div>
        <div class="setup">
          <button id="open-level" aria-haspopup="dialog" @click="sheet = 'level'">
            <small>Level</small><strong>{{ levelTitle }}</strong><span class="more">{{ growth.written }} of {{ growth.total }} written</span><Icon name="down" />
          </button>
          <button id="open-mode" aria-haspopup="dialog" @click="sheet = 'mode'">
            <small>How to write</small><strong>{{ strict ? "Stroke by stroke" : "Freehand" }}</strong><span class="more">{{ strict ? "In textbook order" : "Any order, joined up" }}</span><Icon name="down" />
          </button>
        </div>
        <button class="btn primary big" id="start" @click="startSession()">Write 10 words</button>
        <button class="quiet" id="open-library" @click="router.push({ name: 'library' })"><Icon name="words" />Browse all words</button>
      </template>
    </div>

    <Transition name="sheet">
      <BottomSheet v-if="sheet === 'level'" title="Level" @close="sheet = null">
        <LevelPicker :level="learner.meta.levels[0]" @pick="pickLevel" />
        <p class="note">{{ levelNote }}</p>
      </BottomSheet>

      <BottomSheet v-else-if="sheet === 'mode'" title="How to write" @close="sheet = null">
        <StylePicker id="modes" :chosen="strict ? 'strict' : 'freehand'" @pick="learner.setStrict($event === 'strict')" />
        <p class="note" id="mode-note">{{ strict ? MODE_NOTES.strict : MODE_NOTES.freehand }}</p>
      </BottomSheet>

      <BottomSheet v-else-if="sheet === 'you'" title="Your progress" @close="sheet = null">
        <dl class="stats" id="stats">
          <div><dt>Day streak</dt><dd>{{ streak }}</dd></div>
          <div><dt>This week</dt><dd>{{ writtenThisWeek(learner.meta) }}</dd></div>
          <div><dt>Mastered</dt><dd>{{ learner.mastered() }}</dd></div>
          <div><dt>To review</dt><dd>{{ due.length }}</dd></div>
        </dl>
        <section class="next-up" aria-labelledby="level-name">
          <header><h3 id="level-name">{{ levelTitle }}</h3><span id="level-mastered">{{ growth.mastered }} of {{ growth.total }} mastered</span></header>
          <ol class="parts" aria-hidden="true"><li v-for="(p, i) in PARTS" :key="p.id" :class="p.id"><i :style="{ width: shares[i] * 100 + '%' }"></i></li></ol>
          <p v-if="coming"><strong>{{ coming.words }} new word{{ coming.words === 1 ? "" : "s" }}</strong> to colour {{ coming.name }}</p>
          <p v-else>The whole view is in colour!</p>
        </section>
        <div class="rows">
          <div class="list-row sync-card" :class="{ synced: syncHealthy, warn: storageNote.warn }">
            <Icon :name="account.signedIn ? 'cloud' : 'device'" class="sync-icon" />
            <p class="sync-text">
              <strong id="storage-note">{{ storageNote.title }}</strong>
              <small v-if="storageNote.detail" :class="{ 'sync-who': account.signedIn }" :title="storageNote.detail">{{ storageNote.detail }}</small>
            </p>
            <template v-if="account.enabled">
              <button v-if="account.signedIn" class="linkish" id="sign-out" @click="signOut">Sign out</button>
              <template v-else-if="account.unsupported">
                <button v-if="!learner.persistent" class="btn small" id="copy-link" @click="copyLink">{{ copied ? "Copied" : "Copy link" }}</button>
              </template>
              <button v-else class="btn google small" id="sign-in" aria-label="Sign in with Google" :disabled="account.state === 'busy'" @click="signIn"><GoogleMark />Sign in</button>
            </template>
          </div>
          <InstallButton @steps="openSteps('menu')" />
          <button class="list-row" id="reset" @click="reset"><Icon name="reset" />Reset progress</button>
        </div>
        <footer class="credit">
          <span>© {{ new Date().getFullYear() }} · Created by <a href="https://itsjin.com" target="_blank" rel="noopener">Jin</a></span>
          <a v-if="buildCommit" href="https://github.com/jinnotgin/xiexie" target="_blank" rel="noopener" title="Build commit · source on GitHub">{{ buildCommit }}</a>
        </footer>
      </BottomSheet>

      <InstallSteps v-else-if="sheet === 'install'" :can-sign-in="canSignIn" :busy="account.state === 'busy'" @sign-in="signIn" @close="sheet = null" />
    </Transition>
  </section>
  </Transition>
</template>
