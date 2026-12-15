/**
 * Geometry: repeating shapes, nested and rotated; Truchet arcs that join into rivers; radial mandalas; triangle
 * tessellations. Lattice modes repeat exactly (every random choice is keyed by the cell index modulo the period).
 */
import { annulusSector, arc, circle, leaf, polygon, TAU } from "../geom.js";
import { cells, lerp, wrapIndex, type Generator, type GenCtx, type Plan } from "../generator.js";
import type { Element } from "../types.js";

const N = 6; // lattice repeat, in cells

function nested(g: GenCtx, c: number, sides: number, levels: number, twist: number, outline: boolean): Element[] {
  const out: Element[] = [];
  const { weight } = g.params;
  for (const cell of cells(g.view, c)) {
    const ki = wrapIndex(cell.i, N), kj = wrapIndex(cell.j, N);
    const cx = cell.x + c / 2, cy = cell.y + c / 2;
    const r = g.local(cx, cy, "nested", ki, kj);
    const off = r.int(0, g.inks - 1);
    const dir = (cell.i + cell.j) % 2 === 0 ? 1 : -1;
    const spin = r.range(-0.15, 0.15);
    const R = (c / 2) * (sides === 4 ? Math.SQRT2 : 1.08);
    for (let l = 0; l < levels; l++) {
      const f = 1 - l / (levels + 0.35);
      const rot = (sides === 4 ? Math.PI / 4 : -Math.PI / 2) + dir * twist * l + spin * l;
      const p = polygon(cx, cy, R * f * (sides === 4 ? 1 : 0.98), sides, rot);
      const ink = (off + l) % g.inks;
      out.push(outline ? { id: `n${ki}.${kj}.${l}`, fill: false, paths: [p.concat(p.slice(0, 2))], ink, w: c * lerp(0.01, 0.05, weight) } : { id: `n${ki}.${kj}.${l}`, fill: true, paths: [p], ink });
    }
  }
  return out;
}

function truchet(g: GenCtx, c: number, bands: number): Element[] {
  const out: Element[] = [];
  const w = (c / (2 * bands + 1)) * lerp(0.35, 0.95, g.params.weight);
  // Background tiles in two inks under the arcs, so the rivers read as ribbons.
  for (const cell of cells(g.view, c)) {
    const ki = wrapIndex(cell.i, 8), kj = wrapIndex(cell.j, 8);
    const r = g.local(cell.x + c / 2, cell.y + c / 2, "truchet", ki, kj);
    const flip = r.chance(0.5);
    const shade = r.chance(g.params.variation * 0.6);
    if (shade) out.push({ id: `tb${ki}.${kj}`, fill: true, paths: [[cell.x, cell.y, cell.x + c, cell.y, cell.x + c, cell.y + c, cell.x, cell.y + c]], ink: (g.inks - 1) % g.inks });
    const corners: Array<[number, number, number]> = flip
      ? [
          [cell.x, cell.y, 0],
          [cell.x + c, cell.y + c, Math.PI],
        ]
      : [
          [cell.x + c, cell.y, Math.PI / 2],
          [cell.x, cell.y + c, -Math.PI / 2],
        ];
    corners.forEach(([x, y, a0], side) => {
      for (let b = 0; b < bands; b++) {
        const rr = (c / 2) * ((b + 1) / (bands + 1)) * 2;
        if (rr >= c) continue;
        out.push({ id: `ta${ki}.${kj}.${side}.${b}`, fill: false, paths: [arc(x, y, rr, a0, a0 + Math.PI / 2, 0.08)], ink: b % Math.max(1, g.inks - 1), w });
      }
    });
  }
  return out;
}

function mandala(g: GenCtx, rings: number): Element[] {
  const out: Element[] = [];
  const reach = Math.hypot(Math.max(-g.view.x0, g.view.x1), Math.max(-g.view.y0, g.view.y1));
  const step = lerp(0.22, 0.1, g.params.density);
  const total = Math.ceil(reach / step) + 1;
  const base = g.global("mandala");
  // Concentric background discs, largest first.
  for (let k = total; k >= 1; k--) out.push({ id: `md${k}`, fill: true, paths: [circle(0, 0, k * step, 0)], ink: k % 2 === 0 ? -1 : (k * 3) % g.inks });
  const shapes = ["petal", "dot", "diamond", "tear", "arcs"] as const;
  for (let k = 1; k <= Math.min(total, rings + 6); k++) {
    const r = g.local(0, 0, "ring", k);
    const shape = r.pick(shapes);
    const radius = k * step - step / 2;
    const n = Math.max(6, Math.round(((TAU * radius) / step) * r.pick([1, 1.5, 2])) & ~1);
    const ink = r.int(0, g.inks - 1);
    const rot = base.range(0, TAU);
    const pieces: number[][] = [];
    for (let i = 0; i < n; i++) {
      const a = rot + (i / n) * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      const x = ca * radius, y = sa * radius;
      if (shape === "petal") pieces.push(leaf(ca * (radius - step * 0.42), sa * (radius - step * 0.42), ca * (radius + step * 0.42), sa * (radius + step * 0.42), 0.32));
      else if (shape === "dot") pieces.push(circle(x, y, Math.min(step * 0.3, (Math.PI * radius) / n) * lerp(0.6, 1, g.params.weight)));
      else if (shape === "diamond") pieces.push(polygon(x, y, step * 0.4, 4, a));
      else if (shape === "tear") pieces.push(leaf(ca * (radius - step * 0.45), sa * (radius - step * 0.45), ca * (radius + step * 0.3), sa * (radius + step * 0.3), 0.45));
      else pieces.push(annulusSector(0, 0, radius - step * 0.18, radius + step * 0.18, a, a + (TAU / n) * 0.55));
    }
    out.push({ id: `mr${k}`, fill: true, paths: pieces, ink });
  }
  out.push({ id: "mc", fill: true, paths: [circle(0, 0, step * 0.45)], ink: 0 });
  return out;
}

function tessellation(g: GenCtx, c: number, inset: number): Element[] {
  const out: Element[] = [];
  const h = (c * Math.sqrt(3)) / 2;
  const rows = 2 * Math.round(N / 2);
  const j0 = Math.floor(g.view.y0 / h) - 1, j1 = Math.ceil(g.view.y1 / h) + 1;
  for (let j = j0; j <= j1; j++) {
    const shift = (j & 1) * (c / 2);
    const i0 = Math.floor((g.view.x0 - shift) / c) - 1, i1 = Math.ceil((g.view.x1 - shift) / c) + 1;
    for (let i = i0; i <= i1; i++) {
      for (const up of [true, false]) {
        const x = i * c + shift, y = j * h;
        const tri = up ? [x, y + h, x + c / 2, y, x + c, y + h] : [x + c / 2, y, x + c * 1.5, y, x + c, y + h];
        const cx = (tri[0]! + tri[2]! + tri[4]!) / 3, cy = (tri[1]! + tri[3]! + tri[5]!) / 3;
        const ki = wrapIndex(i, N), kj = wrapIndex(j, rows);
        const r = g.local(cx, cy, "tri", ki, kj, up ? 1 : 0);
        const ink = r.int(0, g.inks - 1);
        out.push({ id: `tr${ki}.${kj}.${up ? 1 : 0}`, fill: true, paths: [tri], ink });
        if (r.chance(inset)) {
          const f = r.pick([0.55, 0.4]);
          const inner = tri.map((v, k) => (k % 2 === 0 ? cx + (v - cx) * f : cy + (v - cy) * f));
          out.push({ id: `ti${ki}.${kj}.${up ? 1 : 0}`, fill: true, paths: [inner], ink: (ink + r.int(1, g.inks - 1)) % g.inks });
        }
      }
    }
  }
  return out;
}

export const geometry: Generator = {
  family: "geometry",
  version: 1,
  plan(ctx): Plan {
    const r = ctx.global("geometry");
    const { density, complexity, variation, weight } = ctx.params;
    const mode = r.pick(["nested", "truchet", "mandala", "tessellation"] as const);
    if (mode === "nested") {
      const c = lerp(0.75, 0.2, density);
      const sides = r.pick([4, 4, 6, 8, 3]);
      const levels = 2 + Math.round(complexity * 5);
      return { mode, period: { px: N * c, py: N * c }, generate: (g) => nested(g, c, sides, levels, variation * 0.5, weight < 0.3) };
    }
    if (mode === "truchet") {
      const c = lerp(0.55, 0.14, density);
      return { mode, period: { px: 8 * c, py: 8 * c }, generate: (g) => truchet(g, c, 1 + Math.round(complexity * 3)) };
    }
    if (mode === "mandala") return { mode, period: null, generate: (g) => mandala(g, 2 + Math.round(complexity * 6)) };
    const c = lerp(0.6, 0.16, density);
    const rows = 2 * Math.round(N / 2);
    return { mode, period: { px: N * c, py: rows * ((c * Math.sqrt(3)) / 2) }, generate: (g) => tessellation(g, c, complexity) };
  },
};
