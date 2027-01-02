import { ref, type Ref } from "vue";
import { LINES, pick } from "../../../lib/momo";
import { track } from "../../../lib/analytics";
import { freehandHint, freehandHintPlan } from "../lib/freehandHint";
import { freehandChecker } from "../lib/checker";
import { loadFreehandModel } from "../../../lib/freehandModel";
import { googleUses, recognize } from "../lib/handwriting";
import { askWhenIdle, assessInk, judgeIdle, judgeInk, type Assessment } from "../lib/inkCheck";
import { useSessionStore } from "../stores/session";
import type { Say } from "./useMomoLine";
import type { Mood } from "../../../types";
import type { Timer, Timers } from "../../../composables/useTimers";
import type InkPad from "../components/InkPad.vue";

const IDLE_RIVAL_DELAY_MS = 2200; // pause long enough to check whether the learner stopped on a wrong character
const NUDGE_DELAY_MS = 3000;      // after the rival check, leaving it time to ask Google: naming the character beats a general nudge
const CHECK_DELAY_MS = 120;       // let the stroke paint before the check runs
const RIVAL_HOLD_MS = 1400;       // how long a named look-alike stays drawn over the ink

interface Options {
  inkPad: Ref<InstanceType<typeof InkPad> | undefined>;
  writerSize: Ref<number>;
  freehand: Ref<boolean>;      // false once the round switches to strict: a late check is dropped
  charPassed: Ref<boolean>;
  mountId: Ref<number>;       // bumped on every remount, so a look-alike's fade can tell it's stale
  timers: Timers;
  say: Say;
  face: (mood: Mood) => Mood;   // changes only Momo's face, not the line; returns the face before
  shake: () => void;
  pass: (clean: boolean) => void;
}

/**
 * Freehand mode's writing loop: free ink on an InkPad, re-checked as a whole after every pen-up
 * until it's close enough (rules in lib/inkCheck.ts). Reports a pass through `pass`, and handles
 * misses, named look-alikes, idle rival feedback, hints, undo and clear itself.
 */
export function useFreehandInk(o: Options) {
  const session = useSessionStore();
  const { later, cancel } = o.timers;

  const rivalChar = ref("");   // the look-alike the ink matched, drawn faintly over it for a moment
  let idleTimer: Timer | undefined;
  let idleRivalTimer: Timer | undefined;
  let faceBefore: Mood | undefined;   // while Momo looks puzzled at a pause
  let nudged = false;
  let hintStep = 0;

  function stopNudge() {
    cancel(idleTimer);
    idleTimer = undefined;
    cancel(idleRivalTimer);
    idleRivalTimer = undefined;
  }

  /** Momo looks puzzled until the ink changes. */
  function puzzle() { faceBefore ??= o.face("hmm"); }
  function unpuzzle() {
    if (faceBefore) o.face(faceBefore);
    faceBefore = undefined;
  }

  function suggestion() {
    const c = session.cur!;
    return freehandHint(o.inkPad.value?.strokes ?? [], freehandChecker().medians(c.word.w[c.ci]), o.writerSize.value);
  }

  /** Next stroke to highlight for Hint; repeated taps without new ink advance through missing strokes. */
  function nextHint() {
    const c = session.cur;
    if (!c) return -1;
    const meds = freehandChecker().medians(c.word.w[c.ci]);
    if (!meds.length) return -1;
    const { missing } = freehandHintPlan(o.inkPad.value?.strokes ?? [], meds, o.writerSize.value);
    const pool = missing.length ? missing : meds.map((_, i) => i);
    const idx = pool[hintStep % pool.length];
    hintStep++;
    return idx;
  }

  let checkTimer: Timer | undefined;
  let checkSeq = 0;            // bumped by every check and pen-down, so a late Google reply for older ink is dropped
  let fullMiss = false;        // the ink on the pad is a whole attempt that didn't pass: wiping it is starting over
  let stallLogged = false;     // one practice_freehand_stall event per character
  let lastCheck: { seq: number; a: Assessment; google: string[] | null; askedGoogle: boolean } | null = null;

  function cancelCheck() {
    stopNudge();
    unpuzzle();
    checkSeq++;
    lastCheck = null;
    cancel(checkTimer);
    checkTimer = undefined;
  }
  function onInkEnd() {
    cancelCheck();
    hintStep = 0;
    if (!o.inkPad.value?.strokes.length) return;
    idleRivalTimer = later(() => { idleRivalTimer = undefined; idleCheck(); }, IDLE_RIVAL_DELAY_MS);
    if (!nudged) idleTimer = later(() => {
      if (session.cur?.done || o.charPassed.value || !o.inkPad.value?.strokes.length) return;
      nudged = true;
      faceBefore = undefined;   // the face goes with this line now
      o.say("hmm", "Need a hand? Tap Hint for one stroke.", { tone: "nudge", mark: "Need a hand?" });
    }, NUDGE_DELAY_MS);
    checkTimer = later(() => { checkTimer = undefined; checkInk(); }, CHECK_DELAY_MS);
  }

  /** A fresh pad for a new character (or the same one at a new size, keeping `stallLogged`). */
  function reset({ keepStall = false } = {}) {
    cancelCheck();
    rivalChar.value = "";
    fullMiss = false;
    hintStep = 0;
    if (!keepStall) { stallLogged = false; nudged = false; }
  }

  /** Builds the checker's reference paths in small slices, so the first check is quick. */
  function warm() {
    void loadFreehandModel();
    const step = () => { if (!freehandChecker().warm()) later(step, 16); };
    later(step, 300);
  }

  function showRivalMiss(char: string, pad: InstanceType<typeof InkPad>) {
    const c = session.cur;
    if (!c) return;
    c.mistakes++;
    fullMiss = false;
    o.shake();
    o.say("hmm", `That's ${char}, not this one. Try again!`, { tone: "nudge", glyph: char });
    rivalChar.value = char;
    const id = o.mountId.value;
    pad.clear(true, RIVAL_HOLD_MS).then(() => { if (o.mountId.value === id) rivalChar.value = ""; });
  }

  /** Checks all the ink so far, asking Google first when the rules say to. */
  async function checkInk() {
    const c = session.cur;
    const pad = o.inkPad.value;
    if (!c || c.done || o.charPassed.value || !pad) return;
    const ink = pad.strokes;
    const ch = c.word.w[c.ci];
    if (!ink.length) return;
    if (suggestion().partial) { fullMiss = false; return; }
    const seq = ++checkSeq;
    const a = assessInk(freehandChecker(), ink, ch, googleUses);
    fullMiss = a.fullMiss;
    let google: string[] | null = null;
    if (a.sendAs) {
      google = await recognize(ink, o.writerSize.value);
      // Newer ink has its own check; a remounted pad, a mode switch or a finished character drops this one.
      if (!o.timers.alive() || seq !== checkSeq || c !== session.cur || c.done || o.charPassed.value || !o.freehand.value || o.inkPad.value !== pad) return;
    }
    const { outcome, rescued, agreed } = judgeInk(a, google, ch, googleUses);
    const { v } = a;
    const ok = outcome.kind === "pass";
    const googleProps = googleUses.lookalike || googleUses.rescue ? { google_sent_as: a.sendAs, google_asked: google !== null, google_top: google?.[0] ?? "", google_rescued: rescued, google_agreed: agreed } : {};
    if (outcome.kind !== "wait") {
      track("practice_freehand_check", {
        accepted: ok, clean: v.clean, rank: v.rank, score: v.score, best_score: v.bestScore, rival_score: v.rivalScore,
        ink_stroke_count: ink.length, character: ch, best_match: v.best, ...googleProps,
      });
    }
    // A full character's worth of ink that still doesn't pass: usually a look-alike edging it out.
    // Sends the ink (rounded, thinned) so the miss can be replayed against the checker.
    if (!ok && !stallLogged && a.fullCount) {
      stallLogged = true;
      track("practice_freehand_stall", {
        character: ch, rank: v.rank, score: v.score, best_match: v.best, best_score: v.bestScore,
        score_ratio: v.score / v.bestScore, incomplete: v.incomplete, ink_stroke_count: ink.length, ...googleProps,
        ink: ink.map(s => s.filter((_, i) => i % Math.ceil(s.length / 16) === 0 || i === s.length - 1)
          .map(([x, y]) => [Math.round(x), Math.round(y)])),
      });
    }
    if (outcome.kind === "wait") {
      lastCheck = { seq, a, google, askedGoogle: !!a.sendAs };
      return;
    }
    stopNudge();
    if (outcome.kind === "pass") {
      // Only a clean pass keeps full marks; one that only just made it, or needed Google, is a wobble.
      if (!outcome.clean) c.shaky++;
      fullMiss = false;
      return o.pass(outcome.clean);
    }
    if (outcome.kind === "rival") {
      showRivalMiss(outcome.char, pad);
      return;
    }
    c.mistakes++;
    fullMiss = false;   // the pad clears itself, and the miss already counts
    o.shake();
    if (c.mistakes >= 3) o.say("hmm", "Stuck? Tap Hint for one stroke.", { tone: "nudge", mark: "Stuck?" });
    else o.say("hmm", pick(LINES.freehandMiss));
    pad.clear(true);
  }

  /**
   * Runs when the learner stops writing for a moment. Checks whether the ink on the pad matches
   * a different character (including shorter look-alikes or offline full-length misses).
   */
  async function idleCheck() {
    const c = session.cur;
    const pad = o.inkPad.value;
    if (!c || c.done || o.charPassed.value || !pad || pad.fading) return;
    const ink = pad.strokes;
    const ch = c.word.w[c.ci];
    if (!ink.length) return;

    const seq = checkSeq;
    const checker = freehandChecker();
    const cached = lastCheck?.seq === seq ? lastCheck : null;
    const a = cached ? cached.a : assessInk(checker, ink, ch, googleUses);
    let google = cached ? cached.google : null;
    const askedGoogle = cached ? cached.askedGoogle : false;

    if (!askedGoogle && askWhenIdle(a, ch, googleUses, ink.length)) {
      google = await recognize(ink, o.writerSize.value);
      if (!o.timers.alive() || seq !== checkSeq || c !== session.cur || c.done || o.charPassed.value || !o.freehand.value || o.inkPad.value !== pad || pad.fading) return;
    }

    const rivalFinished = !!(a.v.best && a.v.best !== ch && checker.looksFinished(ink, a.v.best, a.v.bestScore));
    const idle = judgeIdle(a, google, ch, rivalFinished, ink.length, googleUses);
    if (idle.kind === "wait") return;

    if (idle.kind === "pass") {
      stopNudge();
      if (!idle.clean) c.shaky++;
      fullMiss = false;
      return o.pass(idle.clean);
    }

    if (idle.clear) {
      stopNudge();
      showRivalMiss(idle.char, pad);
      return;
    }

    // It may only be unfinished (次 on the way to 资, 大 for 太), so nothing is said or drawn: that read as a
    // verdict. Momo just looks puzzled, and the offer of a hint still comes if the pause goes on.
    puzzle();
  }

  /** Wiping out a whole attempt that didn't pass is starting the character over: no full marks. */
  function wipedAttempt() {
    if (fullMiss && session.cur) { session.cur.shaky++; session.cur.restarts++; }
    fullMiss = false;
  }

  function undo() {
    if (o.charPassed.value || !o.inkPad.value?.undo()) return;
    wipedAttempt();
    // What's left may now be close enough (an extra stray stroke was in the way).
    onInkEnd();
  }

  function clear() {
    if (o.charPassed.value) return;
    cancelCheck();
    hintStep = 0;
    wipedAttempt();
    o.inkPad.value?.clear();
  }

  return { suggestion, nextHint, stopNudge, rivalChar, onInkStart: cancelCheck, onInkEnd, reset, warm, undo, clear };
}
