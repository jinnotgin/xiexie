import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Only the clock's own part of a component's life is needed, so its hooks are called by hand.
let mounted: () => void = () => {}, gone: () => void = () => {};
vi.mock("vue", async load => ({ ...await load<typeof import("vue")>(), onMounted: (f: () => void) => { mounted = f; }, onBeforeUnmount: (f: () => void) => { gone = f; } }));
import { useWritingClock } from "../../src/features/daily/composables/useWritingClock";

describe("the writing clock", () => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  const show = (visible: boolean) => { page.hidden = !visible; page.dispatchEvent(new Event("visibilitychange")); };
  let clock: ReturnType<typeof useWritingClock>;
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("document", page); page.hidden = false; clock = useWritingClock(); mounted(); });
  afterEach(() => { gone(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("waits for the first stroke, and later ones don't restart it", () => {
    vi.advanceTimersByTime(5000);
    expect(clock.ms.value).toBe(0);
    clock.start(); vi.advanceTimersByTime(3000);
    clock.start(); vi.advanceTimersByTime(1000);
    expect(clock.pause()).toBe(4000);
    vi.advanceTimersByTime(9000);
    expect(clock.pause()).toBe(4000);
  });
  it("doesn't count time away, or the time until the next stroke", () => {
    clock.start(); vi.advanceTimersByTime(2000);
    show(false); vi.advanceTimersByTime(60000);
    show(true); vi.advanceTimersByTime(4000);
    expect([clock.running.value, clock.ms.value]).toEqual([false, 2000]);
    clock.start(); vi.advanceTimersByTime(1000);
    expect(clock.pause()).toBe(3000);
  });
  it("starts each word from nothing", () => {
    clock.start(); vi.advanceTimersByTime(2000);
    clock.reset();
    expect([clock.running.value, clock.ms.value]).toEqual([false, 0]);
  });
});
