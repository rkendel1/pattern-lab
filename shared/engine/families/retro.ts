/**
 * Retro: bold, flat, vintage. Rainbow arches in rows; a sunburst; groovy wavy stripes with dots; and pop tiles
 * (quarter circles, half moons, bull's-eyes in squares). Arches and pop tiles repeat exactly.
 */
import { annulusSector, arc, circle, TAU } from "../geom.js";
import { cells, lerp, wrapIndex, type Generator, type GenCtx, type Plan } from "../generator.js";
import type { Element } from "../types.js";

function arches(g: GenCtx, c: number, bands: number, N: number): Element[] {
  const out: Element[] = [];
  const h = c * 0.62;
  for (const cell of cells(g.view, c, h)) {
    const ki = wrapIndex(cell.i, N), kj = wrapIndex(cell.j, N);
    const shift = (cell.j & 1) * (c / 2);
    const cx = cell.x + c / 2 + shift, cy = cell.y + h;
    const r = g.local(cx, cy, "arch", ki, kj);
    const off = r.int(0, g.inks - 1);
    const R = c * 0.5;
    for (let b = 0; b < bands; b++) {
      const r1 = R * (1 - b / bands), r0 = R * (1 - (b + 1) / bands);
      out.push({ id: `a${ki}.${kj}.${b}`, fill: true, paths: [annulusSector(cx, cy, r0 * 1.0001, r1, Math.PI, TAU)], ink: (off + b) % g.inks });
    }
  }
  return out;
}

function sunburst(g: GenCtx, rays: number, rings: number): Element[] {
  const reach = 2 * Math.hypot(Math.max(-g.view.x0, g.view.x1), Math.max(-g.view.y0, g.view.y1));
  const r = g.global("sun");
  const twist = r.range(0, TAU);
  const a: number[][] = [], b: number[][] = [];
  for (let i = 0; i < rays; i++) {
    const a0 = twist + (i / rays) * TAU, a1 = twist + ((i + 1) / rays) * TAU;
    (i % 2 ? a : b).push([0, 0, Math.cos(a0) * reach, Math.sin(a0) * reach, Math.cos(a1) * reach, Math.sin(a1) * reach]);
  }
  const out: Element[] = [
    { id: "raysA", fill: true, paths: a, ink: 1 % g.inks },
    { id: "raysB", fill: true, paths: b, ink: 2 % g.inks },
  ];
  const step = lerp(0.12, 0.07, g.params.weight);
  for (let k = rings; k >= 1; k--) out.push({ id: `sun${k}`, fill: true, paths: [circle(0, 0, 0.12 + k * step, 0)], ink: (k + 2) % g.inks });
  out.push({ id: "core", fill: true, paths: [circle(0, 0, 0.12)], ink: 0 });
  return out;
}

/** Version 2 waves: a seeded phase, a second harmonic and a drift from band to band, so the seed shapes the bands. */
interface Waves {
  phase: number;
  drift: number;
  ratio: number;
  mix: number;
  phase2: number;
}

function groovy(g: GenCtx, count: number, amp: number, angle: number, waves: Waves | null = null): Element[] {
  const { view } = g;
  const reach = Math.hypot(Math.max(-view.x0, view.x1), Math.max(-view.y0, view.y1)) + 0.3;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const rot = (x: number, y: number): [number, number] => [x * ca - y * sa, x * sa + y * ca];
  const gap = (2 * reach) / count;
  const f = (Math.PI * 2) / (gap * lerp(6, 2.5, g.params.complexity));
  const curve = (k: number) => {
    const pts: number[] = [];
    for (let x = -reach; x <= reach + 0.02; x += 0.02) {
      // Version 1 (kept exactly): one sine, the same for every band but a small shift.
      const w = waves
        ? (Math.sin(x * f + waves.phase + k * waves.drift) + waves.mix * Math.sin(x * f * waves.ratio + waves.phase2 - k * waves.drift * 0.7)) / (1 + waves.mix * 0.6)
        : Math.sin(x * f + k * 0.12);
      pts.push(...rot(x, -reach + k * gap + amp * gap * w));
    }
    return pts;
  };
  const out: Element[] = [];
  let prev = curve(0);
  for (let k = 1; k <= count; k++) {
    const cur = curve(k);
    const ring = prev.slice();
    for (let i = cur.length - 2; i >= 0; i -= 2) ring.push(cur[i]!, cur[i + 1]!);
    out.push({ id: `g${k}`, fill: true, paths: [ring], ink: k % g.inks });
    prev = cur;
  }
  if (g.params.variation > 0.4) {
    const dots: number[][] = [];
    for (const cell of cells(view, gap * 2)) {
      const r = g.local(cell.x, cell.y, "dot", cell.i, cell.j);
      if (r.chance(0.3)) dots.push(circle(cell.x + r.range(0, gap * 2), cell.y + r.range(0, gap * 2), gap * r.range(0.15, 0.35)));
    }
    out.push({ id: "dots", fill: true, paths: dots, ink: -1 });
  }
  return out;
}

function pop(g: GenCtx, c: number, N: number): Element[] {
  const out: Element[] = [];
  const motifs = ["quarter", "half", "eye", "diag", "circle"] as const;
  for (const cell of cells(g.view, c)) {
    const ki = wrapIndex(cell.i, N), kj = wrapIndex(cell.j, N);
    const r = g.local(cell.x + c / 2, cell.y + c / 2, "pop", ki, kj);
    const bg = r.int(0, g.inks - 1);
    const fg = (bg + r.int(1, g.inks - 1)) % g.inks;
    const x = cell.x, y = cell.y;
    out.push({ id: `pb${ki}.${kj}`, fill: true, paths: [[x, y, x + c, y, x + c, y + c, x, y + c]], ink: bg });
    const m = r.pick(motifs);
    const rot = r.int(0, 3);
    const corner: [number, number] = [
      [x, y],
      [x + c, y],
      [x + c, y + c],
      [x, y + c],
    ][rot] as [number, number];
    let paths: number[][];
    if (m === "quarter") paths = [arc(corner[0], corner[1], c, (rot * Math.PI) / 2, ((rot + 1) * Math.PI) / 2).concat(corner)];
    else if (m === "half") paths = [arc(x + c / 2, y + c / 2, c / 2, (rot * Math.PI) / 2, (rot * Math.PI) / 2 + Math.PI)];
    else if (m === "eye") paths = [circle(x + c / 2, y + c / 2, c * 0.42), circle(x + c / 2, y + c / 2, c * 0.26), circle(x + c / 2, y + c / 2, c * 0.1)];
    else if (m === "diag") paths = [rot % 2 ? [x, y, x + c, y, x, y + c] : [x + c, y, x + c, y + c, x, y + c]];
    else paths = [circle(x + c / 2, y + c / 2, c * lerp(0.25, 0.45, g.params.weight))];
    if (m === "eye") {
      out.push({ id: `pe${ki}.${kj}.0`, fill: true, paths: [paths[0]!], ink: fg });
      out.push({ id: `pe${ki}.${kj}.1`, fill: true, paths: [paths[1]!], ink: bg });
      out.push({ id: `pe${ki}.${kj}.2`, fill: true, paths: [paths[2]!], ink: fg });
    } else out.push({ id: `pm${ki}.${kj}`, fill: true, paths, ink: fg });
  }
  return out;
}

export const retro: Generator = {
  family: "retro",
  version: 2,
  supports: [1],
  plan(ctx, version): Plan {
    const r = ctx.global("retro");
    const { density, complexity, variation } = ctx.params;
    const mode = r.pick(["arches", "sunburst", "groovy", "pop"] as const);
    if (mode === "arches") {
      const c = lerp(0.8, 0.24, density);
      const N = 4;
      return { mode, period: { px: N * c, py: N * c * 0.62 }, generate: (g) => arches(g, c, 3 + Math.round(complexity * 4), N) };
    }
    if (mode === "sunburst") return { mode, period: null, generate: (g) => sunburst(g, 2 * Math.round(lerp(8, 24, density)), 2 + Math.round(complexity * 4)) };
    if (mode === "groovy") {
      const angle = r.range(-0.6, 0.6);
      // Drawn from their own stream, so version 1's choices (above) are untouched.
      const w = ctx.global("retro", "waves");
      const waves: Waves | null = version >= 2 ? { phase: w.range(0, 2 * Math.PI), drift: w.range(-0.45, 0.45), ratio: w.pick([0.5, 1.5, 2, 2.5]), mix: w.range(0.15, 0.7), phase2: w.range(0, 2 * Math.PI) } : null;
      return { mode, period: null, generate: (g) => groovy(g, Math.round(lerp(8, 26, density)), lerp(0.3, 1.1, variation), angle, waves) };
    }
    const c = lerp(0.6, 0.18, density);
    return { mode, period: { px: 5 * c, py: 5 * c }, generate: (g) => pop(g, c, 5) };
  },
};
