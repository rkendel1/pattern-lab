/**
 * Flow: lines that follow a field. Streams follow smooth noise; spirals follow one to three vortices; waves are layered
 * bands. Streamlines are traced with an even-spacing rule (a line stops when it comes too close to another), which is
 * what makes them read as fluid rather than as scribbles.
 */
import { TAU } from "../geom.js";
import { lerp, type Generator, type GenCtx, type Plan } from "../generator.js";
import type { Element } from "../types.js";

type Field = (x: number, y: number) => number; // direction, radians

function trace(g: GenCtx, field: Field, sep: number, inkAt: (x: number, y: number) => number, widthAt: (x: number, y: number) => number): Element[] {
  const { view } = g;
  const cell = sep * 0.5;
  const grid = new Map<number, number[]>();
  const key = (x: number, y: number) => Math.floor(x / cell) * 73856093 ^ Math.floor(y / cell) * 19349663;
  const tooClose = (x: number, y: number, d: number) => {
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
    const reach = Math.ceil(d / cell);
    for (let j = -reach; j <= reach; j++)
      for (let i = -reach; i <= reach; i++) {
        const pts = grid.get((gx + i) * 73856093 ^ (gy + j) * 19349663);
        if (!pts) continue;
        for (let k = 0; k < pts.length; k += 3) {
          const dx = pts[k]! - x, dy = pts[k + 1]! - y;
          if (dx * dx + dy * dy < d * d) return true;
        }
      }
    return false;
  };
  const add = (x: number, y: number, id: number) => {
    const k = key(x, y);
    let list = grid.get(k);
    if (!list) grid.set(k, (list = []));
    list.push(x, y, id);
  };
  const h = sep * 0.35;
  const m = sep * 2;
  const inside = (x: number, y: number) => x > view.x0 - m && x < view.x1 + m && y > view.y0 - m && y < view.y1 + m;
  const out: Element[] = [];
  const seeds: Array<[number, number]> = [];
  const r = g.global("seeds");
  for (let y = view.y0 - m; y < view.y1 + m; y += sep) for (let x = view.x0 - m; x < view.x1 + m; x += sep) seeds.push([x + r.range(0, sep), y + r.range(0, sep)]);
  // Shuffle deterministically, so lines start all over instead of sweeping from one corner.
  for (let i = seeds.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [seeds[i], seeds[j]] = [seeds[j]!, seeds[i]!];
  }
  let id = 0;
  for (const [sx, sy] of seeds) {
    if (tooClose(sx, sy, sep)) continue;
    const halves: number[][] = [];
    for (const dir of [1, -1]) {
      const line: number[] = [];
      let x = sx, y = sy;
      for (let s = 0; s < 600; s++) {
        const a = field(x, y);
        const nx = x + Math.cos(a) * h * dir, ny = y + Math.sin(a) * h * dir;
        if (!inside(nx, ny) || tooClose(nx, ny, sep * 0.55)) break;
        line.push(nx, ny);
        x = nx;
        y = ny;
      }
      halves.push(line);
    }
    const back: number[] = [];
    for (let i = halves[1]!.length - 2; i >= 0; i -= 2) back.push(halves[1]![i]!, halves[1]![i + 1]!);
    const line = back.concat([sx, sy], halves[0]!);
    if (line.length < 12) continue;
    for (let i = 0; i < line.length; i += 2) add(line[i]!, line[i + 1]!, id);
    const local = g.local(sx, sy, "line", id);
    out.push({ id: `l${id}`, fill: false, paths: [line], ink: (inkAt(sx, sy) + (local.chance(0.15) ? 1 : 0)) % g.inks, w: widthAt(sx, sy) * local.range(0.75, 1.25) });
    id++;
  }
  return out;
}

function waves(g: GenCtx, count: number, amp: number, freq: number): Element[] {
  const { view } = g;
  const out: Element[] = [];
  const n = g.noise("waves", 3);
  const span = view.y1 - view.y0;
  const gap = span / count;
  const step = 0.02;
  const curve = (k: number) => {
    const r = g.local(0, view.y0 + k * gap, "wave", k);
    const phase = r.range(0, TAU), a = amp * r.range(0.6, 1.2), f = freq * r.range(0.8, 1.25);
    const pts: number[] = [];
    for (let x = view.x0 - 0.2; x <= view.x1 + 0.2 + step; x += step) pts.push(x, view.y0 + k * gap + a * Math.sin(x * f + phase) + amp * 0.8 * n(x * 1.3, k * 0.37));
    return pts;
  };
  let prev = curve(-2);
  for (let k = -1; k <= count + 2; k++) {
    const cur = curve(k);
    const ring = prev.slice();
    for (let i = cur.length - 2; i >= 0; i -= 2) ring.push(cur[i]!, cur[i + 1]! + gap * 0.02);
    out.push({ id: `w${k}`, fill: true, paths: [ring], ink: ((k % g.inks) + g.inks) % g.inks });
    prev = cur;
  }
  return out;
}

export const flow: Generator = {
  family: "flow",
  version: 1,
  plan(ctx): Plan {
    const r = ctx.global("flow");
    const { density, complexity, variation, weight } = ctx.params;
    const mode = r.pick(["streams", "streams", "spirals", "waves"] as const);
    const sep = lerp(0.12, 0.032, density);
    const width = (sep: number) => sep * lerp(0.12, 0.6, weight);
    if (mode === "waves") return { mode, period: null, generate: (g) => waves(g, Math.round(lerp(8, 34, density)), lerp(0.04, 0.22, variation), lerp(2, 7, complexity)) };
    if (mode === "spirals") {
      const k = r.int(1, 3);
      const centers = Array.from({ length: k }, () => ({ x: r.range(-0.8, 0.8), y: r.range(-0.8, 0.8), turn: r.sign(), pull: lerp(0.15, 0.7, variation) }));
      return {
        mode,
        period: null,
        generate: (g) => {
          const n = g.noise("spiral", 2);
          const field = (x: number, y: number) => {
            let vx = 0, vy = 0;
            for (const c of centers) {
              const dx = x - c.x, dy = y - c.y, d2 = dx * dx + dy * dy + 0.02;
              const a = Math.atan2(dy, dx) + c.turn * (Math.PI / 2 + c.pull);
              vx += Math.cos(a) / d2;
              vy += Math.sin(a) / d2;
            }
            return Math.atan2(vy, vx) + n(x * 1.5, y * 1.5) * complexity * 0.8;
          };
          const ink = g.noise("spiral-ink");
          return trace(g, field, sep, (x, y) => Math.floor(((ink(x * 0.9, y * 0.9) + 1) / 2) * g.inks * 1.6) % g.inks, () => width(sep));
        },
      };
    }
    const scale = lerp(0.5, 1.8, variation);
    const turns = lerp(0.8, 2.6, complexity);
    const base = r.range(0, TAU);
    return {
      mode,
      period: null,
      generate: (g) => {
        const n = g.noise("streams", 1 + Math.round(complexity * 2));
        const ink = g.noise("streams-ink");
        return trace(g, (x, y) => base + n(x * scale, y * scale) * Math.PI * turns, sep, (x, y) => Math.floor(((ink(x * 0.7, y * 0.7) + 1) / 2) * g.inks * 1.6) % g.inks, () => width(sep));
      },
    };
  },
};
