import { describe, expect, it, vi } from "vitest";
vi.stubGlobal("navigator", { userAgent: "test", maxTouchPoints: 0 });
const { isSafari } = await import("../../src/lib/install");

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
describe("isSafari", () => {
  it("tells Safari from the other iPhone browsers and in-app views", () => {
    expect(isSafari(`${IPHONE} Version/18.0 Mobile/15E148 Safari/604.1`)).toBe(true);
    expect(isSafari(`${IPHONE} CriOS/129.0 Mobile/15E148 Safari/604.1`)).toBe(false);
    expect(isSafari(`${IPHONE} FxiOS/130.0 Mobile/15E148 Safari/605.1.15`)).toBe(false);
    expect(isSafari(`${IPHONE} Mobile/15E148 Instagram 350.0`)).toBe(false);
  });
});
