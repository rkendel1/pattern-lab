/**
 * Discovery: "Surprise me", "Generate another", "Randomize colors / structure", variations, and the named creative
 * actions ("Swirl it", "Explode it"…). Each takes an explicit seed, so what it makes is decided by that number: the
 * caller draws a fresh seed (freshSeed) once, and from then on the result is saved and reproducible.
 */
import { FAMILY_PALETTES, PALETTES, paletteByName } from "./palettes.js";
import { GENERATORS } from "./families/index.js";
import { hash32, rand } from "./rng.js";
import { FAMILIES, type Base, type Family, type Op, type Palette, type Recipe } from "./types.js";
import { build, effectiveBase } from "./recipe.js";
import { busiestWedge } from "./warp.js";
import { frameFor } from "./types.js";

function paletteFor(family: Family, r: ReturnType<typeof rand>): Palette {
  const names = FAMILY_PALETTES[family];
  return r.chance(0.8) ? paletteByName(r.pick(names))! : r.pick(PALETTES);
}

/** A whole new creation. `keep` holds back parts of the current one (its colours, its family). */
export function surprise(seed: number, keep: { palette?: Palette; family?: Family } = {}): Recipe {
  const r = rand(hash32(seed, "surprise"));
  const family = keep.family ?? r.pick(FAMILIES);
  const base: Base = {
    family,
    generator: GENERATORS[family].version,
    seed: hash32(seed, "seed"),
    params: { density: r.range(0.25, 0.8), complexity: r.range(0.2, 0.85), variation: r.range(0.15, 0.85), weight: r.range(0.3, 0.8) },
    palette: keep.palette ?? paletteFor(family, r),
  };
  return { v: 1, base, ops: [] };
}

/** "Generate another": same family and colours, new structure. */
export function another(recipe: Recipe, seed: number): Recipe {
  const { palette } = effectiveBase(recipe.base, recipe.ops);
  return surprise(seed, { family: recipe.base.family, palette });
}

/** "Randomize colors": everything kept, a new palette (an op, so it can be undone). */
export function randomColors(recipe: Recipe, seed: number): Op {
  const r = rand(hash32(seed, "colors"));
  const current = effectiveBase(recipe.base, recipe.ops).palette.name;
  let p = paletteFor(recipe.base.family, r);
  for (let i = 0; i < 8 && p.name === current; i++) p = paletteFor(recipe.base.family, r);
  // Sometimes rotate the inks, so the same palette can land differently.
  const turn = r.int(0, p.inks.length - 1);
  return { k: "palette", palette: { ...p, inks: p.inks.slice(turn).concat(p.inks.slice(0, turn)) } };
}

/** "Randomize structure": the same colours and everything done to it, a new seed. */
export function randomStructure(recipe: Recipe, seed: number): Recipe {
  return { ...recipe, base: { ...recipe.base, seed: hash32(seed, "structure") } };
}

/** Six siblings: nearby parameters, a different seed for some, another palette for some. */
export function variations(recipe: Recipe, seed: number, count = 6): Recipe[] {
  return Array.from({ length: count }, (_, i) => {
    const r = rand(hash32(seed, "variation", i));
    const p = { ...recipe.base.params };
    for (const k of ["density", "complexity", "variation", "weight"] as const) p[k] = Math.max(0, Math.min(1, p[k] + r.range(-0.25, 0.25)));
    const base: Base = { ...recipe.base, params: p, seed: r.chance(0.6) ? hash32(seed, "vseed", i) : recipe.base.seed };
    const ops = r.chance(0.35) ? [...recipe.ops, randomColors(recipe, hash32(seed, "vcol", i))] : recipe.ops;
    return { v: 1 as const, base, ops };
  });
}

export const ACTIONS = [
  { id: "swirl", label: "Swirl it" },
  { id: "mix", label: "Mix it up" },
  { id: "explode", label: "Explode it" },
  { id: "ripple", label: "Ripple it" },
  { id: "spread", label: "Spread it" },
  { id: "compress", label: "Compress it" },
  { id: "mirror", label: "Mirror it" },
  { id: "symmetry", label: "Make it symmetrical" },
  { id: "colors", label: "Change the colors" },
] as const;
export type ActionId = (typeof ACTIONS)[number]["id"];

/** The op a named action adds. Where it lands is chosen by `seed` (near the middle, so the effect is seen). */
export function actionOp(id: ActionId, recipe: Recipe, seed: number): Op {
  const r = rand(hash32(seed, "action", id));
  const x = r.range(-0.35, 0.35), y = r.range(-0.35, 0.35);
  switch (id) {
    case "swirl":
      return { k: "swirl", x, y, r: r.range(0.45, 0.75), a: r.sign() * r.range(2.2, 3.6) };
    case "mix":
      return { k: "jitter", seed: hash32(seed, "jitter"), s: r.range(0.05, 0.1), f: r.range(1.5, 3.5) };
    case "explode":
      return { k: "pinch", x: x * 0.5, y: y * 0.5, r: r.range(0.5, 0.7), s: r.range(1.2, 1.8) };
    case "ripple":
      return { k: "ripple", x, y, r: r.range(0.8, 1.2), amp: 0.025, wl: r.range(0.18, 0.28) };
    case "spread":
      return { k: "pinch", x: 0, y: 0, r: 1.4, s: 0.5 };
    case "compress":
      return { k: "pinch", x: 0, y: 0, r: 1.2, s: -0.45 };
    case "mirror":
      return { k: "mirror", mode: r.chance(0.7) ? "x" : "quad" };
    case "symmetry": {
      // Repeat the busiest slice of what is there now (chosen once, then stored in the op).
      const n = r.pick([4, 5, 6, 6, 8]);
      return { k: "mirror", mode: "kaleido", n, at: busiestWedge(build(recipe, frameFor(1), { maxSeg: 0.05 }).elements, n) };
    }
    case "colors":
      return randomColors(recipe, seed);
  }
}
