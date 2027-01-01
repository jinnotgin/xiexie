/* =========================================================
   Analytics: product events, logs and error tracking, sent to
   PostHog. Off unless VITE_POSTHOG_PROJECT_TOKEN is set (fresh
   clones, tests), in which case every call here is a no-op.
   Nothing outside this file imports posthog-js.
   ========================================================= */
import posthog from "posthog-js";
import type { Grade } from "../types";

const token = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN;
const enabled = !!token;

type Mode = "relaxed" | "strict";

/** Relaxed mode's view of one check, shared by the check and stall events. */
interface CheckProps {
  character: string; rank: number; score: number; best_match: string; best_score: number;
  ink_stroke_count: number;
  // Only with Google handwriting on.
  google_sent_as?: string; google_asked?: boolean; google_top?: string; google_rescued?: boolean; google_agreed?: string;
}

/** One try at a stroke in strict mode, with its ink in the character's own units. */
export interface StrokeAttempt {
  try: number;            // from 1; the quiz gets more lenient over the first tries
  outline: boolean;       // the character was showing behind it, which the quiz judges differently
  backwards: boolean;
  missing_hook: string;   // which way the hook goes when that is all it lacked, or ""
  point_count: number;    // as drawn; more than points.length if it was thinned
  points: number[][];
}

/** A stroke strict mode keeps refusing, shared by the stall events. */
interface StrictStallProps {
  character: string; stroke: number; stroke_count: number; miss_count: number;
  leniency: number; pad_size: number; build: string; hint_count: number; was_revealed: boolean; counts_progress: boolean;
  attempts: StrokeAttempt[];
}

/** Every event the app sends, with its properties. */
export interface Events {
  practice_session_started: { session_type: "single_word" | "recommended"; word_count: number; mode: Mode; counts_progress: boolean };
  practice_session_completed: { initial_word_count: number; completed_card_count: number; requeued_word_count: number };
  practice_session_abandoned: { initial_word_count: number; completed_card_count: number };
  practice_word_completed: {
    grade: Grade; character_count: number; mistake_count: number; hint_count: number; shaky_count: number;
    was_revealed: boolean; was_skipped: boolean; mode: Mode; counts_progress: boolean;
  };
  practice_relaxed_check: CheckProps & { accepted: boolean; clean: boolean; rival_score: number };
  practice_relaxed_stall: CheckProps & { score_ratio: number; incomplete: boolean; ink: number[][][] };
  /** The third miss on one stroke, with all three tries. */
  practice_strict_stall: StrictStallProps;
  /** How that stroke ended, with the tries since (the latest ones). Missing if the app was closed first. */
  practice_strict_stall_ended: StrictStallProps & { outcome: "matched" | "misplaced" | "hook_forgiven" | "dropped"; accepted: StrokeAttempt | null };
  practice_mode_switched: { mode: Mode };
  /** The first-round warm-up: the writing style picked from the two demos, and how long it took. */
  onboarding_warmup: { chosen: Mode; seconds: number };
  daily_started: Record<string, never>;
  daily_completed: { match: number; points: number; bonus_written: boolean; differs: number };
  daily_word_marked: { word: string; wrong: number; matches: number[] };
  /** The round reached the server, and how many tries that took. */
  daily_sent: { tries: number; ms: number };
  /** One try at reaching the daily's server that didn't work, apart from those in the background. The last one is also reported as an error. */
  daily_request_failed: {
    request: "load" | "mark" | "send"; try: number; will_retry: boolean; ms: number;
    // "blocked": no answer the app may read. On xiexie.web.app that includes Cloudflare stopping the server.
    reason: "offline" | "timeout" | "blocked" | "refused";
    status: number;   // 0 without an answer
    code: string;     // the server's own word for it, or Cloudflare's number: 1102 is too much CPU
  };
  daily_shared: { how: "sheet" | "copied" };
  daily_words_added: { word_count: number };
  practice_hint_requested: { hint_count: number };
  practice_word_revealed: Record<string, never>;
  practice_word_skipped: Record<string, never>;
  library_word_opened: { level: string; word_status: string; opened_from_search: boolean };
  progress_reset: { reset_scope: "account" | "device" };
  /** Momo offered the home screen, and the kind of round that led to it. */
  install_offer_shown: { platform: "ios" | "prompt"; after: "daily" | "practice" };
  /** The iPhone steps were opened, from Momo's offer or the progress sheet. */
  install_steps_opened: { from: "offer" | "menu" };
  /** "Not now" to Momo's offer to go on the home screen. */
  install_banner_dismissed: { platform: "ios" | "prompt" };
  install_prompt_answered: { outcome: "accepted" | "dismissed" };
  account_signed_out: Record<string, never>;
}

/** Events that also go to the log, with the message they are logged under. */
const LOGGED: Partial<Record<keyof Events, string>> = {
  practice_session_started: "practice session started",
  practice_session_completed: "practice session completed",
  practice_session_abandoned: "practice session abandoned",
  daily_sent: "daily round sent",
  daily_request_failed: "daily request failed",
};
const WARNINGS = new Set<keyof Events>(["daily_request_failed"]);

export function initAnalytics() {
  if (!enabled) {
    if (import.meta.env.DEV) console.warn("VITE_POSTHOG_PROJECT_TOKEN is not set; PostHog is off.");
    return;
  }
  posthog.init(token, {
    api_host: import.meta.env.VITE_POSTHOG_HOST || "https://xiexie-peer.jinnotgin.com", // managed reverse proxy
    ui_host: "https://us.posthog.com", // so links in the toolbar etc. point back to PostHog, not the proxy
    defaults: "2026-05-30",
    person_profiles: "always",
    logs: {
      serviceName: "xiexie-web",
      environment: import.meta.env.MODE,
    },
  });
}

/** Sends an event, and logs it too if it is one of the LOGGED ones. */
export function track<E extends keyof Events>(event: E, ...[props]: Events[E] extends Record<string, never> ? [] : [Events[E]]) {
  if (!enabled) return;
  posthog.capture(event, props);
  const message = LOGGED[event];
  if (message) posthog.logger[WARNINGS.has(event) ? "warn" : "info"](message, { event, ...(props as Record<string, boolean | number | string>) });
}

export function trackError(error: unknown) {
  if (enabled) posthog.captureException(error);
}

let identifiedUserId: string | null = null;
/** Ties events to the signed-in account, or starts a fresh anonymous person after sign-out. */
export function identify(user: { uid: string; email: string | null; name: string | null } | null) {
  if (!enabled) return;
  if (!user) {
    if (identifiedUserId) posthog.reset();
    identifiedUserId = null;
    return;
  }
  if (identifiedUserId && identifiedUserId !== user.uid) posthog.reset();
  posthog.identify(user.uid, {
    ...(user.email ? { email: user.email } : {}),
    ...(user.name ? { name: user.name } : {}),
  });
  identifiedUserId = user.uid;
}
