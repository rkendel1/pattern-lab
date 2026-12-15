/**
 * The contract every pattern family implements. A family looks at the creation's global randomness and parameters,
 * chooses how it will draw (its mode), says whether that drawing repeats exactly (and with what period), and then
 * draws the elements that cover a given area of the plane.
 *
 * Randomness is handed out by place: `local(x, y, …key)` is seeded by the creation's seed, the key, and every
 * "randomize this area" op whose circle contains (x, y). Re-rolling an area therefore changes only what is drawn there.
 * In a repeating pattern the area test uses the nearest repeat, so a re-rolled area repeats too.
 */
import { fbm, gradientNoise, type Noise } from "./noise.js";
import { hash32, rand, type Rand } from "./rng.js";
import type { Box, Element, Family, Params } from "./types.js";

export interface Period {
  px: number;
  py: number;
}

export interface GlobalCtx {
  params: Params;
  inks: number;
  /** Randomness for whole-artwork choices (never changed by re-rolling an area). */
  global(...key: Array<string | number>): Rand;
}

export interface GenCtx extends GlobalCtx {
  view: Box;
  period: Period | null;
  local(x: number, y: number, ...key: Array<string | number>): Rand;
  /** Seeded noise; with `period` (lattice cells) it repeats. */
  noise(key: string, octaves?: number, period?: { x: number; y: number }): Noise;
}

export interface Plan {
  /** Which of the family's drawings this creation uses (shown to nobody; recorded for tests and evidence). */
  mode: string;
  /** Set when the drawing repeats exactly (a true seamless tile is possible). */
  period: Period | null;
  generate(ctx: GenCtx): Element[];
}

export interface Generator {
  family: Family;
  /** The version new creations get. */
  version: number;
  /** Older versions this generator still draws exactly as they were, so saved creations never change. */
  supports?: readonly number[];
  plan(ctx: GlobalCtx, version: number): Plan;
}

export const drawsVersion = (g: Generator, v: number): boolean => v === g.version || (g.supports?.includes(v) ?? false);

export interface Reseed {
  x: number;
  y: number;
  r: number;
  seed: number;
}

export function globalCtx(seed: number, params: Params, inks: number): GlobalCtx {
  return { params, inks, global: (...key) => rand(hash32(seed, "global", ...key)) };
}

export function genCtx(seed: number, g: GlobalCtx, view: Box, period: Period | null, reseeds: readonly Reseed[]): GenCtx {
  const near = (x: number, y: number, r: Reseed) => {
    let dx = x - r.x, dy = y - r.y;
    if (period) (dx -= period.px * Math.round(dx / period.px)), (dy -= period.py * Math.round(dy / period.py));
    return dx * dx + dy * dy <= r.r * r.r;
  };
  return {
    ...g,
    view,
    period,
    local(x, y, ...key) {
      let h = hash32(seed, "local", ...key);
      for (const r of reseeds) if (near(x, y, r)) h = hash32(h, r.seed);
      return rand(h);
    },
    noise(key, octaves = 1, p) {
      const n = gradientNoise(hash32(seed, "noise", key), p);
      return octaves > 1 ? fbm(n, octaves) : n;
    },
  };
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
export const wrapIndex = (i: number, n: number) => ((i % n) + n) % n;

/** Lattice cells of size (cw, ch) that touch the box, with one cell to spare on every side. */
export function* cells(view: Box, cw: number, ch = cw): IterableIterator<{ i: number; j: number; x: number; y: number }> {
  const i0 = Math.floor(view.x0 / cw) - 1, i1 = Math.ceil(view.x1 / cw) + 1;
  const j0 = Math.floor(view.y0 / ch) - 1, j1 = Math.ceil(view.y1 / ch) + 1;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) yield { i, j, x: i * cw, y: j * ch };
}

/** A cell size that fits a whole number of times into the period, close to `size`. */
export function fitCell(period: number, size: number): number {
  return period / Math.max(1, Math.round(period / size));
}
