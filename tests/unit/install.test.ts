import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../../src/lib/analytics", () => ({ track: () => {} }));
vi.stubGlobal("navigator", { userAgent: "test", maxTouchPoints: 0 });
const kept = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) });
vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
const { askDue, askShown, install, isSafari, mayAsk, readAsked, roundFinished } = await import("../../src/lib/install");

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
describe("isSafari", () => {
  it("tells Safari from the other iPhone browsers and in-app views", () => {
    expect(isSafari(`${IPHONE} Version/18.0 Mobile/15E148 Safari/604.1`)).toBe(true);
    expect(isSafari(`${IPHONE} CriOS/129.0 Mobile/15E148 Safari/604.1`)).toBe(false);
    expect(isSafari(`${IPHONE} FxiOS/130.0 Mobile/15E148 Safari/605.1.15`)).toBe(false);
    expect(isSafari(`${IPHONE} Mobile/15E148 Instagram 350.0`)).toBe(false);
  });
});

describe("asking to go on the home screen", () => {
  const DAY = 864e5, now = 1_000 * DAY;
  it("waits a week after each no, and stops after the third", () => {
    expect(mayAsk({ times: 0, at: 0 }, now)).toBe(true);
    expect(mayAsk({ times: 1, at: now - 6 * DAY }, now)).toBe(false);
    expect(mayAsk({ times: 1, at: now - 7 * DAY }, now)).toBe(true);
    expect(mayAsk({ times: 2, at: now - 30 * DAY }, now)).toBe(true);
    expect(mayAsk({ times: 3, at: now - 300 * DAY }, now)).toBe(false);
  });
  it("reads what was saved, including the first version's one-tap no", () => {
    expect(readAsked(null)).toEqual({ times: 0, at: 0 });
    expect(readAsked("nonsense")).toEqual({ times: 0, at: 0 });
    expect(readAsked('{"times":2,"at":5}')).toEqual({ times: 2, at: 5 });
    expect(mayAsk(readAsked("1"), now)).toBe(true);
  });
});

describe("one offer for practice and the daily", () => {
  beforeEach(() => { kept.clear(); install.roundDone = false; vi.useRealTimers(); });
  it("needs a finished round", () => { expect(askDue()).toBe(false); });
  for (const [first, second] of [["daily", "practice"], ["practice", "daily"]] as const) {
    it(`comes after ${first}, and not again after ${second} until a week later`, () => {
      vi.useFakeTimers({ now: Date.UTC(2027, 0, 1) });
      roundFinished(first);
      expect(askDue()).toBe(true);
      expect(install.after).toBe(first);
      askShown();   // and no answer
      expect(askDue()).toBe(false);
      roundFinished(second);
      expect(askDue()).toBe(false);
      vi.setSystemTime(Date.UTC(2027, 0, 8));
      expect(askDue()).toBe(true);
    });
  }
});
