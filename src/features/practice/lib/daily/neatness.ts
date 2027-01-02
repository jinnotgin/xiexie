// What a right character earns out of 100, by how neat it is (docs/daily-scoring.md).
import type { Ink } from "../../../../lib/daily";
import type { Verdict } from "../freehand";
import { shapeKept } from "./strokeShape";

// A straight line in the ink's distance from the printed shape, fitted to what blind LLM judges gave right characters.
const START = 96.5, PER_UNIT = 184, FURTHEST = 0.25;
// The judges never gave handwriting 100. The neatest still can get there: from TIDY the marks rise faster, to 100 at
// PERFECT, a little neater than the best of 53 phone characters.
const TIDY = 0.06, PERFECT = 0.04;
const BENT = 10;   // the most a plainly bent stroke takes off. The judges took about 5

const line = (far: number) => START - PER_UNIT * Math.min(far, FURTHEST);
const byShape = (far: number) => far >= TIDY ? line(far) : 100 - (100 - line(TIDY)) * Math.max(0, far - PERFECT) / (TIDY - PERFECT);

export const neatMark = (ink: Ink, v: Pick<Verdict, "geom">, ref: Ink): number => byShape(v.geom) - BENT * (1 - shapeKept(ink, ref));
