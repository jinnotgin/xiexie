/* =========================================================
   Momo, the ink-drop mascot
   ========================================================= */
import type { Mood } from "../types";

export function momoSVG(mood: Mood = "happy") {
  const line = 'fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"';
  const mouths: Record<Mood, string> = {
    happy: `<path d="M40 67Q50 78 60 67" ${line}/>`,
    wow:   '<path d="M39 64Q50 88 61 64Z" fill="#ff6b5e"/>',
    hmm:   `<path d="M42 71Q50 65 58 70" ${line}/>`,
  };
  const body = "M50 3C60 23 86 42 86 66A36 33 0 0 1 14 66C14 42 40 23 50 3Z";
  const eye = (x: number) => `<ellipse cx="${x}" cy="54" rx="8" ry="${mood === "wow" ? 10.5 : 9.5}" fill="#fff"/>
    <circle cx="${x + 2}" cy="56" r="4.6" fill="#17162b"/><circle cx="${x + 0.6}" cy="53.6" r="1.7" fill="#fff"/>`;
  return `<path d="${body}" fill="var(--momo)" stroke="var(--momo-rim)" stroke-width="3" stroke-linejoin="round"/>
    ${eye(38)}${eye(62)}
    <ellipse cx="27" cy="67" rx="5.5" ry="3.4" fill="#ff7d6e"/><ellipse cx="73" cy="67" rx="5.5" ry="3.4" fill="#ff7d6e"/>
    ${mouths[mood] || mouths.happy}`;
}

export const LINES = {
  reset: [
    "Progress reset! Clean slate, let's start again.",
    "All cleared. Fresh page, fresh ink!",
    "Done, everything's reset. Like the first day of school."
  ],
  signedIn: [
    "Signed in! Your progress now follows you to every device.",
    "Welcome back! Your words are safe in your Google account.",
    "Signed in. Write here, carry on anywhere."
  ],
  signedOut: [
    "Signed out! Your progress is safe in your Google account.",
    "Bye for now. Sign in again and your words come back.",
    "See you soon! Every word you've learnt is kept in your account."
  ],
  mistake: ["Eh, not that stroke. Try again.", "Hmm, not quite leh. That stroke again.", "Almost! One more try."],
  relaxedMiss: ["Hmm, that's not it yet. Start again?", "Not quite leh. Picture it first, then write.", "Close, but not this one. Try again."]
};

export const pick = <T>(a: T[]): T => a[Math.floor(Math.random() * a.length)];
