/**
 * Recipe → artwork. The one pipeline used everywhere (the phone's canvas, thumbnails, exports, prints, tests):
 *
 *   1. fold the parameter and palette ops into the base;
 *   2. ask the family for its plan (mode, and period if it repeats);
 *   3. generate the elements covering the page (plus a margin, so warps pull in real pattern, not emptiness);
 *   4. apply the ops in order: warps bend the geometry, mirrors make it symmetric, recolours change an element's ink.
 *
 * `build` is pure: the same recipe, page and options give the same elements.
 */
import { drawsVersion, genCtx, globalCtx, type Period, type Reseed } from "./generator.js";
import { GENERATORS } from "./families/index.js";
import { resample } from "./geom.js";
import { applyMirror, applyWarp } from "./warp.js";
import { WARP_KINDS, type Base, type Element, type Frame, type Op, type Params, type Palette, type Recipe } from "./types.js";

export interface BuildOptions {
  /** Longest straight piece, in world units, before warping (smaller = smoother curves, more points). */
  maxSeg?: number;
  /** Render one period of a repeating pattern, warps repeating with it (a seamless tile). */
  tile?: boolean;
  /** Only the first `upto` ops (the history scrubber; undo is simply a shorter list). */
  upto?: number;
  /** Resample even without warps (the canvas does, so a live gesture bends smooth geometry). */
  resample?: boolean;
}

export interface Built {
  elements: Element[];
  palette: Palette;
  params: Params;
  mode: string;
  period: Period | null;
  /** The page actually drawn (for a tile: one period). */
  frame: Frame;
}

export const MARGIN = 0.35;

/** The base after the parameter and palette ops (in order: the last change of each wins). */
export function effectiveBase(base: Base, ops: readonly Op[]): { params: Params; palette: Palette } {
  const params = { ...base.params };
  let palette = base.palette;
  for (const op of ops) {
    if (op.k === "param") params[op.key] = Math.max(0, Math.min(1, op.value));
    else if (op.k === "palette") palette = op.palette;
  }
  return { params, palette };
}

export function planOf(recipe: Recipe, ops: readonly Op[] = recipe.ops) {
  const { params, palette } = effectiveBase(recipe.base, ops);
  const gen = GENERATORS[recipe.base.family];
  if (!drawsVersion(gen, recipe.base.generator)) throw new Error(`${recipe.base.family} generator version ${recipe.base.generator} is not available`);
  const g = globalCtx(recipe.base.seed, params, palette.inks.length);
  return { plan: gen.plan(g, recipe.base.generator), g, params, palette };
}

/**
 * Whether this creation can be exported as a true seamless tile: its family's drawing repeats, and nothing done to it
 * breaks the repeat (a mirror does; warps and re-rolls are made to repeat with it).
 */
export function tileable(recipe: Recipe): Period | null {
  const { plan } = planOf(recipe);
  if (!plan.period) return null;
  if (recipe.ops.some((o) => o.k === "mirror")) return null;
  return plan.period;
}

export function build(recipe: Recipe, frame: Frame, opts: BuildOptions = {}): Built {
  const ops = opts.upto === undefined ? recipe.ops : recipe.ops.slice(0, opts.upto);
  const { plan, g, params, palette } = planOf(recipe, ops);
  let period: Period | null = null;
  if (opts.tile) {
    if (!plan.period || ops.some((o) => o.k === "mirror")) throw new Error("This creation does not repeat, so it has no seamless tile.");
    period = plan.period;
    frame = { hw: period.px / 2, hh: period.py / 2 };
  }
  const reseeds: Reseed[] = ops.filter((o): o is Extract<Op, { k: "reseed" }> => o.k === "reseed").map((o) => ({ x: o.x, y: o.y, r: o.r, seed: o.seed }));
  const view = { x0: -frame.hw - MARGIN, y0: -frame.hh - MARGIN, x1: frame.hw + MARGIN, y1: frame.hh + MARGIN };
  // A repeating pattern is always drawn with its own period (its random choices are keyed by cell modulo the period),
  // so a tile and the page agree. What the person did stays where they did it on the page; in a tile it repeats.
  const ctx = genCtx(recipe.base.seed, g, view, period, reseeds);
  let elements = plan.generate(ctx);
  const warps = ops.some((o) => (WARP_KINDS as readonly string[]).includes(o.k));
  if (warps || opts.resample) {
    const maxSeg = opts.maxSeg ?? 0.02;
    elements = elements.map((e) => ({ ...e, paths: e.paths.map((p) => resample(p, maxSeg, e.fill)) }));
  }
  const recolor = new Map<string, number>();
  for (const op of ops) {
    switch (op.k) {
      case "drag":
      case "swirl":
      case "pinch":
      case "twist":
      case "ripple":
      case "path":
      case "jitter":
        elements = applyWarp(elements, op, period);
        break;
      case "mirror":
        elements = applyMirror(elements, op.mode, op.n, op.at);
        break;
      case "recolor":
        recolor.set(op.id, op.ink);
        break;
    }
  }
  if (recolor.size) elements = elements.map((e) => (recolor.has(baseId(e.id)) ? { ...e, ink: recolor.get(baseId(e.id))! } : e));
  return { elements, palette, params, mode: plan.mode, period: plan.period, frame };
}

/** An element's id without its symmetry suffix (recolouring one reflection recolours them all). */
export const baseId = (id: string) => id.split("|")[0]!;

export function newRecipe(base: Base): Recipe {
  return { v: 1, base, ops: [] };
}

/** A structural check of a recipe from outside (an upload, a stored row): returns why it is not valid, or null. */
export function invalidRecipe(r: unknown): string | null {
  const x = r as Recipe;
  if (!x || typeof x !== "object" || x.v !== 1) return "not a Pattern Lab recipe";
  const b = x.base;
  if (!b || !(b.family in GENERATORS)) return "unknown pattern family";
  if (!Number.isInteger(b.generator) || !drawsVersion(GENERATORS[b.family], b.generator)) return "unsupported generator version";
  if (!Number.isInteger(b.seed) || b.seed < 0 || b.seed > 0xffffffff) return "bad seed";
  for (const k of ["density", "complexity", "variation", "weight"] as const) if (typeof b.params?.[k] !== "number" || !(b.params[k] >= 0 && b.params[k] <= 1)) return `bad ${k}`;
  const okPalette = (p: Palette | undefined) => !!p && /^#[0-9a-f]{6}$/i.test(p.bg) && Array.isArray(p.inks) && p.inks.length >= 2 && p.inks.length <= 8 && p.inks.every((c) => /^#[0-9a-f]{6}$/i.test(c)) && typeof p.name === "string" && p.name.length <= 40;
  if (!okPalette(b.palette)) return "bad palette";
  if (!Array.isArray(x.ops) || x.ops.length > 2000) return "too many changes";
  const num = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  const pts = (p: unknown) => Array.isArray(p) && p.length >= 4 && p.length <= 400 && p.length % 2 === 0 && p.every((v) => num(v, -50, 50));
  for (const op of x.ops) {
    const o = op as Op;
    const ok = (() => {
      switch (o.k) {
        case "drag":
          return pts(o.pts) && num(o.r, 0.01, 5);
        case "path":
          return pts(o.pts) && num(o.r, 0.01, 5) && num(o.s, 0, 1);
        case "swirl":
        case "twist":
          return num(o.x, -50, 50) && num(o.y, -50, 50) && num(o.r, 0.01, 5) && num(o.a, -20, 20);
        case "pinch":
          return num(o.x, -50, 50) && num(o.y, -50, 50) && num(o.r, 0.01, 5) && num(o.s, -1, 3);
        case "ripple":
          return num(o.x, -50, 50) && num(o.y, -50, 50) && num(o.r, 0.01, 5) && num(o.amp, -1, 1) && num(o.wl, 0.01, 2);
        case "jitter":
          return Number.isInteger(o.seed) && num(o.s, 0, 0.5) && num(o.f, 0.1, 20);
        case "reseed":
          return num(o.x, -50, 50) && num(o.y, -50, 50) && num(o.r, 0.01, 10) && Number.isInteger(o.seed);
        case "recolor":
          return typeof o.id === "string" && o.id.length <= 64 && Number.isInteger(o.ink) && o.ink >= -1 && o.ink < 8;
        case "palette":
          return okPalette(o.palette);
        case "param":
          return ["density", "complexity", "variation", "weight"].includes(o.key) && num(o.value, 0, 1);
        case "mirror":
          return ["x", "y", "quad", "kaleido"].includes(o.mode) && (o.n === undefined || (Number.isInteger(o.n) && o.n >= 2 && o.n <= 16)) && (o.at === undefined || num(o.at, -7, 7));
        default:
          return false;
      }
    })();
    if (!ok) return `bad change (${String((o as { k?: unknown }).k)})`;
    if (o.by && (typeof o.by.id !== "string" || typeof o.by.name !== "string" || o.by.name.length > 80)) return "bad contributor";
  }
  return null;
}
