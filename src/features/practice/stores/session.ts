import { defineStore } from "pinia";
import { computed, ref } from "vue";
import type { CardState, Grade, Result, Word } from "../../../types";
import { gradeOf } from "../../../lib/srs";
import type { Growth } from "../../../lib/world";

/** One practice round: the word queue, results so far and the card being written. */
export const useSessionStore = defineStore("session", () => {
  const queue = ref<Word[]>([]);
  const idx = ref(0);
  const results = ref<(Result | undefined)[]>([]);
  const requeued = ref(new Set<string>());
  const total = ref(0);
  const cards = ref<(CardState | undefined)[]>([]);
  const cur = ref<CardState | null>(null);
  const returnTo = ref("/");   // the page the round was started from, to go back to afterwards
  const freehand = ref(false);  // this round's writing mode: the home setting, switchable mid-round in practice
  const counts = ref(true);    // false for practice picked from the library: nothing is recorded
  const review = ref(false);   // a round of due words, rather than the chosen level's

  const before = ref<Growth | null>(null);   // the ink world when the round began, so the summary can show what changed

  function start(words: Word[], from: string, opts: { freehand: boolean; counts: boolean; review?: boolean; before?: Growth }) {
    queue.value = [...words]; idx.value = 0; results.value = []; cards.value = [];
    requeued.value = new Set(); total.value = words.length; cur.value = null;
    returnTo.value = from; freehand.value = opts.freehand; counts.value = opts.counts; review.value = !!opts.review; before.value = opts.before ?? null;
  }
  const active = () => queue.value.length > 0;
  const completedCount = computed(() => results.value.filter(Boolean).length);

  const newCard = (word: Word): CardState =>
    ({ word, ci: 0, filled: [...word.w].map(() => false), mistakes: 0, hints: 0, revealed: false, done: false, notes: [], shaky: 0, restarts: 0 });

  /** Restores a visited card or starts a new one. */
  function beginCard(): boolean {
    const word = queue.value[idx.value];
    const i = idx.value;
    cards.value[i] ??= newCard(word);
    cur.value = cards.value[i];
    return false;
  }

  /** A blank card for the finished word, outside the round: beginCard goes back to the real one. */
  function beginExtraGo() { cur.value = newCard(queue.value[idx.value]); }

  /**
   * Grades the card and records the result. Never auto-requeues missed or skipped words:
   * the learner chooses which buckets to revise from the summary screen.
   */
  function finishCard(skipped = false): Grade {
    const c = cur.value!;
    c.done = true;
    if (skipped) { c.revealed = true; c.filled = c.filled.map(() => true); }
    const grade = gradeOf(c);
    results.value[idx.value] = { word: c.word, skipped, grade, notes: c.notes };
    return grade;
  }

  /** Moves on to the next queued word. False when the round is over. */
  function advance(): boolean {
    // Jumping ahead must not strand a draft or repeat a grade.
    const after = queue.value.findIndex((_, i) => i > idx.value && !results.value[i]);
    const next = after >= 0 ? after : queue.value.findIndex((_, i) => !results.value[i]);
    idx.value = next < 0 ? queue.value.length : next;
    return next >= 0;
  }

  return {
    queue, idx, cards, results, requeued, total, cur, returnTo, freehand, counts, review, before, completedCount,
    start, active, beginCard, beginExtraGo, finishCard, advance,
  };
});
