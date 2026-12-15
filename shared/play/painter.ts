/**
 * The artwork as a handful of SVG paths for the phone's canvas, redrawn cheaply while a finger moves.
 *
 * Like toScene (shared/engine/scene.ts), consecutive elements of the same ink and kind are merged into one path, so a
 * canvas of thousands of shapes is a few dozen views. What this adds is reuse between frames: a warp returns the
 * very same array for every path it did not reach (applyWarp), so a run whose paths are all the same arrays as last
 * frame keeps last frame's path data. A swirl under one finger rebuilds only the runs it reaches.
 */
import { bboxOf, positive } from "../engine/geom.js";
import type { Element, Frame, Palette } from "../engine/types.js";

export interface Run {
  key: string;
  d: string;
  fill: boolean;
  color: string;
  /** Stroke width in pixels (strokes only). */
  width: number;
}

interface Cached {
  paths: number[][];
  color: string;
  scale: number;
  run: Run;
}

/** Most coordinates (x and y counted separately) in one run. */
const RUN_POINTS = 3000;

const fmt = (v: number) => (Math.round(v * 10) / 10).toString();

export class Painter {
  private cache: Cached[] = [];
  private boxes = new WeakMap<Element, { x0: number; y0: number; x1: number; y1: number }>();
  /** How many runs the last frame had to rebuild (for the performance check). */
  rebuilt = 0;

  constructor(private readonly minStrokePx = 0.6) {}

  paint(elements: readonly Element[], palette: Palette, frame: Frame, widthPx: number, heightPx: number): Run[] {
    const s = Math.min(widthPx / (2 * frame.hw), heightPx / (2 * frame.hh));
    const ox = widthPx / 2, oy = heightPx / 2;
    const colour = (ink: number) => (ink < 0 ? palette.bg : palette.inks[ink % palette.inks.length]!);
    // Elements wholly off the page are left out (a warp can bring one in, which simply changes its run).
    const page = { x0: -frame.hw, y0: -frame.hh, x1: frame.hw, y1: frame.hh };
    const groups: Array<{ fill: boolean; color: string; width: number; paths: number[][]; points: number }> = [];
    for (const e of elements) {
      if (!e.paths.length) continue;
      let b = this.boxes.get(e);
      if (!b) this.boxes.set(e, (b = bboxOf(e.paths)));
      const pad = e.fill ? 0 : (e.w ?? 0);
      if (b.x1 + pad < page.x0 || b.x0 - pad > page.x1 || b.y1 + pad < page.y0 || b.y0 - pad > page.y1) continue;
      const color = colour(e.ink);
      const width = e.fill ? 0 : Math.max(this.minStrokePx, (e.w ?? 0.005) * s);
      for (const p of e.paths) {
        if (p.length < 4) continue;
        const last = groups.at(-1);
        // Runs are also capped in size, so a gesture in one place redraws the few runs there, not one huge path.
        if (last && last.fill === e.fill && last.color === color && Math.abs(last.width - width) < 1e-6 && last.points + p.length <= RUN_POINTS) (last.paths.push(p), (last.points += p.length));
        else groups.push({ fill: e.fill, color, width, paths: [p], points: p.length });
      }
    }
    this.rebuilt = 0;
    const next: Cached[] = groups.map((g, i) => {
      const old = this.cache[i];
      // A warp hands back the very same array for every path it does not reach: those runs keep their path data.
      if (old && old.color === g.color && old.scale === s && old.run.fill === g.fill && old.run.width === g.width && same(old.paths, g.paths)) return old;
      this.rebuilt++;
      const parts: string[] = [];
      for (const p of g.paths) {
        const q = g.fill ? positive(p) : p;
        let d = `M${fmt(ox + q[0]! * s)} ${fmt(oy + q[1]! * s)}`;
        for (let k = 2; k < q.length; k += 2) d += `L${fmt(ox + q[k]! * s)} ${fmt(oy + q[k + 1]! * s)}`;
        parts.push(g.fill ? `${d}Z` : d);
      }
      return { paths: g.paths, color: g.color, scale: s, run: { key: `${i}`, d: parts.join(""), fill: g.fill, color: g.color, width: g.width } };
    });
    this.cache = next;
    return next.map((c) => c.run);
  }
}

function same(a: readonly number[][], b: readonly number[][]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
