/**
 * The playground's working copy of the artwork: the recipe's elements, built once, plus whatever the finger is doing
 * right now. This is what keeps direct manipulation immediate on a phone.
 *
 *  - The committed artwork is built once (with resampling, so a live warp bends smooth curves), not every frame.
 *  - A live gesture is applied on top of it each frame: only the gesture's own warp, and a warp leaves every element
 *    it does not reach as the same object (so the painter reuses those paths).
 *  - A push is a smudge along the finger's path, one step per segment; applying the new segments as they arrive gives
 *    exactly what applying the whole path at once gives (each point's steps run in the same order), so each frame
 *    costs one segment, however long the stroke.
 *  - Committing a warp, a recolour or a mirror extends the committed elements with that op instead of rebuilding:
 *    build() applies ops in order to the same resampled elements, so the result is the same as a full build (the
 *    tests check this). A param, palette or re-roll change rebuilds.
 *  - Undo goes back to a kept snapshot when there is one (snapshots share every untouched element, so they are cheap).
 */
import { applyMirror, applyWarp } from "../engine/warp.js";
import { baseId, build, type Built } from "../engine/recipe.js";
import { WARP_KINDS, type Element, type Frame, type Op, type Recipe } from "../engine/types.js";

type Warp = Extract<Op, { k: "drag" | "swirl" | "pinch" | "twist" | "ripple" | "path" | "jitter" }>;
const isWarp = (op: Op): op is Warp => (WARP_KINDS as readonly string[]).includes(op.k);

export const CANVAS_BUILD = { resample: true, maxSeg: 0.02 } as const;

/** What appending `op` does to already-built elements, or null when the artwork must be rebuilt. */
export function extend(b: Built, op: Op): Built | null {
  if (isWarp(op)) return { ...b, elements: applyWarp(b.elements, op, null) };
  if (op.k === "mirror") return { ...b, elements: applyMirror(b.elements, op.mode, op.n, op.at) };
  if (op.k === "recolor") return { ...b, elements: b.elements.map((e) => (baseId(e.id) === op.id ? { ...e, ink: op.ink } : e)) };
  // A palette with the same number of inks only changes colours (the generators draw with ink indices).
  if (op.k === "palette" && op.palette.inks.length === b.palette.inks.length) return { ...b, palette: op.palette };
  return null;
}

export class CanvasModel {
  private recipe: Recipe | null = null;
  private frame: Frame = { hw: 1, hh: 1 };
  private committed: Built | null = null;
  /** Built artwork by op count, for instant undo. */
  private snapshots = new Map<number, Built>();
  private live: { op: Warp; elements: Element[]; applied: number } | null = null;
  /** How the last change was made ("extend" or "rebuild"), for tests and the performance log. */
  lastChange: "extend" | "rebuild" | "same" = "rebuild";

  /** Sets the recipe being shown. Reuses the committed build when the new recipe only adds or removes ops at the end. */
  set(recipe: Recipe, frame: Frame): Built {
    const sameFrame = frame.hw === this.frame.hw && frame.hh === this.frame.hh;
    const prev = this.recipe;
    const live = this.live;
    this.live = null;
    if (prev && this.committed && sameFrame && sameBase(prev, recipe)) {
      const n = prev.ops.length, m = recipe.ops.length;
      if (m === n && prefix(prev.ops, recipe.ops, n)) return (this.lastChange = "same"), this.committed;
      if (m === n + 1 && prefix(prev.ops, recipe.ops, n)) {
        const op = recipe.ops[n]!;
        // The gesture just shown is the op being committed: keep what was drawn instead of warping again.
        const next = live && JSON.stringify(live.op) === JSON.stringify(op) ? { ...this.committed, elements: live.elements } : extend(this.committed, op);
        if (next) {
          this.snapshots.set(n, this.committed);
          this.keep(m, next);
          this.recipe = recipe;
          this.lastChange = "extend";
          return (this.committed = next);
        }
      }
      if (m < n && prefix(prev.ops, recipe.ops, m) && this.snapshots.has(m)) {
        this.recipe = recipe;
        this.lastChange = "extend";
        return (this.committed = this.snapshots.get(m)!);
      }
    }
    if (!sameFrame || !prev || !sameBase(prev, recipe)) this.snapshots.clear();
    this.recipe = recipe;
    this.frame = frame;
    this.committed = build(recipe, frame, CANVAS_BUILD);
    this.keep(recipe.ops.length, this.committed);
    this.lastChange = "rebuild";
    return this.committed;
  }

  private keep(n: number, b: Built) {
    this.snapshots.set(n, b);
    // A bounded undo memory: the most recent 24 states (older ones rebuild).
    for (const k of [...this.snapshots.keys()].sort((a, b2) => a - b2)) if (this.snapshots.size > 24) this.snapshots.delete(k);
  }

  get built(): Built | null {
    return this.committed;
  }

  /** The artwork with a gesture in progress (null: no gesture). */
  preview(op: Op | null): Built | null {
    const b = this.committed;
    if (!b) return null;
    if (!op || !isWarp(op)) return (this.live = null), b;
    const growing = op.k === "drag" && this.live?.op.k === "drag" && this.live.op.r === op.r && op.pts.length >= this.live.applied && prefixNums(this.live.op.pts, op.pts, this.live.applied);
    if (growing && this.live) {
      let els = this.live.elements;
      // Each new segment is one more smudge step (from the last applied point to each new one).
      for (let i = this.live.applied - 2; i + 3 < op.pts.length; i += 2) els = applyWarp(els, { k: "drag", pts: op.pts.slice(i, i + 4), r: op.r }, null);
      this.live = { op, elements: els, applied: op.pts.length };
      return { ...b, elements: els };
    }
    const els = applyWarp(b.elements, op, null);
    this.live = { op, elements: els, applied: op.k === "drag" ? op.pts.length : 0 };
    return { ...b, elements: els };
  }
}

function sameBase(a: Recipe, b: Recipe): boolean {
  return a.base === b.base || JSON.stringify(a.base) === JSON.stringify(b.base);
}

function prefix(a: readonly Op[], b: readonly Op[], n: number): boolean {
  for (let i = 0; i < n; i++) if (a[i] !== b[i] && JSON.stringify(a[i]) !== JSON.stringify(b[i])) return false;
  return true;
}

function prefixNums(a: readonly number[], b: readonly number[], n: number): boolean {
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
}
