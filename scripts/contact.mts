/**
 * Contact sheets: every family × several seeds (and, with --ops, the same with gestures applied), rendered through the
 * print path (shared engine → @feltdb/raster). Writes docs/samples/contact-<family>.png.
 *   node --import tsx scripts/contact.mts [--ops] [--out dir]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { rasterize } from "@feltdb/raster";
import { PNG } from "pngjs";
import { build } from "../shared/engine/recipe.ts";
import { toScene } from "../shared/engine/scene.ts";
import { surprise, actionOp } from "../shared/engine/surprise.ts";
import { FAMILIES, type Recipe } from "../shared/engine/types.ts";

const withOps = process.argv.includes("--ops");
const outDir = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1]! : "docs/samples";
mkdirSync(outDir, { recursive: true });
const cell = 420, cols = 4, rows = 2, gap = 12;
const W = cols * (cell + gap) + gap, H = rows * (cell + gap) + gap;
for (const family of FAMILIES) {
  const png = new PNG({ width: W, height: H });
  png.data.fill(255);
  const modes: string[] = [];
  let ms = 0;
  for (let k = 0; k < cols * rows; k++) {
    let recipe: Recipe = surprise(1000 + k * 7919, { family });
    if (withOps) recipe = { ...recipe, ops: [{ k: "swirl", x: -0.2, y: 0.1, r: 0.6, a: 3 }, actionOp("ripple", recipe, k)] };
    const t0 = performance.now();
    const built = build(recipe, { hw: 1, hh: 1 });
    const scene = toScene(built, cell, cell, { cull: true });
    ms += performance.now() - t0;
    modes.push(`${built.mode}:${scene.points}`);
    const ox = gap + (k % cols) * (cell + gap), oy = gap + Math.floor(k / cols) * (cell + gap);
    rasterize(scene, (rgb, y0, n) => {
      for (let y = 0; y < n; y++)
        for (let x = 0; x < cell; x++) {
          const s = (y * cell + x) * 3, d = ((oy + y0 + y) * W + ox + x) * 4;
          png.data[d] = rgb[s]!;
          png.data[d + 1] = rgb[s + 1]!;
          png.data[d + 2] = rgb[s + 2]!;
        }
    });
  }
  writeFileSync(`${outDir}/contact-${family}${withOps ? "-ops" : ""}.png`, PNG.sync.write(png));
  console.log(family, `${(ms / (cols * rows)).toFixed(0)} ms/build+scene`, modes.join(" "));
}
