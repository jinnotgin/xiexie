/* =========================================================
   HanziWriter, typed. The vendored build is plain JS, so this
   is the only file that touches it untyped, and the only one
   that reaches into its quiz internals.
   ========================================================= */
import HanziWriter from "../vendor/hanzi-writer.js";
import { loader } from "./chardata";

type Done = { onComplete?: () => void };

/** What the strict-mode quiz reports for a stroke. */
export interface QuizMistake {
  mistakesOnStroke: number;
  /** Which way the stroke's hook goes, when leaving it out is all that was wrong. */
  missingHook?: HookDirection;
}
/** Everything the quiz says about a stroke, right or wrong. */
export interface QuizStroke extends QuizMistake {
  /** From 0. */
  strokeNum: number;
  /** Counts this one until it is right. */
  strokesRemaining: number;
  isBackwards: boolean;
  isMisplaced: boolean;
  /** The ink, in the character's own units, whatever size it was drawn at. */
  drawnPath: { points: { x: number; y: number }[] };
}
export type HookDirection = "left" | "up" | "right";
export interface QuizComplete { backwards?: number[] }

export interface QuizOptions {
  showHintAfterMisses?: number;
  highlightOnComplete?: boolean;
  leniency?: number;
  onMistake?: (d: QuizStroke) => void;
  /** `missingHook` is set when the stroke was let through without its hook after a few tries. */
  onCorrectStroke?: (d: QuizStroke) => void;
  onComplete?: (d: QuizComplete) => void;
}

/** The part of a HanziWriter the app uses. */
export interface Writer {
  quiz(opts: QuizOptions): void;
  cancelQuiz(): void;
  showCharacter(opts?: { duration?: number }): void;
  hideCharacter(opts?: { duration?: number }): void;
  animateCharacter(opts?: Done): void;
  updateColor(name: string, value: string, options: { duration: number }): void;
  highlightStroke(n: number): void;
  showOutline(): void;
  hideOutline(): void;
  pauseAnimation(): void;
}

export type WriterOptions = Record<string, unknown>;

/** A writer for `char` drawn into `el`, with stroke data from the loaded chardata. */
export function createWriter(el: Element, char: string, options: WriterOptions): Writer {
  return HanziWriter.create(el, char, { ...options, charDataLoader: loader });
}

/**
 * Runs a writer call that may throw once the writer is torn down or between characters
 * (cancelling a quiz that already ended, hiding an outline that's gone). Those throws are
 * expected and harmless, so they are ignored; nothing else should be wrapped in this.
 */
export function safely(fn: () => void) {
  try { fn(); } catch { /* the writer is gone or idle: nothing to undo */ }
}

/** Animates the whole character, resolving when it's done. */
export const animate = (w: Writer) => new Promise<void>(res => w.animateCharacter({ onComplete: res }));

interface QuizInternals { _isActive: boolean; _currentStrokeIndex: number; _character: { strokes: unknown[] } }

/**
 * Where a quiz is up to: whether it is still taking strokes, which stroke is next and how many
 * there are. Null when the writer has no quiz. Reads HanziWriter's private state, so check it
 * after upgrading the vendored build.
 */
export function quizProgress(w: Writer | null): { active: boolean; next: number; strokes: number } | null {
  const q = (w as unknown as { _quiz?: QuizInternals } | null)?._quiz;
  if (!q) return null;
  return { active: q._isActive, next: q._currentStrokeIndex, strokes: q._character.strokes.length };
}

/**
 * Whether the character's outline is showing, even part-faded. The quiz judges strokes differently
 * while it is. Reads private state, like quizProgress.
 */
export function outlineShowing(w: Writer): boolean {
  const state = (w as unknown as { _renderState?: { state: { character: { outline: { opacity: number } } } } })._renderState?.state;
  return !!state && state.character.outline.opacity > 0;
}
