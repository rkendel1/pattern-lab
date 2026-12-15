/**
 * Gestures as smooth displacement fields. Each warp op moves every point of the artwork's geometry, by an amount that
 * falls off with distance (a Gaussian of radius r, cut at 3r), so the effect is local, continuous and redrawable at any
 * resolution. In a repeating (tile) render, distances are measured to the nearest repeat, so the warp repeats too.
 *
 * Every warp is kept invertible-looking (no fold-overs) by clamping its strength: see the limits on each.
 */
import { clipHalfPlane, TAU } from "./geom.js";
import { gradientNoise } from "./noise.js";
import type { Period } from "./generator.js";
import { hash32 } from "./rng.js";
import type { Element, Op } from "./types.js";

type Warp = Extract<Op, { k: "drag" | "swirl" | "pinch" | "twist" | "ripple" | "path" | "jitter" }>;
type PointFn = (x: number, y: number, out: [number, number]) => void;

const CUT = 3;

/** The limits that keep each warp free of fold-overs (see the derivations in docs/engine.md). */
export function clampWarp<T extends Op>(op: T): T {
  const o = { ...op } as Op;
  switch (o.k) {
    case "pinch":
      o.s = Math.max(-0.85, Math.min(2, o.s));
      break;
    case "ripple":
      o.amp = Math.max(-o.wl / 7, Math.min(o.wl / 7, o.amp));
      break;
    case "path":
      o.s = Math.max(0, Math.min(0.85, o.s));
      break;
    case "jitter":
      o.s = Math.max(0, Math.min(0.2, o.s));
      break;
    case "swirl":
    case "twist":
      o.a = Math.max(-4 * Math.PI, Math.min(4 * Math.PI, o.a));
      break;
  }
  if ("r" in o) o.r = Math.max(0.02, Math.min(4, o.r));
  return o as T;
}

function pointFn(op: Warp, period: Period | null): { fn: PointFn; reach: { x0: number; y0: number; x1: number; y1: number } | null } {
  const wrap = (d: number, p: number | undefined) => (p ? d - p * Math.round(d / p) : d);
  const rel = (x: number, y: number, cx: number, cy: number): [number, number] => [wrap(x - cx, period?.px), wrap(y - cy, period?.py)];
  const around = (cx: number, cy: number, r: number) => (period ? null : { x0: cx - CUT * r, y0: cy - CUT * r, x1: cx + CUT * r, y1: cy + CUT * r });
  switch (op.k) {
    case "swirl":
    case "twist": {
      const { x: cx, y: cy, r, a } = op;
      const r2 = r * r;
      return {
        reach: around(cx, cy, r),
        fn: (x, y, out) => {
          const [dx, dy] = rel(x, y, cx, cy);
          const d2 = dx * dx + dy * dy;
          if (d2 > CUT * CUT * r2) return void ((out[0] = x), (out[1] = y));
          let t: number;
          if (op.k === "swirl") t = a * Math.exp(-d2 / r2);
          else {
            const d = Math.sqrt(d2) / r;
            t = d < 0.5 ? a : d > 1.5 ? 0 : a * (1 - smooth((d - 0.5) / 1));
          }
          const c = Math.cos(t), s = Math.sin(t);
          out[0] = x - dx + dx * c - dy * s;
          out[1] = y - dy + dx * s + dy * c;
        },
      };
    }
    case "pinch": {
      const { x: cx, y: cy, r, s } = op;
      const r2 = r * r;
      return {
        reach: around(cx, cy, r),
        fn: (x, y, out) => {
          const [dx, dy] = rel(x, y, cx, cy);
          const d2 = dx * dx + dy * dy;
          const f = d2 > CUT * CUT * r2 ? 0 : s * Math.exp(-d2 / r2);
          out[0] = x + dx * f;
          out[1] = y + dy * f;
        },
      };
    }
    case "ripple": {
      const { x: cx, y: cy, r, amp, wl } = op;
      const r2 = r * r;
      return {
        reach: around(cx, cy, r),
        fn: (x, y, out) => {
          const [dx, dy] = rel(x, y, cx, cy);
          const d2 = dx * dx + dy * dy;
          if (d2 > CUT * CUT * r2 || d2 < 1e-12) return void ((out[0] = x), (out[1] = y));
          const d = Math.sqrt(d2);
          const m = (amp * Math.sin((TAU * d) / wl) * Math.exp(-d2 / r2)) / d;
          out[0] = x + dx * m;
          out[1] = y + dy * m;
        },
      };
    }
    case "drag": {
      // A smudge: the gesture path, cut into steps; each step carries what is under it along by that step.
      const { pts, r } = op;
      const r2 = r * r;
      let box = null as null | { x0: number; y0: number; x1: number; y1: number };
      if (!period) {
        box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        for (let i = 0; i < pts.length; i += 2) {
          box.x0 = Math.min(box.x0, pts[i]! - CUT * r);
          box.x1 = Math.max(box.x1, pts[i]! + CUT * r);
          box.y0 = Math.min(box.y0, pts[i + 1]! - CUT * r);
          box.y1 = Math.max(box.y1, pts[i + 1]! + CUT * r);
        }
      }
      return {
        reach: box,
        fn: (x, y, out) => {
          for (let i = 0; i + 3 < pts.length; i += 2) {
            const [dx, dy] = rel(x, y, pts[i]!, pts[i + 1]!);
            const d2 = dx * dx + dy * dy;
            if (d2 > CUT * CUT * r2) continue;
            const g = Math.exp(-d2 / r2);
            x += (pts[i + 2]! - pts[i]!) * g;
            y += (pts[i + 3]! - pts[i + 1]!) * g;
          }
          out[0] = x;
          out[1] = y;
        },
      };
    }
    case "path": {
      // A drawn path gathers the pattern toward it: each point moves part of the way to the nearest point on the path.
      const { pts, r, s } = op;
      const r2 = r * r;
      let box = null as null | { x0: number; y0: number; x1: number; y1: number };
      if (!period) {
        box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        for (let i = 0; i < pts.length; i += 2) {
          box.x0 = Math.min(box.x0, pts[i]! - CUT * r);
          box.x1 = Math.max(box.x1, pts[i]! + CUT * r);
          box.y0 = Math.min(box.y0, pts[i + 1]! - CUT * r);
          box.y1 = Math.max(box.y1, pts[i + 1]! + CUT * r);
        }
      }
      return {
        reach: box,
        fn: (x, y, out) => {
          let best = Infinity, qx = 0, qy = 0;
          for (let i = 0; i + 3 < pts.length; i += 2) {
            const [ax, ay] = rel(pts[i]!, pts[i + 1]!, x, y); // path point relative to p
            const bx = ax + pts[i + 2]! - pts[i]!, by = ay + pts[i + 3]! - pts[i + 1]!;
            const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey;
            const t = l2 ? Math.max(0, Math.min(1, -(ax * ex + ay * ey) / l2)) : 0;
            const px = ax + ex * t, py = ay + ey * t;
            const d2 = px * px + py * py;
            if (d2 < best) (best = d2), (qx = px), (qy = py);
          }
          const g = best > CUT * CUT * r2 ? 0 : s * Math.exp(-best / r2);
          out[0] = x + qx * g;
          out[1] = y + qy * g;
        },
      };
    }
    case "jitter": {
      // "Mix it up": a smooth random displacement everywhere (periodic when the pattern is).
      const lat = period ? Math.max(1, Math.round(period.px * op.f)) : 0;
      const latY = period ? Math.max(1, Math.round(period.py * op.f)) : 0;
      const fx = period ? lat / period.px : op.f, fy = period ? latY / period.py : op.f;
      const nx = gradientNoise(hash32(op.seed, "jx"), period ? { x: lat, y: latY } : undefined);
      const ny = gradientNoise(hash32(op.seed, "jy"), period ? { x: lat, y: latY } : undefined);
      return {
        reach: null,
        fn: (x, y, out) => {
          out[0] = x + op.s * nx(x * fx, y * fy);
          out[1] = y + op.s * ny(x * fx, y * fy);
        },
      };
    }
  }
}

function smooth(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * The start angle of the kaleidoscope wedge (0 ≤ angle-at ≤ π/n) that holds the most of the drawing near the middle,
 * so "Make it symmetrical" repeats what is there instead of an empty slice. Deterministic for given elements.
 */
export function busiestWedge(elements: Element[], n: number, steps = 36): number {
  const wedge = Math.PI / Math.max(2, Math.min(16, Math.round(n)));
  const angles: number[] = [];
  for (const e of elements) for (const p of e.paths) for (let i = 0; i < p.length; i += 2) {
    const x = p[i]!, y = p[i + 1]!;
    if (x * x + y * y < 1) angles.push(Math.atan2(y, x));
  }
  let best = 0, bestCount = -1;
  for (let k = 0; k < steps; k++) {
    const at = -Math.PI + (2 * Math.PI * k) / steps;
    let count = 0;
    for (const a of angles) { const d = (((a - at) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI); if (d <= wedge) count++; }
    if (count > bestCount) (best = at), (bestCount = count);
  }
  return Math.round(best * 1000) / 1000;
}

/** Applies one warp to every element (new arrays; the input is not changed). */
export function applyWarp(elements: Element[], op: Warp, period: Period | null): Element[] {
  const { fn, reach } = pointFn(clampWarp(op), period);
  const out: [number, number] = [0, 0];
  return elements.map((e) => {
    let touched = false;
    const paths = e.paths.map((p) => {
      if (reach && !overlaps(p, reach)) return p;
      touched = true;
      const q = new Array<number>(p.length);
      for (let i = 0; i < p.length; i += 2) {
        fn(p[i]!, p[i + 1]!, out);
        q[i] = out[0];
        q[i + 1] = out[1];
      }
      return q;
    });
    return touched ? { ...e, paths } : e;
  });
}

function overlaps(p: number[], b: { x0: number; y0: number; x1: number; y1: number }): boolean {
  for (let i = 0; i < p.length; i += 2) if (p[i]! >= b.x0 && p[i]! <= b.x1 && p[i + 1]! >= b.y0 && p[i + 1]! <= b.y1) return true;
  return false;
}

/**
 * Symmetry: keeps the part of the artwork in the fundamental region and adds its reflections (and, for a kaleidoscope,
 * rotations), so the result is exactly symmetric. Copies keep their element's id with a suffix, so recolouring an
 * element recolours all of its reflections.
 */
export function applyMirror(elements: Element[], mode: "x" | "y" | "quad" | "kaleido", n = 6, at = 0): Element[] {
  if (mode === "kaleido" && at) {
    // The kaleidoscope's source wedge starts at angle `at` instead of 0: turn the pattern by -at, mirror, turn back.
    const turn = (list: Element[], a: number) => {
      const c = Math.cos(a), s = Math.sin(a);
      return list.map((e) => ({ ...e, paths: e.paths.map((p) => { const q = new Array<number>(p.length); for (let i = 0; i < p.length; i += 2) { q[i] = p[i]! * c - p[i + 1]! * s; q[i + 1] = p[i]! * s + p[i + 1]! * c; } return q; }) }));
    };
    return turn(applyMirror(turn(elements, -at), mode, n, 0), at);
  }
  const clip = (e: Element, nx: number, ny: number): Element => ({ ...e, paths: e.paths.flatMap((p) => clipHalfPlane(p, e.fill, nx, ny, 0)) });
  const map = (e: Element, tag: string, f: (x: number, y: number) => [number, number], reverse: boolean): Element => ({
    ...e,
    id: `${e.id}|${tag}`,
    paths: e.paths.map((p) => {
      const q = new Array<number>(p.length);
      for (let i = 0; i < p.length; i += 2) [q[i], q[i + 1]] = f(p[i]!, p[i + 1]!);
      if (!reverse) return q;
      const r: number[] = [];
      for (let i = q.length - 2; i >= 0; i -= 2) r.push(q[i]!, q[i + 1]!);
      return r;
    }),
  });
  const keep = (list: Element[]) => list.filter((e) => e.paths.length);
  if (mode === "x" || mode === "y" || mode === "quad") {
    let base = elements;
    if (mode !== "y") base = keep(base.map((e) => clip(e, 1, 0)));
    if (mode !== "x") base = keep(base.map((e) => clip(e, 0, 1)));
    const out: Element[] = [];
    for (const e of base) {
      out.push(e);
      if (mode !== "y") out.push(map(e, "mx", (x, y) => [-x, y], true));
      if (mode !== "x") out.push(map(e, "my", (x, y) => [x, -y], true));
      if (mode === "quad") out.push(map(e, "mxy", (x, y) => [-x, -y], false));
    }
    return out;
  }
  const k = Math.max(2, Math.min(16, Math.round(n)));
  const wedge = Math.PI / k;
  // The wedge 0 ≤ angle ≤ π/k: y ≥ 0, and on the inner side of the line at angle π/k.
  const base = keep(elements.map((e) => clip(clip(e, 0, -1), -Math.sin(wedge), Math.cos(wedge))));
  const out: Element[] = [];
  for (let i = 0; i < k; i++) {
    const a = 2 * wedge * i;
    const c = Math.cos(a), s = Math.sin(a);
    const c2 = Math.cos(a + 2 * wedge), s2 = Math.sin(a + 2 * wedge);
    for (const e of base) {
      out.push(i ? map(e, `r${i}`, (x, y) => [x * c - y * s, x * s + y * c], false) : e);
      // Reflection across the wedge's edge, then rotation: x' = R(a) · reflect(2·wedge).
      out.push(map(e, `f${i}`, (x, y) => [x * c2 + y * s2, x * s2 - y * c2], true));
    }
  }
  return out;
}
