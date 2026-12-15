/**
 * Elements → a page of drawing operations in pixels. The same scene is drawn by react-native-svg on the phone and by
 * the print rasteriser (@feltdb/raster) on the server: its ops are the rasteriser's own shapes.
 *
 * Consecutive elements with the same ink and kind are merged into one op (one SVG path on screen), which is what keeps
 * a canvas of thousands of shapes cheap to redraw. Fills use the non-zero rule with every ring wound the same way, so
 * merged shapes paint as their union, exactly as they would one by one.
 */
import { bboxOf, positive } from "./geom.js";
import type { Built } from "./recipe.js";

export type SceneOp =
  | { t: "rect"; x: number; y: number; w: number; h: number; fill: string }
  | { t: "fill"; rings: number[][]; fill: string; rule: "nonzero" }
  | { t: "stroke"; lines: number[][]; width: number; color: string };

export interface PatternScene {
  width: number;
  height: number;
  ops: SceneOp[];
  /** How many points were drawn (the cost of the frame). */
  points: number;
}

export interface SceneOptions {
  /** Drop elements entirely outside the page (true on screen; prints keep the bleed margin themselves). */
  cull?: boolean;
  /** Thinnest stroke in pixels (keeps hairlines visible on a phone). */
  minStrokePx?: number;
}

export function toScene(built: Built, widthPx: number, heightPx: number, opts: SceneOptions = {}): PatternScene {
  const { frame, palette } = built;
  const s = Math.min(widthPx / (2 * frame.hw), heightPx / (2 * frame.hh));
  const ox = widthPx / 2, oy = heightPx / 2;
  const ops: SceneOp[] = [{ t: "rect", x: 0, y: 0, w: widthPx, h: heightPx, fill: palette.bg }];
  const colour = (ink: number) => (ink < 0 ? palette.bg : palette.inks[ink % palette.inks.length]!);
  const minStroke = opts.minStrokePx ?? 0;
  let points = 0;
  let open: SceneOp | null = null;
  const pageBox = { x0: -frame.hw, y0: -frame.hh, x1: frame.hw, y1: frame.hh };
  for (const e of built.elements) {
    if (!e.paths.length) continue;
    const pad = e.fill ? 0 : (e.w ?? 0);
    if (opts.cull) {
      const b = bboxOf(e.paths);
      if (b.x1 + pad < pageBox.x0 || b.x0 - pad > pageBox.x1 || b.y1 + pad < pageBox.y0 || b.y0 - pad > pageBox.y1) continue;
    }
    const color = colour(e.ink);
    const px = e.paths.map((p) => {
      const q = new Array<number>(p.length);
      for (let i = 0; i < p.length; i += 2) (q[i] = ox + p[i]! * s), (q[i + 1] = oy + p[i + 1]! * s);
      points += p.length / 2;
      return e.fill ? positive(q) : q;
    });
    if (e.fill) {
      if (open?.t === "fill" && open.fill === color) open.rings.push(...px);
      else ops.push((open = { t: "fill", rings: px, fill: color, rule: "nonzero" }));
    } else {
      const width = Math.max(minStroke, (e.w ?? 0.005) * s);
      if (open?.t === "stroke" && open.color === color && Math.abs(open.width - width) < 1e-6) open.lines.push(...px);
      else ops.push((open = { t: "stroke", lines: px, width, color }));
    }
  }
  return { width: widthPx, height: heightPx, ops, points };
}

const f = (v: number) => (Math.round(v * 10) / 10).toString();

/** A flat point list as SVG path data (closed for fills). */
export function pathData(paths: number[][], closed: boolean): string {
  let d = "";
  for (const p of paths) {
    if (p.length < 4) continue;
    d += `M${f(p[0]!)} ${f(p[1]!)}`;
    for (let i = 2; i < p.length; i += 2) d += `L${f(p[i]!)} ${f(p[i + 1]!)}`;
    if (closed) d += "Z";
  }
  return d;
}

/** The scene as a standalone SVG document (exports, previews in a browser, tests). */
export function sceneSvg(scene: PatternScene): string {
  const body = scene.ops
    .map((op) =>
      op.t === "rect"
        ? `<rect x="${op.x}" y="${op.y}" width="${op.w}" height="${op.h}" fill="${op.fill}"/>`
        : op.t === "fill"
          ? `<path d="${pathData(op.rings, true)}" fill="${op.fill}" fill-rule="nonzero"/>`
          : `<path d="${pathData(op.lines, false)}" fill="none" stroke="${op.color}" stroke-width="${f(op.width)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${scene.width}" height="${scene.height}" viewBox="0 0 ${scene.width} ${scene.height}">${body}</svg>`;
}
