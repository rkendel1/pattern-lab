/// <reference types="node" />
/**
 * Recipe → PNG at any size: the shared engine builds the artwork for exactly this page shape (shared/engine/recipe.ts),
 * and the shared print rasteriser (@feltdb/raster) draws it strip by strip. Used for exports and for print files. The
 * same recipe and size always give the same bytes.
 */
import { createHash } from "node:crypto";
import { renderPng } from "@feltdb/raster";
import { build, tileable } from "../../shared/engine/recipe.js";
import { toScene } from "../../shared/engine/scene.js";
import { frameFor, type Recipe } from "../../shared/engine/types.js";

export interface Rendered {
  bytes: Buffer;
  widthPx: number;
  heightPx: number;
  sha256: string;
  ms: number;
  points: number;
}

/** Curves are flattened finer for big pages: about one point per 1.5 px of the shorter side. */
const segFor = (shortPx: number) => Math.max(0.0015, Math.min(0.02, 3 / shortPx));

export async function renderRecipe(recipe: Recipe, widthPx: number, heightPx: number, opts: { tile?: boolean; ppi?: number; scale?: number } = {}): Promise<Rendered> {
  const t0 = performance.now();
  let w = widthPx, h = heightPx;
  let built;
  if (opts.tile) {
    const period = tileable(recipe);
    if (!period) throw new RangeError("This creation does not repeat, so it has no seamless tile.");
    h = Math.round((w * period.py) / period.px);
    built = build(recipe, frameFor(1), { tile: true, maxSeg: segFor(Math.min(w, h)) });
  } else {
    // `scale` > 1 shows more of the pattern (more repeats) on the same page; it never stretches anything.
    const f = frameFor(w / h), k = Math.max(0.5, Math.min(4, opts.scale ?? 1));
    built = build(recipe, { hw: f.hw * k, hh: f.hh * k }, { maxSeg: segFor(Math.min(w, h)) * k });
  }
  const scene = toScene(built, w, h, { cull: true });
  const png = await renderPng(scene, opts.ppi ? { ppi: opts.ppi } : {});
  const bytes = png.buffer!;
  return { bytes, widthPx: w, heightPx: h, sha256: createHash("sha256").update(bytes).digest("hex"), ms: Math.round(performance.now() - t0), points: scene.points };
}
