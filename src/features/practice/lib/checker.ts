import { charData } from "../../../lib/chardata";
import { relaxedModel } from "../../../lib/relaxedModel";
import { type CharMedians, makeChecker } from "./relaxed";

let checker: ReturnType<typeof makeChecker> | null = null;
let builtFor: unknown = null;
let builtModel: unknown = null;

/** The relaxed-mode checker over every loaded character, built on first use (after loadCharData). */
export function relaxedChecker() {
  const data = charData();
  const model = relaxedModel();
  if (!checker || builtFor !== data || builtModel !== model) {
    checker = makeChecker(data as Record<string, CharMedians>, model);
    builtFor = data;
    builtModel = model;
  }
  return checker;
}
