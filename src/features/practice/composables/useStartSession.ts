import { useRouter } from "vue-router";
import type { Word } from "../../../types";
import { WORDS } from "../../../data/words";
import { buildReview, buildSession } from "../../../lib/srs";
import { track } from "../../../lib/analytics";
import { useProgressStore } from "../../../stores/progress";
import { useSessionStore } from "../stores/session";

/**
 * Starts a practice round: a fresh 10 words from the chosen level, up to 10 due ones from any level ("review"), or the
 * given words. Given words don't count towards progress: those picked from the library are practice,
 * where the learner has just seen the character.
 */
export function useStartSession() {
  const router = useRouter();
  const learner = useProgressStore();
  const session = useSessionStore();
  return (from?: Word[] | "review") => {
    const words = Array.isArray(from) ? from : undefined;
    const skipped = new Set<string>();
    if (session.counts) {
      for (const result of session.results) {
        if (result?.skipped) skipped.add(result.word.id);
        else if (result) skipped.delete(result.word.id);
      }
    }
    const list = words ?? (from === "review"
      ? buildReview(WORDS, learner.progress, 10, Math.random, Date.now(), skipped)
      : buildSession(WORDS, learner.progress, learner.meta.levels, 10, Math.random, Date.now(), skipped));
    if (!list.length) return;
    const here = router.currentRoute.value;
    const fromSummary = here.name === "summary";
    const counts = !words;
    // Revising words from a review's summary is still part of that review.
    const review = from === "review" || (!!words && fromSummary && session.review);
    // Quiz rounds always use the home setting; practising again from the summary keeps the mode picked last time.
    const freehand = !counts && fromSummary ? session.freehand : learner.meta.freehand === true;
    track("practice_session_started", {
      session_type: words ? "single_word" : from === "review" ? "review" : "recommended",
      word_count: list.length,
      mode: freehand ? "freehand" : "strict",
      counts_progress: counts,
    });
    // A round started from the summary ("practise again") goes back where the previous one came from.
    session.start(list, fromSummary ? session.returnTo : here.name === "daily" ? "/" : here.fullPath, { freehand, counts, review, before: learner.growth() });
    router.push({ name: "practice" });
  };
}
