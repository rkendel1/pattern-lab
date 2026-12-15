/**
 * A creation is a recipe, not a picture: which generator (and its version), the seed, the parameters, the palette,
 * and the list of things the person did to it (ops). Rendering the recipe always gives the same artwork, at any size
 * and any page shape, so the phone's preview and a 24 × 36 in print are the same piece.
 *
 * World coordinates: the origin is the centre of the artwork, y points down (as on screen), and the shorter side of
 * the page spans [-1, 1]. A wider page shows more of the pattern; nothing is ever stretched. Op positions use the same
 * coordinates, so a swirl stays where it was put whatever the page shape.
 */

export const FAMILIES = ["geometry", "flow", "nature", "retro", "linework"] as const;
export type Family = (typeof FAMILIES)[number];

/** Every parameter is 0..1, so every gesture and control works the same way on every generator. */
export interface Params {
  /** How many elements: cells, lines, branches. */
  density: number;
  /** How intricate each element is: nesting, octaves, branching depth. */
  complexity: number;
  /** How far elements depart from the regular: jitter, curvature, irregularity. */
  variation: number;
  /** Line and band weight. */
  weight: number;
}
export const PARAM_KEYS = ["density", "complexity", "variation", "weight"] as const;
export type ParamKey = (typeof PARAM_KEYS)[number];

export interface Palette {
  /** A name people can read ("Sunset"). */
  name: string;
  bg: string;
  inks: string[];
}

export interface Base {
  family: Family;
  /** The generator's version: a change that alters output for the same seed bumps it, and old versions stay. */
  generator: number;
  seed: number;
  params: Params;
  palette: Palette;
}

/** Who did an op (a person's id and name), when it was done together with others. */
export interface By {
  id: string;
  name: string;
}

/**
 * Things done to a creation, applied in order. Warps (drag … jitter) move every point of the artwork through a smooth
 * displacement field: they bend the procedural geometry, never pixels, so the result redraws exactly at print size.
 */
export type Op = (
  | { k: "drag"; pts: number[]; r: number }
  | { k: "swirl"; x: number; y: number; r: number; a: number }
  | { k: "pinch"; x: number; y: number; r: number; s: number }
  | { k: "twist"; x: number; y: number; r: number; a: number }
  | { k: "ripple"; x: number; y: number; r: number; amp: number; wl: number }
  | { k: "path"; pts: number[]; r: number; s: number }
  | { k: "jitter"; seed: number; s: number; f: number }
  | { k: "reseed"; x: number; y: number; r: number; seed: number }
  | { k: "recolor"; id: string; ink: number }
  | { k: "palette"; palette: Palette }
  | { k: "param"; key: ParamKey; value: number }
  | { k: "mirror"; mode: "x" | "y" | "quad" | "kaleido"; n?: number; at?: number }
) & { by?: By };

export type OpKind = Op["k"];
export const WARP_KINDS: readonly OpKind[] = ["drag", "swirl", "pinch", "twist", "ripple", "path", "jitter"];

export interface Recipe {
  /** Recipe format version. */
  v: 1;
  base: Base;
  ops: Op[];
}

/** A drawable piece of the artwork. `id` is stable across renders of the same recipe (recolouring targets it). */
export interface Element {
  id: string;
  fill: boolean;
  paths: number[][];
  /** Palette ink index; -1 is the background colour (for cut-outs). */
  ink: number;
  /** Stroke width in world units (strokes only). */
  w?: number;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The page in world units: half its width and height (the shorter half is 1). */
export interface Frame {
  hw: number;
  hh: number;
}

export function frameFor(widthOverHeight: number): Frame {
  return widthOverHeight >= 1 ? { hw: widthOverHeight, hh: 1 } : { hw: 1, hh: 1 / widthOverHeight };
}
