/**
 * Nature: growth and cells. Branches grow recursively (trees from the ground, or coral from the centre) with leaves at
 * their tips; cells are an organic Voronoi (jittered sites, rounded and inset); botanical scatters stems with paired
 * leaves and berries.
 */
import { chaikin, circle, clipHalfPlane, insetPolygon, leaf, TAU } from "../geom.js";
import { cells, lerp, type Generator, type GenCtx, type Plan } from "../generator.js";
import type { Element } from "../types.js";

function branches(g: GenCtx, radial: boolean, depth: number): Element[] {
  const { view } = g;
  const { density, variation, weight } = g.params;
  const strokes = new Map<string, { paths: number[][]; w: number }>();
  const leaves: number[][][] = Array.from({ length: g.inks }, () => []);
  const grow = (tree: number, x: number, y: number, a: number, len: number, d: number, w: number, path: string) => {
    const r = g.local(x, y, "branch", tree, path);
    const bend = r.range(-0.25, 0.25) * variation;
    const mx = x + Math.cos(a + bend) * len * 0.5, my = y + Math.sin(a + bend) * len * 0.5;
    const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
    const key = `b${tree}.${depth - d}`;
    let s = strokes.get(key);
    if (!s) strokes.set(key, (s = { paths: [], w }));
    s.paths.push([x, y, mx, my, ex, ey]);
    if (d <= 0 || len < 0.012) {
      if (!r.chance(0.35 + weight * 0.4)) return;
      const leafInk = 1 + ((tree + r.int(0, g.inks)) % Math.max(1, g.inks - 1));
      const la = a + r.range(-0.6, 0.6);
      const ll = lerp(0.03, 0.07, weight) * r.range(0.7, 1.3);
      leaves[leafInk % g.inks]!.push(leaf(ex, ey, ex + Math.cos(la) * ll, ey + Math.sin(la) * ll, 0.38, 5));
      return;
    }
    const kids = r.chance(0.08 + variation * 0.12) ? 3 : 2;
    const spread = lerp(0.35, 0.75, variation);
    for (let k = 0; k < kids; k++) {
      const t = k / (kids - 1) - 0.5;
      grow(tree, ex, ey, a + t * spread * 2 + r.range(-0.15, 0.15), len * r.range(0.66, 0.8), d - 1, w * 0.72, path + k);
    }
  };
  const gr = g.global("trees");
  if (radial) {
    const arms = 4 + Math.round(density * 5);
    for (let t = 0; t < arms; t++) {
      const a = (t / arms) * TAU + gr.range(-0.1, 0.1);
      grow(t, Math.cos(a) * 0.05, Math.sin(a) * 0.05, a, lerp(0.2, 0.28, gr()), depth, lerp(0.012, 0.03, weight), "r");
    }
  } else {
    const trees = 1 + Math.round(density * 4);
    const width = view.x1 - view.x0;
    for (let t = 0; t < trees; t++) {
      const x = view.x0 + (width * (t + 0.5)) / trees + gr.range(-0.1, 0.1);
      grow(t, x, view.y1 + 0.05, -Math.PI / 2 + gr.range(-0.12, 0.12), lerp(0.5, 0.34, density) * ((view.y1 - view.y0) / 2.4), depth, lerp(0.02, 0.05, weight), "t");
    }
  }
  const out: Element[] = [];
  for (const [id, s] of strokes) out.push({ id, fill: false, paths: s.paths.map((p) => chaikin(p, 2, false)), ink: 0, w: s.w });
  leaves.forEach((paths, ink) => paths.length && out.push({ id: `leaves${ink}`, fill: true, paths, ink }));
  return out;
}

function voronoi(g: GenCtx, c: number): Element[] {
  const { variation, complexity, weight } = g.params;
  const site = (i: number, j: number): [number, number] => {
    const r = g.local((i + 0.5) * c, (j + 0.5) * c, "site", i, j);
    const jit = lerp(0.15, 0.48, variation);
    return [(i + 0.5 + r.range(-jit, jit)) * c, (j + 0.5 + r.range(-jit, jit)) * c];
  };
  const ink = g.noise("cells-ink");
  const out: Element[] = [];
  const byInk: number[][][] = Array.from({ length: g.inks }, () => []);
  const nuclei: number[][] = [];
  for (const cell of cells(g.view, c)) {
    const [sx, sy] = site(cell.i, cell.j);
    let poly = [sx - 2 * c, sy - 2 * c, sx + 2 * c, sy - 2 * c, sx + 2 * c, sy + 2 * c, sx - 2 * c, sy + 2 * c];
    for (let dj = -2; dj <= 2 && poly.length; dj++)
      for (let di = -2; di <= 2 && poly.length; di++) {
        if (!di && !dj) continue;
        const [ox, oy] = site(cell.i + di, cell.j + dj);
        const nx = ox - sx, ny = oy - sy;
        const cc = (nx * (ox + sx)) / 2 + (ny * (oy + sy)) / 2;
        poly = clipHalfPlane(poly, true, nx, ny, cc)[0] ?? [];
      }
    if (poly.length < 6) continue;
    const gap = lerp(0.92, 0.7, weight);
    const shape = chaikin(insetPolygon(poly, sx, sy, gap), 3, true);
    const r = g.local(sx, sy, "cell", cell.i, cell.j);
    const k = Math.min(g.inks - 1, Math.floor(((ink(sx * 1.2, sy * 1.2) + 1) / 2) * g.inks + r.range(-0.6, 0.6)));
    byInk[Math.max(0, k)]!.push(shape);
    if (r.chance(complexity * 0.8)) nuclei.push(circle(sx, sy, c * r.range(0.08, 0.16)));
  }
  byInk.forEach((paths, k) => paths.length && out.push({ id: `cells${k}`, fill: true, paths, ink: k }));
  if (nuclei.length) out.push({ id: "nuclei", fill: true, paths: nuclei, ink: -1 });
  return out;
}

function botanical(g: GenCtx, c: number): Element[] {
  const { complexity, variation, weight } = g.params;
  const stems: number[][] = [];
  const leavesByInk: number[][][] = Array.from({ length: g.inks }, () => []);
  const berries: number[][] = [];
  for (const cell of cells(g.view, c)) {
    const r = g.local(cell.x + c / 2, cell.y + c / 2, "sprig", cell.i, cell.j);
    const x = cell.x + r.range(0, c), y = cell.y + r.range(0, c);
    const a = r.range(0, TAU);
    const len = c * r.range(0.7, 1.2);
    const bend = r.range(-1, 1) * lerp(0.2, 1.2, variation);
    const stem: number[] = [];
    const n = 12;
    for (let i = 0; i <= n; i++) {
      const t = i / n, aa = a + bend * t;
      const px = i ? stem[stem.length - 2]! + (Math.cos(aa) * len) / n : x;
      const py = i ? stem[stem.length - 1]! + (Math.sin(aa) * len) / n : y;
      stem.push(px, py);
    }
    stems.push(stem);
    const pairs = 2 + Math.round(complexity * 4);
    const ink = 1 + r.int(0, Math.max(0, g.inks - 2));
    for (let p = 1; p <= pairs; p++) {
      const i = Math.round((p / (pairs + 1)) * n);
      const sx = stem[i * 2]!, sy = stem[i * 2 + 1]!;
      const ta = a + bend * (i / n);
      const ll = c * lerp(0.18, 0.32, weight) * (1 - (p / (pairs + 2)) * 0.5);
      for (const side of [1, -1]) {
        const la = ta + side * r.range(0.5, 0.9);
        leavesByInk[ink % g.inks]!.push(leaf(sx, sy, sx + Math.cos(la) * ll, sy + Math.sin(la) * ll, 0.32));
      }
    }
    if (r.chance(0.4)) {
      const ex = stem[n * 2]!, ey = stem[n * 2 + 1]!;
      for (let b = 0; b < 3; b++) berries.push(circle(ex + r.range(-0.03, 0.03) * c * 3, ey + r.range(-0.03, 0.03) * c * 3, c * 0.05));
    }
  }
  const out: Element[] = [{ id: "stems", fill: false, paths: stems, ink: 0, w: c * lerp(0.012, 0.03, weight) }];
  leavesByInk.forEach((paths, k) => paths.length && out.push({ id: `bl${k}`, fill: true, paths, ink: k }));
  if (berries.length) out.push({ id: "berries", fill: true, paths: berries, ink: (g.inks - 1) % g.inks });
  return out;
}

export const nature: Generator = {
  family: "nature",
  version: 1,
  plan(ctx): Plan {
    const r = ctx.global("nature");
    const { density, complexity } = ctx.params;
    const mode = r.pick(["branches", "coral", "cells", "botanical"] as const);
    if (mode === "branches" || mode === "coral") return { mode, period: null, generate: (g) => branches(g, mode === "coral", (mode === "coral" ? 5 : 6) + Math.round(complexity * 3)) };
    if (mode === "cells") return { mode, period: null, generate: (g) => voronoi(g, lerp(0.34, 0.08, density)) };
    return { mode, period: null, generate: (g) => botanical(g, lerp(0.5, 0.17, density)) };
  },
};
