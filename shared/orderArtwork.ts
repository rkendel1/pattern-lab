/**
 * What the phone uploads when someone orders: the recipe (the artwork itself), the orientation on wall art, and the
 * pattern scale. The server renders the print from this at the vendor's exact print-area pixels; no picture is
 * uploaded, and nothing is uploaded before the person taps to pay.
 */
import { invalidRecipe } from "./engine/recipe.js";
import type { Recipe } from "./engine/types.js";

export interface OrderArtwork {
  v: 1;
  recipe: Recipe;
  orientation: "portrait" | "landscape";
  /** 1 = as on the phone's canvas; up to 4 = more repeats, smaller motifs. */
  scale: number;
  title: string;
}

export function invalidOrderArtwork(a: unknown): string | null {
  const x = a as OrderArtwork;
  if (!x || x.v !== 1) return "not a Pattern Lab order";
  if (x.orientation !== "portrait" && x.orientation !== "landscape") return "bad orientation";
  if (typeof x.scale !== "number" || !(x.scale >= 0.5 && x.scale <= 4)) return "bad scale";
  if (typeof x.title !== "string" || x.title.length > 120) return "bad title";
  return invalidRecipe(x.recipe);
}
