import { charData } from "../../../lib/chardata";
import { freehandModel } from "../../../lib/freehandModel";
import { type CharMedians, makeChecker } from "./freehand";

let checker: ReturnType<typeof makeChecker> | null = null;
let builtFor: unknown = null;
let builtModel: unknown = null;

/** The freehand-mode checker over every loaded character, built on first use (after loadCharData). */
export function freehandChecker() {
  const data = charData();
  const model = freehandModel();
  if (!checker || builtFor !== data || builtModel !== model) {
    checker = makeChecker(data as Record<string, CharMedians>, model);
    builtFor = data;
    builtModel = model;
  }
  return checker;
}
