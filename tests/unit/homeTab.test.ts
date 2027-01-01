import { beforeEach, describe, expect, it, vi } from "vitest";

const kept = new Map<string, string>();
/** The app loading again on the same device. */
async function load() {
  vi.resetModules();
  return import("../../src/app/homeTab");
}
beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) });
});

describe("the side home opens on", () => {
  it("is Daily when there is a new 听写, even if Practice was used last", async () => {
    (await load()).showTab("practice");
    const home = await load();
    expect(home.homeTab.value).toBe("practice");
    home.openOnNew("2027-01-02", false);
    expect(home.homeTab.value).toBe("daily");
  });
  it("is the side used last when today's is played", async () => {
    for (const side of ["practice", "daily"] as const) {
      (await load()).showTab(side);
      const home = await load();
      home.openOnNew("2027-01-02", true);
      expect(home.homeTab.value).toBe(side);
    }
  });
  it("doesn't pull someone back from Practice until the next day's 听写", async () => {
    const home = await load();
    home.openOnNew("2027-01-02", false);
    home.showTab("practice");
    home.openOnNew("2027-01-02", false);
    expect(home.homeTab.value).toBe("practice");
    home.openOnNew("2027-01-03", false);
    expect(home.homeTab.value).toBe("daily");
  });
  it("goes back to Practice when today's turns out to be played on another device", async () => {
    (await load()).showTab("practice");
    const home = await load();
    home.openOnNew("2027-01-02", false);
    home.openOnNew("2027-01-02", true);
    expect(home.homeTab.value).toBe("practice");
  });
  it("stays on Daily after playing it there", async () => {
    (await load()).showTab("practice");
    const home = await load();
    home.openOnNew("2027-01-02", false);
    home.showTab("daily");   // opening the 听写 does this
    home.openOnNew("2027-01-02", true);
    expect(home.homeTab.value).toBe("daily");
  });
});
