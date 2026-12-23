// Small browser helpers shared by the views.
export const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
export const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Marks the page while it's being driven by keyboard, so focus rings don't appear for touch and mouse. */
export function trackKeyboard() {
  const root = document.documentElement;
  addEventListener("keydown", e => { if (!e.metaKey && !e.ctrlKey && !e.altKey) root.toggleAttribute("data-keys", true); }, true);
  addEventListener("pointerdown", () => root.removeAttribute("data-keys"), true);
}

const GLYPHS = "好棒优赞福乐";

/** 好棒优赞福乐 in jade, thrown up from `el` as the stamp lands, then falling away. Removes itself. */
export function confetti(el?: Element | null, count = Math.min(14, Math.round(innerWidth / 40))) {
  if (reduceMotion) return;
  const r = el?.getBoundingClientRect();
  const x = r ? r.left + r.width / 2 : innerWidth / 2, y = r ? r.top + r.height / 2 : innerHeight / 3;
  const box = document.createElement("div"); box.className = "confetti"; box.setAttribute("aria-hidden", "true");
  for (let i = 0; i < count; i++) {
    const s = document.createElement("span");
    s.textContent = GLYPHS[i % GLYPHS.length];
    // Spread across the screen from wherever the stamp is, so a corner stamp doesn't throw half of it off the edge.
    const dx = ((i + Math.random()) / count) * innerWidth - x, up = (0.25 + Math.random() * 0.75) * Math.min(230, Math.max(50, y - 90));
    s.style.cssText = `left:${x}px;top:${y}px;--x:${dx}px;--up:${-up}px;--fall:${innerHeight * (0.15 + Math.random() * 0.2)}px;` +
      `--r:${Math.random() * 320 - 160}deg;font-size:${22 + Math.random() * 16}px;` +
      `animation-delay:${0.2 + Math.random() * 0.12}s;animation-duration:${1.5 + Math.random() * 0.6}s`;
    box.appendChild(s);
  }
  document.body.appendChild(box); setTimeout(() => box.remove(), 2600);
  return box;
}
