import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useProgressStore } from "../../src/stores/progress";
import { Store } from "../../src/lib/storage";
import { WORDS } from "../../src/data/words";
import type { Meta } from "../../src/types";
import { writtenThisWeek } from "../../src/lib/srs";

describe("progress store", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("wipe starts a fresh profile, with nothing left over from the old one", async () => {
    const learner = useProgressStore();
    await learner.load();   // no IndexedDB here: Store answers from memory
    await learner.record({ w: "大", p: "dà", e: "big", l: "p1", id: "大" }, "perfect");
    learner.meta.levels = ["p3"];
    expect(writtenThisWeek(learner.meta)).toBe(1);

    await learner.wipe();
    expect(learner.progress.size).toBe(0);
    expect(learner.meta).toMatchObject({ streak: 0, written: 0, levels: ["p1"], freehand: true });
    expect(learner.meta.week).toBeUndefined();
    expect(writtenThisWeek(learner.meta)).toBe(0);
    expect(learner.meta.sync).toMatchObject({ uid: null, epoch: null });
  });

  it("wipe can link the fresh profile to an account", async () => {
    const learner = useProgressStore();
    await learner.load();
    await learner.wipe({ uid: "u1", epoch: "e1" });
    expect(learner.meta.sync).toMatchObject({ uid: "u1", epoch: "e1" });
  });

  it("starts someone new in freehand, and leaves everyone else in the mode they had", async () => {
    const word = { w: "大", p: "dà", e: "big", l: "p1", id: "大" };
    const open = async (saved: Partial<Meta>, practised = false) => {
      setActivePinia(createPinia());
      await Store.reset();
      const learner = useProgressStore();
      if (practised) { await learner.load(); await learner.record(word, "perfect"); }
      await Store.putMeta(saved as Meta);
      await learner.load();
      return learner.meta.freehand;
    };
    expect(await open({})).toBe(true);
    expect(await open({ freehand: false, streak: 1 })).toBe(true);          // opened before, but never chose or practised
    expect(await open({ freehand: false, warmedUp: true })).toBe(false);    // chose stroke by stroke
    expect(await open({ freehand: false }, true)).toBe(false);
    expect(await open({}, true)).toBe(false);                             // practised before there was a choice
    expect(await open({ freehand: true }, true)).toBe(true);
  });

  it("keeps a mode saved under its old name, and saves it under both", async () => {
    for (const relaxed of [true, false]) {
      setActivePinia(createPinia());
      await Store.reset();
      await Store.putMeta({ relaxed, warmedUp: true } as unknown as Meta);
      const learner = useProgressStore();
      await learner.load();
      expect(learner.meta.freehand).toBe(relaxed);
      expect(learner.meta).not.toHaveProperty("relaxed");
      await learner.setLevel("p2");
      expect(await Store.getMeta()).toMatchObject({ freehand: relaxed, relaxed });
      await learner.setStrict(relaxed);   // the other mode
      expect(await Store.getMeta()).toMatchObject({ freehand: !relaxed, relaxed: !relaxed });
      await learner.load();
      expect(learner.meta.freehand).toBe(!relaxed);
    }
  });

  it("takes a level from the daily only for someone who has never practised or chosen", async () => {
    const word = { w: "大", p: "dà", e: "big", l: "p1", id: "大" };
    const after = async (act: (l: ReturnType<typeof useProgressStore>) => Promise<unknown>) => {
      setActivePinia(createPinia());
      await Store.reset();
      const learner = useProgressStore();
      await learner.load();
      await act(learner);
      await learner.suggestLevel("p4");
      return learner.meta;
    };
    const fresh = await after(l => l.countDaily("朋友"));
    expect(fresh.levels).toEqual(["p4"]);
    expect(fresh.sync!.settingsAt).toBe(0);   // so a level chosen on another device still wins
    expect((await after(l => l.recordMissed([word]))).levels).toEqual(["p4"]);   // missing a word in the daily isn't practice
    expect((await after(l => l.setLevel("p2"))).levels).toEqual(["p2"]);
    expect((await after(l => l.setStrict(true))).levels).toEqual(["p1"]);
    expect((await after(l => l.record(word, "good"))).levels).toEqual(["p1"]);
  });

  it("knows what was practised since a moment", async () => {
    await Store.reset();
    const learner = useProgressStore();
    await learner.load();
    const from = Date.now();
    await learner.countDaily("朋友");
    expect(learner.practisedSince(from)).toBe(false);   // the daily isn't practice
    await learner.recordMissed([{ w: "小", p: "xiǎo", e: "small", l: "p1", id: "小" }]);
    expect(learner.practisedSince(from)).toBe(false);
    await learner.record({ w: "大", p: "dà", e: "big", l: "p1", id: "大" }, "again");
    expect(learner.practisedSince(from)).toBe(true);
    expect(learner.practisedSince(Date.now() + 1000)).toBe(false);
  });

  it("puts words missed in the daily up for review without counting them as written", async () => {
    await Store.reset();
    const learner = useProgressStore();
    await learner.load();
    const [known, fresh, other] = WORDS.filter(w => w.l === "p1");
    await learner.record(other, "again");
    for (let i = 0; i < 3; i++) await learner.record(known, "perfect");
    expect(learner.growth("p1")).toMatchObject({ written: 2, mastered: 1 });

    await learner.recordMissed([known, fresh]);
    expect(learner.due().map(w => w.id)).toEqual([known.id, fresh.id, other.id]);   // ahead of what was due already
    expect(learner.growth("p1")).toMatchObject({ written: 2, mastered: 0 });
    expect(learner.statusOf(fresh.id)).toBe("new");

    await learner.record(fresh, "perfect");
    expect(learner.due().map(w => w.id)).toEqual([known.id, other.id]);
    expect(learner.growth("p1").written).toBe(3);
  });
});
