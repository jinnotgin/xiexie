// Small browser helpers shared by the views.
export const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
export const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Changes what's on screen with a view transition. The page is marked `gliding` meanwhile, which styles.css uses to say
 * what moves. Browsers without them also get `no-glide`, for a plain animation of the new screen.
 */
export async function glide(change: () => Promise<unknown>) {
  if (reduceMotion) return void await change();
  const marks = document.documentElement.classList;
  marks.add("gliding");
  try {
    if (document.startViewTransition) {
      const move = document.startViewTransition(async () => { await change(); });
      move.ready.catch(() => { /* turning the phone cancels the movement, not the change */ });
      await move.finished;
    } else { marks.add("no-glide"); await change(); await new Promise(res => setTimeout(res, 700)); }
  } finally { marks.remove("gliding", "no-glide"); }
}

/**
 * No double-tap zoom: quick taps and short strokes set it off by accident. styles.css turns it off with
 * touch-action; this covers iOS versions that zoom anyway. Pinch zoom still works.
 */
export function stopDoubleTapZoom() {
  document.addEventListener("dblclick", e => e.preventDefault(), { passive: false });
}

/** Marks the page while it's being driven by keyboard, so focus rings don't appear for touch and mouse. */
export function trackKeyboard() {
  const root = document.documentElement;
  addEventListener("keydown", e => { if (!e.metaKey && !e.ctrlKey && !e.altKey) root.toggleAttribute("data-keys", true); }, true);
  addEventListener("pointerdown", () => root.removeAttribute("data-keys"), true);
}

const GLYPHS = "好棒优赞福乐";

/** 好棒优赞福乐 raining down the whole screen, each turning once as it falls. Removes itself. */
export function confetti() {
  if (reduceMotion) return;
  const box = document.createElement("div"); box.className = "confetti"; box.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 18; i++) {
    const s = document.createElement("span");
    s.textContent = GLYPHS[i % GLYPHS.length];
    s.style.left = Math.random() * 100 + "vw";
    s.style.fontSize = 16 + Math.random() * 22 + "px";
    s.style.animationDelay = Math.random() * 0.4 + "s";
    box.appendChild(s);
  }
  document.body.appendChild(box); setTimeout(() => box.remove(), 2300);
  return box;
}
