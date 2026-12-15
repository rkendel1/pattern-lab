/** Each step of a recipe in words, for the history list ("Swirled", "Changed a colour"…). */
import type { Op } from "../engine/types.js";

const PARAM_WORDS = { density: "density", complexity: "detail", variation: "wildness", weight: "line weight" } as const;

export function describeOp(op: Op): string {
  const who = op.by ? ` (${op.by.name})` : "";
  const w = (() => {
    switch (op.k) {
      case "drag":
        return "Pushed";
      case "swirl":
        return "Swirled";
      case "pinch":
        return op.s >= 0 ? "Exploded" : "Compressed";
      case "twist":
        return "Twisted";
      case "ripple":
        return "Rippled";
      case "path":
        return "Drew a line";
      case "jitter":
        return "Mixed it up";
      case "reseed":
        return "Re-rolled an area";
      case "recolor":
        return "Changed a colour";
      case "palette":
        return `Colours: ${op.palette.name}`;
      case "param":
        return `Set ${PARAM_WORDS[op.key]} to ${Math.round(op.value * 100)}`;
      case "mirror":
        return op.mode === "kaleido" ? `Kaleidoscope (${op.n ?? 6})` : op.mode === "quad" ? "Mirrored both ways" : "Mirrored";
    }
  })();
  return w + who;
}
