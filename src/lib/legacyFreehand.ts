/* =========================================================
   TEMPORARY. Freehand was saved as `relaxed` until January 2027,
   on devices (IndexedDB, meta) and in accounts (Firestore,
   settings). Until everyone is on a version that knows
   `freehand`, both names are saved, so an older version open in
   another tab or on another device still finds the mode.

   An older version saves only `relaxed`, and leaves `freehand` as
   it was. So whenever the two differ, `relaxed` is the newer one.

   docs/deployment.md says when and how to remove this.
   ========================================================= */
interface Saved { freehand?: unknown; relaxed?: unknown }

/** The saved writing mode, under either name. Undefined if none was ever saved. */
export function savedFreehand(saved: Saved | null | undefined): boolean | undefined {
  const v = saved?.relaxed ?? saved?.freehand;
  return v === undefined || v === null ? undefined : !!v;
}

/** The writing mode under both names, for saving. */
export const bothNames = (freehand: boolean) => ({ freehand, relaxed: freehand });
