/**
 * Linework: contour lines of a noise landscape (marching squares), an over-under weave, moiré from two sets of
 * concentric circles, and cross-hatched cells. Contours, weave and hatch repeat exactly.
 */
import { circle } from "../geom.js";
import { cells, lerp, wrapIndex, type Generator, type GenCtx, type Plan } from "../generator.js";
import type { Element } from "../types.js";

function contours(g: GenCtx, period: number, lattice: number, levels: number, res: number, octaves: number): Element[] {
  const n = g.noise("contours", octaves, { x: lattice, y: lattice });
  const f = lattice / period;
  const field = (x: number, y: number) => n(x * f, y * f);
  const h = period / res; // grid aligned to the period, so the lines repeat exactly
  const { view } = g;
  const i0 = Math.floor(view.x0 / h) - 1, i1 = Math.ceil(view.x1 / h) + 1;
  const j0 = Math.floor(view.y0 / h) - 1, j1 = Math.ceil(view.y1 / h) + 1;
  const W = i1 - i0 + 1;
  const v = new Float64Array(W * (j1 - j0 + 1));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) v[(j - j0) * W + (i - i0)] = field(i * h, j * h);
  const out: Element[] = [];
  const w = (period / 160) * lerp(0.35, 1.2, g.params.weight);
  for (let l = 0; l < levels; l++) {
    const t = -0.75 + (1.5 * (l + 0.5)) / levels;
    const segs: number[][] = [];
    for (let j = j0; j < j1; j++)
      for (let i = i0; i < i1; i++) {
        const a = v[(j - j0) * W + (i - i0)]!, b = v[(j - j0) * W + (i - i0 + 1)]!, c = v[(j - j0 + 1) * W + (i - i0 + 1)]!, d = v[(j - j0 + 1) * W + (i - i0)]!;
        const x = i * h, y = j * h;
        const pts: number[] = [];
        const edge = (va: number, vb: number, ax: number, ay: number, bx: number, by: number) => {
          if (va < t !== vb < t) {
            const s = (t - va) / (vb - va);
            pts.push(ax + (bx - ax) * s, ay + (by - ay) * s);
          }
        };
        edge(a, b, x, y, x + h, y);
        edge(b, c, x + h, y, x + h, y + h);
        edge(c, d, x + h, y + h, x, y + h);
        edge(d, a, x, y + h, x, y);
        if (pts.length === 4) segs.push(pts);
        else if (pts.length === 8) segs.push(pts.slice(0, 4), pts.slice(4));
      }
    if (segs.length) out.push({ id: `c${l}`, fill: false, paths: joinSegments(segs, h * 0.01), ink: l % g.inks, w: l % 5 === 4 ? w * 2.2 : w });
  }
  return out;
}

/** Joins two-point segments that share end points into polylines (marching squares gives them unordered). */
function joinSegments(segs: number[][], eps: number): number[][] {
  const key = (x: number, y: number) => `${Math.round(x / eps)},${Math.round(y / eps)}`;
  const ends = new Map<string, number[]>();
  segs.forEach((s, i) => {
    for (const e of [0, 2]) {
      const k = key(s[e]!, s[e + 1]!);
      const list = ends.get(k);
      list ? list.push(i) : ends.set(k, [i]);
    }
  });
  const used = new Uint8Array(segs.length);
  const lines: number[][] = [];
  const extend = (line: number[], atEnd: boolean) => {
    for (;;) {
      const x = atEnd ? line[line.length - 2]! : line[0]!, y = atEnd ? line[line.length - 1]! : line[1]!;
      const next = ends.get(key(x, y))?.find((i) => !used[i]);
      if (next === undefined) return;
      used[next] = 1;
      const s = segs[next]!;
      const sameStart = key(s[0]!, s[1]!) === key(x, y);
      const [px, py] = sameStart ? [s[2]!, s[3]!] : [s[0]!, s[1]!];
      if (atEnd) line.push(px, py);
      else line.unshift(px, py);
    }
  };
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const line = segs[i]!.slice();
    extend(line, true);
    extend(line, false);
    lines.push(line);
  }
  return lines;
}

function weave(g: GenCtx, s: number, strands: number, twill: boolean, N: number): Element[] {
  const out: Element[] = [];
  const band = s * 0.86;
  const w = (band / (strands * 2)) * lerp(0.6, 1.3, g.params.weight);
  const offs = Array.from({ length: strands }, (_, k) => -band / 2 + (band * (k + 0.5)) / strands);
  const { view } = g;
  const over = (i: number, j: number) => (twill ? wrapIndex(i + j, 3) !== 0 : (i + j) % 2 === 0);
  const hLines: number[][][] = Array.from({ length: g.inks }, () => []);
  const vLines: number[][][] = Array.from({ length: g.inks }, () => []);
  const patches: number[][] = [];
  const inkOf = (k: number, dir: number) => g.local(k * s, dir, "thread", wrapIndex(k, N), dir).int(0, g.inks - 1);
  const j0 = Math.floor(view.y0 / s) - 1, j1 = Math.ceil(view.y1 / s) + 1;
  const i0 = Math.floor(view.x0 / s) - 1, i1 = Math.ceil(view.x1 / s) + 1;
  // Weft (horizontal) threads, whole.
  for (let j = j0; j <= j1; j++) {
    const ink = inkOf(wrapIndex(j, N), 0);
    for (const o of offs) hLines[ink]!.push([i0 * s, j * s + o, i1 * s, j * s + o]);
  }
  // Warp (vertical) threads, crossing over (a background patch hides the weft) or under (a gap) at each crossing.
  for (let i = i0; i <= i1; i++) {
    const ink = inkOf(wrapIndex(i, N), 1);
    for (let j = j0; j <= j1; j++) {
      const x = i * s, y = j * s;
      if (over(wrapIndex(i, N), wrapIndex(j, N))) {
        patches.push([x - band / 2, y - band / 2, x + band / 2, y - band / 2, x + band / 2, y + band / 2, x - band / 2, y + band / 2]);
        for (const o of offs) vLines[ink]!.push([x + o, y - s / 2, x + o, y + s / 2]);
      } else for (const o of offs) vLines[ink]!.push([x + o, y - s / 2, x + o, y - band / 2], [x + o, y + band / 2, x + o, y + s / 2]);
    }
  }
  hLines.forEach((paths, k) => paths.length && out.push({ id: `h${k}`, fill: false, paths, ink: k, w }));
  out.push({ id: "patches", fill: true, paths: patches, ink: -1 });
  vLines.forEach((paths, k) => paths.length && out.push({ id: `v${k}`, fill: false, paths, ink: k, w }));
  return out;
}

function moire(g: GenCtx, gap: number, offset: number): Element[] {
  const reach = Math.hypot(Math.max(-g.view.x0, g.view.x1), Math.max(-g.view.y0, g.view.y1)) + offset;
  const r = g.global("moire");
  const a = r.range(0, Math.PI);
  const w = gap * lerp(0.18, 0.45, g.params.weight);
  const ring = (cx: number, cy: number) => {
    const paths: number[][] = [];
    for (let k = 1; k * gap < reach + offset; k++) {
      const c = circle(cx, cy, k * gap, Math.min(360, Math.max(24, Math.round(k * 6))));
      paths.push(c.concat(c.slice(0, 2)));
    }
    return paths;
  };
  return [
    { id: "m0", fill: false, paths: ring((Math.cos(a) * offset) / 2, (Math.sin(a) * offset) / 2), ink: 0, w },
    { id: "m1", fill: false, paths: ring((-Math.cos(a) * offset) / 2, (-Math.sin(a) * offset) / 2), ink: 1 % g.inks, w },
  ];
}

function hatch(g: GenCtx, c: number, spacing: number, N: number): Element[] {
  const byInk: number[][][] = Array.from({ length: g.inks }, () => []);
  const angles = [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4];
  for (const cell of cells(g.view, c)) {
    const ki = wrapIndex(cell.i, N), kj = wrapIndex(cell.j, N);
    const r = g.local(cell.x + c / 2, cell.y + c / 2, "hatch", ki, kj);
    const a = r.pick(angles);
    const ink = r.int(0, g.inks - 1);
    const dx = Math.cos(a), dy = Math.sin(a);
    const cx = cell.x + c / 2, cy = cell.y + c / 2;
    // Lines across the cell, clipped to it: each line is offset `t` along the normal.
    for (let t = -c; t <= c; t += spacing) {
      const px = cx - dy * t, py = cy + dx * t;
      const seg = clipLineToCell(px, py, dx, dy, cell.x + c * 0.06, cell.y + c * 0.06, cell.x + c * 0.94, cell.y + c * 0.94);
      if (seg) byInk[ink]!.push(seg);
    }
  }
  return byInk.flatMap((paths, k) => (paths.length ? [{ id: `hx${k}`, fill: false, paths, ink: k, w: spacing * lerp(0.15, 0.5, g.params.weight) }] : []));
}

function clipLineToCell(px: number, py: number, dx: number, dy: number, x0: number, y0: number, x1: number, y1: number): number[] | null {
  let t0 = -Infinity, t1 = Infinity;
  for (const [p, d, lo, hi] of [
    [px, dx, x0, x1],
    [py, dy, y0, y1],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (p < lo || p > hi) return null;
      continue;
    }
    let a = (lo - p) / d, b = (hi - p) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
  }
  return t1 > t0 ? [px + dx * t0, py + dy * t0, px + dx * t1, py + dy * t1] : null;
}

export const linework: Generator = {
  family: "linework",
  version: 1,
  plan(ctx): Plan {
    const r = ctx.global("linework");
    const { density, complexity, variation } = ctx.params;
    const mode = r.pick(["contours", "contours", "weave", "moire", "hatch"] as const);
    if (mode === "contours") {
      const period = lerp(3.2, 1.6, variation);
      const lattice = Math.round(lerp(2, 4, variation));
      return { mode, period: { px: period, py: period }, generate: (g) => contours(g, period, lattice, Math.round(lerp(12, 34, density)), 160, 1 + Math.round(complexity * 2)) };
    }
    if (mode === "weave") {
      const s = lerp(0.4, 0.12, density);
      return { mode, period: { px: 6 * s, py: 6 * s }, generate: (g) => weave(g, s, 2 + Math.round(complexity * 4), r.chance(0.5), 6) };
    }
    if (mode === "moire") return { mode, period: null, generate: (g) => moire(g, lerp(0.05, 0.022, density), lerp(0.1, 0.7, variation)) };
    const c = lerp(0.5, 0.14, density);
    return { mode, period: { px: 6 * c, py: 6 * c }, generate: (g) => hatch(g, c, c / lerp(6, 16, complexity), 6) };
  },
};
