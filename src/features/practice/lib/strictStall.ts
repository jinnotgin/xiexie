/* =========================================================
   Strict mode's stall reports: the ink of a stroke that keeps
   being refused, so the misses can be replayed against the
   quiz (points are in the character's own units, and go back
   in as they are). Up to two events per stroke:
   - practice_strict_stall on the third miss, sent straight
     away so it survives the app being closed;
   - practice_strict_stall_ended when that stroke is finally
     accepted or dropped, with the tries made after the third.
   ========================================================= */
import type { Events, StrokeAttempt, track } from "../../../lib/analytics";
import type { QuizStroke } from "../../../lib/writer";

export const STALL_MISSES = 3;    // the quiz lights the stroke up from this miss on
export const MAX_LATER = 10;      // tries kept after the stall, the latest ones
export const MAX_POINTS = 1000;   // per try: well past any real stroke, so only scribbles are thinned

type Ended = Events["practice_strict_stall_ended"];

export interface StallContext {
  character: string;
  leniency: number;
  padSize: number;
  /** The commit this build came from: replay the ink against that version of the quiz. */
  build: string;
  /** False for words practised from the library, which are not recorded. */
  countsProgress: boolean;
  /** Help used on the word so far, read when an event is sent. */
  help: () => { hint_count: number; was_revealed: boolean };
}

function toAttempt(d: QuizStroke, tryNo: number, outline: boolean): StrokeAttempt {
  const all = d.drawnPath.points, step = Math.ceil(all.length / MAX_POINTS);
  return {
    try: tryNo, outline, backwards: d.isBackwards, missing_hook: d.missingHook ?? "",
    point_count: all.length,
    points: all.filter((_, i) => i % step === 0 || i === all.length - 1).map(p => [p.x, p.y]),
  };
}

/** Follows one character's quiz. `outline` says whether the character was showing behind the stroke, which the quiz judges differently. */
export function stallReporter(send: typeof track, ctx: StallContext) {
  let attempts: StrokeAttempt[] = [];
  let misses = 0;
  let stroke = 0;   // from 1
  let strokeCount = 0;

  const common = () => ({
    character: ctx.character, stroke, stroke_count: strokeCount, miss_count: misses,
    leniency: ctx.leniency, pad_size: ctx.padSize, build: ctx.build, counts_progress: ctx.countsProgress, ...ctx.help(),
  });

  function finish(outcome: Ended["outcome"], accepted: StrokeAttempt | null) {
    if (misses >= STALL_MISSES) send("practice_strict_stall_ended", { ...common(), outcome, attempts, accepted });
    attempts = [];
    misses = 0;
  }

  function miss(d: QuizStroke, outline: boolean) {
    stroke = d.strokeNum + 1;
    strokeCount = d.strokeNum + d.strokesRemaining;
    misses = d.mistakesOnStroke;
    attempts.push(toAttempt(d, misses, outline));
    if (misses === STALL_MISSES) {
      send("practice_strict_stall", { ...common(), attempts });
      attempts = [];
    } else if (attempts.length > MAX_LATER) attempts.shift();
  }

  function hit(d: QuizStroke, outline: boolean) {
    finish(d.missingHook ? "hook_forgiven" : d.isMisplaced ? "misplaced" : "matched", toAttempt(d, misses + 1, outline));
  }

  /** The character was left (skipped, restarted, another one picked, session closed): a stroke still stalled goes unwritten. */
  const drop = () => finish("dropped", null);

  return { miss, hit, drop };
}
