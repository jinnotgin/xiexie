/* Writing a character properly, which random strokes almost never do. The reference strokes come from
   /fuzz-strokes.json, which scripts/fuzz.mjs puts beside the built app. */
import { extract, registerCustomAction } from "@antithesishq/bombadil/browser";

interface Strokes { words: Record<string, string>; medians: Record<string, [number, number][][]> }
interface Outcome { chars: string; how: string; ok: boolean }
type Page = Window & { fuzzStrokes?: Promise<Strokes>; fuzzWrote?: Outcome };

/**
 * How a stroke ends. iOS can leave out a finger's pointerup, with its touchend still coming ("lost lift"),
 * or say nothing at all until the next finger comes down ("vanished").
 */
export type How = "mouse" | "finger" | "lost lift" | "vanished";

const sleep = (ms: number) => new Promise<void>(res => setTimeout(res, ms));
async function until(ok: () => boolean, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (ok()) return true;
  return ok();
}

let pointerId = 1000;
/** One stroke, through the events a browser would send. */
function draw(d: Document, points: { clientX: number; clientY: number }[], how: How, isLast: boolean) {
  const on = d.elementFromPoint(points[0].clientX, points[0].clientY) ?? d.body, ink = on.closest("svg.ink");
  const end = points[points.length - 1], all = { bubbles: true, cancelable: true };
  if (!ink) {   // stroke by stroke listens to the mouse
    on.dispatchEvent(new MouseEvent("mousedown", { ...all, ...points[0] }));
    for (const p of points.slice(1)) on.dispatchEvent(new MouseEvent("mousemove", { ...all, ...p }));
    on.dispatchEvent(new MouseEvent("mouseup", { ...all, ...end }));
    return;
  }
  const pointer = { ...all, pointerId: pointerId++, isPrimary: true, pointerType: how === "mouse" ? "mouse" : "touch" };
  ink.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, ...points[0] }));
  for (const p of points.slice(1)) ink.dispatchEvent(new PointerEvent("pointermove", { ...pointer, ...p }));
  if (how === "mouse" || how === "finger") ink.dispatchEvent(new PointerEvent("pointerup", { ...pointer, ...end }));
  if (how !== "mouse" && (how !== "vanished" || isLast)) ink.dispatchEvent(new TouchEvent("touchend", all));
}

/** Writes one character of the word on the card, over the whole square. */
async function writeChar(d: Document, strokes: [number, number][][], how: How) {
  d.querySelector<HTMLButtonElement>("button[aria-label=Clear]:enabled")?.click();
  await sleep(20);
  const { left, top, width } = (d.querySelector(".stage svg.ink") ?? d.querySelector("#stage svg"))!.getBoundingClientRect();
  const gap = Math.round(width * 0.07), k = (width - 2 * gap) / 1024;   // as HanziWriter lays a character out
  strokes.forEach((s, i) => draw(d, s.map(([x, y]) => ({ clientX: left + gap + x * k, clientY: top + gap + (900 - y) * k })), how, i === strokes.length - 1));
}

async function wordOnCard(d: Document, w: Page) {
  const { words, medians } = await (w.fuzzStrokes ??= fetch("/fuzz-strokes.json").then(r => r.json() as Promise<Strokes>));
  const key = d.querySelector("#p-py")?.textContent + "|" + d.querySelector("#p-en")?.textContent;
  if (!words[key]) throw new Error("No word for " + key);
  return [...words[key]].map(ch => ({ ch, strokes: medians[ch] }));
}

/** Practice: writes the character the pad is for, and waits to see it pass. */
export const writeCharacter = registerCustomAction("writeCharacter", async (d, w: Page, how: string) => {
  w.fuzzWrote = undefined;
  const at = [...d.querySelectorAll("#slots .slot")].findIndex(b => b.matches("[aria-current]"));
  const char = (await wordOnCard(d, w))[at];
  if (!char) return;
  await writeChar(d, char.strokes, how as How);
  const ok = await until(() => !!d.querySelector<HTMLButtonElement>("#skip")?.disabled, 1500);
  w.fuzzWrote = { chars: char.ch, how, ok };
});

/** The daily: writes the whole word, submits it, and waits for its mark. */
export const writeDailyWord = registerCustomAction("writeDailyWord", async (d, w: Page, how: string) => {
  w.fuzzWrote = undefined;
  const chars = await wordOnCard(d, w);
  for (const [i, { strokes }] of chars.entries()) {
    d.querySelectorAll<HTMLButtonElement>(".picks .slot")[i]?.click();
    await sleep(20);
    await writeChar(d, strokes, how as How);
  }
  await sleep(20);
  d.querySelector<HTMLButtonElement>("#submit")?.click();
  await until(() => !!d.querySelector(".word-mark"), 5000);
  w.fuzzWrote = { chars: chars.map(c => c.ch).join(""), how, ok: !!d.querySelector(".word-mark.right") };
});

/** Long enough for a check of the ink to finish, or for the square to fit a new size. Bombadil's own Wait is over at once if nothing moves. */
export const pause = registerCustomAction("pause", () => sleep(400));

/** What came of the writing the last action did. */
export const wrote = extract(({ window: w, lastAction: a }) =>
  a && typeof a === "object" && "Custom" in a && a.Custom.name !== "pause" ? { ...(w as Page).fuzzWrote ?? { chars: "", how: "", ok: true } } : null);
