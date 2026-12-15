/** Which element is under a finger: the topmost fill containing the point, or the nearest stroke within reach. */
import { distToPolyline, pointInRing } from "./geom.js";
import { baseId } from "./recipe.js";
import type { Element } from "./types.js";

export function elementAt(elements: readonly Element[], x: number, y: number, reach: number): { id: string; ink: number } | null {
  for (let i = elements.length - 1; i >= 0; i--) {
    const e = elements[i]!;
    for (const p of e.paths) {
      if (e.fill ? pointInRing(x, y, p) : distToPolyline(x, y, p, false) <= (e.w ?? 0) / 2 + reach) return { id: baseId(e.id), ink: e.ink };
    }
  }
  return null;
}
