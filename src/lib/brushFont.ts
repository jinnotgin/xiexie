// Ma Shan Zheng, the brush font behind `.han`, as one file with every character the app shows (scripts/brush-font.mjs).
import fontUrl from "../assets/ma-shan-zheng.woff2?url";
import { fetchHosted } from "./hosted";

/** Settles once the font can be drawn with. If it can't be had, the device's own Chinese font stands in. */
export async function loadBrushFont(): Promise<void> {
  if (typeof FontFace === "undefined") return;
  try {
    const res = await fetchHosted(fontUrl);
    if (!res.ok) return;
    document.fonts.add(await new FontFace("Ma Shan Zheng", await res.arrayBuffer()).load());
  } catch { /* offline before it was ever saved, or an unreadable file */ }
}
