import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useSessionStore } from "../../src/features/practice/stores/session";
import type { Word } from "../../src/types";

const word = (w: string): Word => ({ w, p: "", e: "", l: "p1", id: w });

describe("session store", () => {
  beforeEach(() => setActivePinia(createPinia()));

  const round = (...ws: string[]) => {
    const s = useSessionStore();
    s.start(ws.map(word), "/", { freehand: false, counts: true });
    return s;
  };

  it("grades a clean card perfect and moves on", () => {
    const s = round("大", "小");
    expect(s.beginCard()).toBe(false);
    expect(s.finishCard()).toBe("perfect");
    expect(s.completedCount).toBe(1);
    expect(s.advance()).toBe(true);
    s.beginCard();
    s.finishCard();
    expect(s.advance()).toBe(false);
    expect(s.queue).toHaveLength(2);
  });

  it("grades a failed word again without auto-requeueing it", () => {
    const s = round("大", "小");
    s.beginCard();
    s.cur!.revealed = true;
    expect(s.finishCard()).toBe("again");
    expect(s.queue.map(w => w.w)).toEqual(["大", "小"]);
    expect(s.requeued.size).toBe(0);
    expect(s.advance()).toBe(true);
    s.beginCard(); s.finishCard();
    expect(s.advance()).toBe(false);
  });

  it("keeps an extra go apart from the word's result", () => {
    const s = round("大", "小");
    s.beginCard();
    s.cur!.revealed = true;
    s.finishCard();
    s.beginExtraGo();
    expect(s.cur).toMatchObject({ done: false, revealed: false, filled: [false] });
    s.cur!.mistakes = 3;
    s.beginCard();
    expect(s.cur).toMatchObject({ done: true, revealed: true, mistakes: 0 });
    expect(s.results[0]!.grade).toBe("again");
    expect(s.completedCount).toBe(1);
  });

  it("reveals a skipped word without auto-requeueing in either strict or freehand mode", () => {
    for (const freehand of [false, true]) {
      const s = round("你好", "小");
      s.freehand = freehand;
      s.beginCard();
      expect(s.finishCard(true)).toBe("again");
      expect(s.cur).toMatchObject({ done: true, revealed: true, filled: [true, true] });
      expect(s.queue).toHaveLength(2);
      expect(s.requeued.size).toBe(0);
    }
  });
});

it("restores words by position and returns to unfinished cards after jumping ahead", () => {
  setActivePinia(createPinia());
  const s = useSessionStore();
  s.start(["你好", "明天", "你好"].map(word), "/", { freehand: true, counts: true });
  s.beginCard();
  s.cur!.ci = 1;
  s.cur!.filled[0] = true;
  s.cur!.hints = 1;
  s.idx = 2;
  s.beginCard();
  expect(s.cur!.hints).toBe(0);
  s.finishCard(true);
  expect(s.advance()).toBe(true);
  s.beginCard();
  expect(s.cur).toMatchObject({ ci: 1, filled: [true, false], hints: 1 });
  s.finishCard();
  expect(s.advance()).toBe(true);
  s.beginCard();
  s.finishCard();
  expect(s.advance()).toBe(false);
  expect(s.completedCount).toBe(3);
});
