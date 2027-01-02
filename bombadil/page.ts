/* What the rules and actions read from the page. Every cell is read again in every state Bombadil captures. */
import { extract } from "@antithesishq/bombadil/browser";

export const path = extract(({ window: w }) => w.location.pathname);
export const splash = extract(({ document: d }) => !!d.querySelector("#splash"));

/** The writing square when it can take a stroke: nothing is open over it and the character isn't done. */
export const pad = extract(({ document: d }) => {
  if (d.querySelector("dialog[open], .modal:not([hidden])")) return null;
  if (d.querySelector<HTMLButtonElement>("#skip")?.disabled !== false || d.querySelector("#actions[hidden]")) return null;
  const el = d.querySelector(".stage svg.ink") ?? d.querySelector("#stage svg");
  if (!el || el.matches(".fading, .held")) return null;
  const r = el.getBoundingClientRect();
  return r.width > 50 ? { x: r.left, y: r.top, size: r.width, freehand: el.matches(".ink"), strokes: el.matches(".ink") ? el.querySelectorAll("path").length : 0 } : null;
});
/** Which character is on the pad: the card's place in the round, the word and the box. */
export const writing = extract(({ document: d }) => {
  const boxes = [...d.querySelectorAll("#slots .slot, .picks .slot")];
  const at = boxes.findIndex(b => b.matches("[aria-current=step], [aria-current=true]"));
  return [d.querySelector(".round > span, .paper .now .no")?.textContent, d.querySelector("#p-py")?.textContent, at].join("|");
});

/** The last action, by name. Clicks come with what was clicked. */
export const last = extract(({ lastAction: a }) => {
  if (!a) return "";
  if (typeof a === "string") return a;
  if ("Custom" in a) return "Custom " + a.Custom.name;
  if ("Click" in a) return "Click " + (a.Click.fingerprint.id ?? a.Click.fingerprint.accessibleName ?? "");
  return Object.keys(a)[0];
});

/** Where things are on a writing screen. Null elsewhere, and while the square is still fitting itself to a new size. */
export const layout = extract(({ document: d, window: w }) => {
  const area = d.querySelector(".pad-area"), stage = d.querySelector(".stage");
  if (!area || !stage || !area.clientWidth || Math.abs(area.clientWidth - stage.getBoundingClientRect().width) > 1) return null;
  const shown = [stage, ...d.querySelectorAll("#submit, #next, #skip")].map(e => ({ name: e.id || "square", r: e.getBoundingClientRect() })).filter(({ r }) => r.width);
  return {
    scrolls: Math.max(0, d.documentElement.scrollHeight - w.innerHeight),
    cut: shown.filter(({ r }) => r.top < 0 || r.left < 0 || r.bottom > w.innerHeight + 1 || r.right > w.innerWidth + 1).map(s => s.name),
  };
});
/** How far the page is, or can be dragged, sideways. What the body clips can't be reached, so it doesn't count. */
export const sideways = extract(({ document: d, window: w }) =>
  /hidden|clip/.test(w.getComputedStyle(d.body).overflowX) ? Math.abs(w.scrollX) : Math.max(0, d.documentElement.scrollWidth - w.innerWidth));

/** How many of a practice card's two rows of buttons are showing: the writing tools, and Next. */
export const buttonRows = extract(({ document: d }) => {
  const rows = [...d.querySelectorAll<HTMLElement>("#actions, #next-wrap")];
  return rows.length ? rows.filter(r => !r.hidden).length : null;
});
/** A practice round's progress bar, in percent. */
export const progress = extract(({ document: d }) => {
  const bar = d.querySelector("#dots");
  return bar ? Number(bar.getAttribute("aria-valuenow")) : null;
});
