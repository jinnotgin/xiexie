// Small browser helpers shared by the views.
export const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
export const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Marks the page while it's being driven by keyboard, so focus rings don't appear for touch and mouse. */
export function trackKeyboard() {
  const root = document.documentElement;
  addEventListener("keydown", e => { if (!e.metaKey && !e.ctrlKey && !e.altKey) root.toggleAttribute("data-keys", true); }, true);
  addEventListener("pointerdown", () => root.removeAttribute("data-keys"), true);
}

export function writerColors() {
  return { strokeColor: cssVar("--ink"), drawingColor: cssVar("--ink"), outlineColor: cssVar("--trace"), highlightColor: cssVar("--good"), radicalColor: null };
}

const GLYPHS = "好棒优赞福乐";
const COLOURS = ["--seal", "--good", "--marker"];

/** 好棒优赞福乐 and ink drops, thrown up from `el` as the stamp lands, then falling away. Removes itself. */
export function confetti(el?: Element | null, count = 22) {
  if (reduceMotion) return;
  const r = el?.getBoundingClientRect();
  const x = r ? r.left + r.width / 2 : innerWidth / 2, y = r ? r.top + r.height / 2 : innerHeight / 3;
  const box = document.createElement("div"); box.className = "confetti"; box.setAttribute("aria-hidden", "true");
  for (let i = 0; i < count; i++) {
    const s = document.createElement("span"), glyph = i % 2 === 0;
    if (glyph) s.textContent = GLYPHS[(i / 2) % GLYPHS.length]; else s.className = "drop";
    // Spread across the screen from wherever the stamp is, so a corner stamp doesn't throw half of it off the edge.
    const dx = ((i + Math.random()) / count) * innerWidth - x, up = Math.min(60 + Math.random() * 170, Math.max(0, y - 24));
    s.style.cssText = `left:${x}px;top:${y}px;--x:${dx}px;--up:${-up}px;--fall:${innerHeight * (0.35 + Math.random() * 0.35)}px;` +
      `--r:${Math.random() * 320 - 160}deg;font-size:${20 + Math.random() * 20}px;color:var(${COLOURS[i % COLOURS.length]});` +
      `animation-delay:${0.2 + Math.random() * 0.12}s;animation-duration:${1.5 + Math.random() * 0.6}s`;
    box.appendChild(s);
  }
  document.body.appendChild(box); setTimeout(() => box.remove(), 2600);
}
