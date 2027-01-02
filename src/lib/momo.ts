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
  const eye = (x: number) => `<g class="eye"><ellipse cx="${x}" cy="54" rx="8" ry="${mood === "wow" ? 10.5 : 9.5}" fill="#fff"/>
    <circle cx="${x + 2}" cy="56" r="4.6" fill="#17162b"/><circle cx="${x + 0.6}" cy="53.6" r="1.7" fill="#fff"/></g>`;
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
  notNow: [
    "No problem. I'll be right here.",
    "Can, can. Another time.",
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
  // While the stroke data loads.
  loading: [
    "Grinding the ink…",
    "Getting ready for you, ok?",
    "Steady, steady, almost there…",
    "Preparing your brushes…",
    "Sharpening pencils, one moment…",
  ],
  // Home: one of these each visit, so the page never opens in silence.
  hello: [
    "Hi, I'm Momo 墨墨! No 听写 marks here. Just you, me and some strokes.",
  ],
  home: [
    "Your primary-school self could read about 1,600 characters. We're just waking them up.",
    "Let's dig a few characters out of memory.",
    "Let's write a few. Won't take long one.",
    "Back again! Shall we?",
    "Ten words, one cup of kopi. Easy.",
    "I kept your seat warm. Well, damp.",
  ],
  due: [
    "Some words miss you. Let's say hello again.",
    "Let's see which ones you still remember.",
    "Old friends today, or new ones?",
    "Like revision, but nobody's marking.",
  ],
  // Home, with today's five still to write, and once they're written.
  daily: ["You can type it. Can you write it?"],
  dailyPaused: ["Back to class. I kept your seat."],
  dailyDone: [
    "Class dismissed. See you tomorrow!",
    "Nice one! Now, at your own pace.",
    "Class is over. Practise a bit more?",
  ],
  // The end of the daily, while the server scores it. How it went isn't known yet, so none of these say.
  adding: [
    "Adding up your strokes…",
    "Counting every dot and hook…",
    "Let me check my sums…",
    "Collecting your book…",
    "Ooh, let me see…",
    "Red pen down. Calculator out…",
  ],
  // The daily's result, by how it went.
  reportTop: ["You even got the secret one. Respect.", "Past Primary 6! I'm speechless. Almost."],
  reportAll: ["All five! Your 老师 would frame this.", "Five out of five. Steady lah!"],
  reportSome: [
    "Not bad leh. Look how much came back.",
    "Some stuck, some slipped. That's 听写.",
    "Nicely done. More tomorrow?",
  ],
  reportNone: ["Tough one today. New words tomorrow.", "Never mind. You showed up, that counts."],
  // Tapping Momo.
  poke: [
    "Eh, that tickles!",
    "Careful, I spill.",
    "I'm 100% ink, you know.",
    "Did you know 永 has all the basic strokes in it?",
    "Psst. The sun rises a little with every new word.",
    "My handwriting? Very runny.",
  ],
  // Practice: a word of company while the square is empty. Strict and freehand differ where the advice does.
  start: [
    "Write it from memory. You can do it.",
    "What's the character? Take your time.",
    "Strokes in order: top to bottom, left to right.",
    "Picture it first, then write.",
    "Your hand may remember before you do.",
  ],
  // The first word someone ever practises: what the daily doesn't do.
  firstWord: ["I check as you write. Stuck? Tap Hint."],
  freehandStart: [
    "Write it from memory. You can do it.",
    "What's the character? Take your time.",
    "Write it your way. Just get the shape right.",
    "Picture it first, then write.",
    "Your hand may remember before you do.",
  ],
  mistake: [
    "Eh, not that stroke. Try again.",
    "Not quite. Check the order or direction.",
    "Not that stroke. Have another try.",
    "Hmm, which stroke comes next?",
  ],
  // Strict mode, when the stroke is right but for the hook at its end.
  missingHook: {
    left: "Nearly! Finish with a small hook to the left.",
    up: "Nearly! Finish with a small hook upwards.",
    right: "Nearly! Finish with a flick up to the right.",
  },
  hookForgiven: {
    left: "I'll take it. Next time, a small hook to the left.",
    up: "I'll take it. Next time, a small hook upwards.",
    right: "I'll take it. Next time, a flick up to the right.",
  },
  back: ["There, that's the one.", "Yes, like that.", "Found it. Keep going."],
  freehandMiss: [
    "Hmm, not quite it. Try again.",
    "Not quite leh. Picture it first, then write.",
    "Not quite right. Give it another go.",
  ],
  // Results: the stamp gives the grade, Momo gives the reaction. What a line says must be true of the word just written,
  // so lib/resultLine.ts picks the list by what happened.
  perfect: [
    "Wah, steady lah!",
    "Solid. Like you never forgot.",
    "Your 老师 would give you a star.",
    "Look at that. Beautiful.",
    "Your hand remembers more than you think.",
  ],
  good: ["Nice one!", "You've got this one."],
  goodOneSlip: ["Got it! Just one small slip along the way.", "Steady lah, just one small miss."],
  goodFewTries: ["Took a few tries, and you got there!", "You stuck with it, and got it in the end."],
  goodRestarted: ["Starting over did the trick. Nice one!", "Clean slate, and you got it!"],
  goodJustRead: ["Took me a moment to recognise it, but yes!", "I only just recognised that one. Nice work!"],
  ok: ["Getting there. It's coming back to you.", "Slowly remembering. That counts."],
  okHinted: ["Can, can. Hints are for learning.", "Getting there. It's coming back to you.", "Slowly remembering. That counts."],
  // After Show me. Only a round that saves progress brings the word back.
  again: ["No harm peeking lah. That's what practice is for.", "Good refresher. Seeing it once already helps it stick."],
  againSaved: ["Good refresher. You'll see it again in a later round.", "No stress lah. I'll save this one for a future review."],
  // An extra go at a word that needed Show me, which is never graded.
  rewrite: ["Once more, from memory. This one's just for practice."],
  rewritten: ["There you go! You remembered.", "See? It was in there all along."],
  rewrittenHelped: ["Good, that's one more go at it.", "Every go helps it stick."],
  // The end of a round.
  roundPerfect: [
    "All of them! I'm speechless. Almost.",
    "Not one slip. Your 老师 would frame this.",
    "All perfect. Your hand remembers more than you think.",
  ],
  roundGood: [
    "That was a good round!",
    "Look how much came back to you.",
  ],
  roundHard: [
    "Tough round, and you stayed. Respect.",
    "The tricky ones stick the longest.",
  ],
  // Only for rounds that save progress.
  roundGoodSaved: ["Nicely done. The tricky ones will come back for review."],
  roundHardSaved: ["Every stroke counts. Those words will come round again."],
};

/** One of the lines, never the same one twice in a row. */
const last = new WeakMap<object, unknown>();
export function pick<T>(a: T[]): T {
  const rest = a.length > 1 ? a.filter(x => x !== last.get(a)) : a;
  const got = rest[Math.floor(Math.random() * rest.length)];
  last.set(a, got);
  return got;
}
