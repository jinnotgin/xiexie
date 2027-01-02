/* =========================================================
   Random play-throughs with Bombadil (`npm run fuzz`, see TESTING.md).
   Every export is either a rule that must hold whatever is tapped, or a source of things to do.
   ========================================================= */
import { always, eventually, next, now } from "@antithesishq/bombadil";
import { isAction } from "@antithesishq/bombadil/actions";
import { actions, extract, getFingerprint, weighted } from "@antithesishq/bombadil/browser";
import { back, clicks, scroll } from "@antithesishq/bombadil/browser/defaults/actions";
import { buttonRows, last, layout, pad, path, progress, sideways, splash, writing } from "./page.ts";
import { pause, writeCharacter, writeDailyWord, wrote, type How } from "./write.ts";

/* ---------- Rules ---------- */

export { noConsoleErrors, noHttpErrorCodes, noUncaughtExceptions, noUnhandledPromiseRejections } from "@antithesishq/bombadil/browser/defaults/properties";

export const loadingEnds = always(now(() => splash.current).implies(eventually(() => !splash.current).within(15, "seconds")));

// Layout, from the checklist in TESTING.md.
export const noSidewaysScroll = always(() => sideways.current === 0);
export const writingScreensNeverScroll = always(() => !layout.current?.scrolls);
export const squareAndButtonsStayVisible = always(() => !layout.current?.cut.length);

export const oneRowOfButtons = always(() => buttonRows.current === null || buttonRows.current === 1);

/** Within a round, finished words stay finished. */
export const roundNeverGoesBack = always(() => {
  const was = progress.current;
  return was === null || next(() => progress.current === null || progress.current >= was);
});

/** A stroke on an open pad leaves ink. */
export const strokesLeaveInk = always(() => {
  const was = pad.current, on = writing.current;
  if (!was?.freehand) return true;
  return next(() => last.current !== "MouseDrag" || !pad.current?.freehand || writing.current !== on || pad.current.strokes === was.strokes + 1);
});

/** Ink only goes when it's wiped, by the learner or after a check. */
const WIPES = /^(Click (Undo|Clear|undo|clear|round-.*)|Custom .*|Wait|MouseDrag|SetViewport)$/;   // a check can finish during the last four
export const inkStays = always(() => {
  const was = pad.current, on = writing.current;
  if (!was?.freehand || !was.strokes) return true;
  return next(() => WIPES.test(last.current) || !pad.current?.freehand || writing.current !== on || pad.current.strokes >= was.strokes);
});

/** Turning or folding the phone in the middle of a word keeps the ink. `play` pauses on both sides of it. */
export const turningKeepsInk = always(() => {
  const was = pad.current, on = writing.current;
  if (!was?.freehand || !was.strokes || last.current !== "Custom pause") return true;
  return next(() => last.current !== "SetViewport" || next(() => last.current !== "Custom pause" || !pad.current?.freehand || writing.current !== on || pad.current.strokes >= was.strokes));
});

/** A character written like its model passes in practice and is marked right in the daily, however the finger leaves the screen. */
export const goodWritingIsRight = always(() => wrote.current === null || wrote.current.ok);

/* ---------- Things to do ---------- */

const at = [0.2, 0.5, 0.8];
const LINES = [...at.flatMap(k => [[0.15, k, 0.85, k], [k, 0.15, k, 0.85]]), [0.5, 0.2, 0.2, 0.8], [0.5, 0.2, 0.8, 0.8], [0.3, 0.2, 0.4, 0.35]];
const strokes = actions(() => {
  const p = pad.current;
  if (!p) return [];
  const point = (x: number, y: number) => ({ x: p.x + x * p.size, y: p.y + y * p.size });
  return LINES.map(([a, b, c, d]) => ({ MouseDrag: { from: point(a, b), to: point(c, d), steps: 8, delayMillis: 5 } }));
});

const HOWS: How[] = ["mouse", "finger", "lost lift", "vanished"];
const goodWriting = actions(() => !pad.current ? [] : HOWS.map(how => path.current === "/daily" ? writeDailyWord(how) : writeCharacter(how)));

// Nothing that leaves the app, and leaving a round on its own, so that it's rare.
const taps = clicks.filter(a => !isAction(a, "Click") || !(/^https?:/.test(a.Click.fingerprint.href ?? "") || a.Click.fingerprint.id === "quit"));
const quit = clicks.filter(a => isAction(a, "Click") && a.Click.fingerprint.id === "quit");

/** The buttons that lead to writing and on to the next word. There is so much else to tap that few rounds would start, or get far, without these. */
const wayIn = extract(({ document: d, window: w }) => {
  if (d.querySelector("dialog[open], .modal:not([hidden])")) return [];
  return [...d.querySelectorAll("#daily-start, #tab-daily:has(.dot), #tab-practice[aria-pressed=false], #start, #review, #next")].flatMap(b => {
    const r = b.getBoundingClientRect();
    return r.width && r.top >= 0 && r.bottom <= w.innerHeight ? [{ fingerprint: getFingerprint(b), point: { x: r.left + r.width / 2, y: r.top + r.height / 2 } }] : [];
  });
});
const goWrite = actions(() => wayIn.current.map(Click => ({ Click })));

// The "Always" sizes in TESTING.md: turning, folding and unfolding in the middle of a word.
const SIZES = [[375, 812], [375, 629], [402, 874], [360, 640], [320, 568], [382, 678], [382, 580], [951, 585], [867, 669], [1366, 650], [1920, 1080]];
const resize = actions(() => SIZES.map(([width, height]) => ({ SetViewport: { width, height } })));

const turned = () => last.current === "SetViewport";
const turnable = () => last.current === "Custom pause" && !!pad.current?.strokes;
export const play = weighted([
  [100, weighted([[30, strokes], [12, goodWriting], [40, taps], [30, goWrite], [3, scroll], [1, back], [1, quit], [1, resize], [3, pause()]]).when(() => !turned())],
  [30, resize.when(turnable)],
  [200, actions(() => [pause()]).when(turned)],
  [3, "Wait"],
]);
