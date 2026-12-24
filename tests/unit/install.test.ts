import { describe, expect, it, vi } from "vitest";
vi.stubGlobal("navigator", { userAgent: "test", maxTouchPoints: 0 });
const { isSafari, mayAsk, readAsked } = await import("../../src/lib/install");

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
