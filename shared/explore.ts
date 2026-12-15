/**
 * Discovery that needs no server: featured starting points (curated seeds), the pattern of the day (a seed from the
 * date, the same for everyone that day), family starters and palettes. All of it is recipes, so opening one is
 * opening a playable pattern, not a picture.
 */
import { GENERATORS } from "./engine/families/index.js";
import { PALETTES, paletteByName } from "./engine/palettes.js";
import { hash32 } from "./engine/rng.js";
import { surprise } from "./engine/surprise.js";
import { FAMILIES, type Family, type Recipe } from "./engine/types.js";

export interface Pick {
  id: string;
  title: string;
  recipe: Recipe;
}

/** Hand-picked seeds that looked good in review (docs/samples/featured.png). */
const FEATURED: Array<{ title: string; seed: number; family: Family; palette?: string }> = [
  { title: "River Tiles", seed: 1000, family: "geometry" },
  { title: "Night Current", seed: 24757, family: "flow" },
  { title: "Cell Garden", seed: 8919, family: "nature" },
  { title: "Groove", seed: 1000, family: "retro" },
  { title: "Topography", seed: 1000, family: "linework" },
  { title: "Rainbow Rows", seed: 24757, family: "retro" },
  { title: "Basket", seed: 8919, family: "linework" },
  { title: "Mandala", seed: 56433, family: "geometry" },
];

export function featured(): Pick[] {
  return FEATURED.map((f, i) => {
    const keep = f.palette ? { family: f.family, palette: paletteByName(f.palette)! } : { family: f.family };
    return { id: `featured-${i}`, title: f.title, recipe: surprise(f.seed, keep) };
  });
}

/** The pattern of the day (UTC date), the same for everyone. */
export function daily(date: Date): Pick {
  const day = date.toISOString().slice(0, 10);
  return { id: `daily-${day}`, title: `Pattern of the day`, recipe: surprise(hash32("daily", day)) };
}

/** A starter per family (for "pick a style"). */
export function starters(): Pick[] {
  return FAMILIES.map((family) => ({ id: `starter-${family}`, title: GENERATORS[family].family, recipe: surprise(hash32("starter", family), { family }) }));
}

export { PALETTES };
