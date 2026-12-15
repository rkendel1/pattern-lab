/**
 * Touches on the canvas → changes to the artwork. Pure (no React Native), so the same rules run on the phone and in
 * the tests. Positions are in world units (the artwork's own coordinates: centre 0, shorter side 2).
 *
 * One finger, by the chosen brush:
 *   push   the pattern follows the finger (a smudge along its path; going round in circles stirs it into a swirl)
 *   swirl  put a finger down where the eye of the swirl goes and sweep around it: further round, more turn
 *   ripple put a finger down for the centre and pull outwards for the size of the rings
 *   draw   draw a line and the pattern gathers along it
 * Two fingers (any brush): spread apart to explode the pattern there, pinch together to compress it, turn to twist it.
 * A tap changes the colour of the shape under it; a double tap re-rolls that area.
 */
import { clampWarp } from "../engine/warp.js";
import type { Op } from "../engine/types.js";

export type Brush = "push" | "swirl" | "ripple" | "draw";
export const BRUSHES: ReadonlyArray<{ id: Brush; label: string }> = [
  { id: "push", label: "Push" },
  { id: "swirl", label: "Swirl" },
  { id: "ripple", label: "Ripple" },
  { id: "draw", label: "Draw" },
];

export interface Touch {
  id: string | number;
  x: number;
  y: number;
}

export interface GestureEvents {
  /** The change the gesture would make if it ended now (null: none yet). Called on every move. */
  live(op: Op | null): void;
  /** The gesture ended with this change. */
  commit(op: Op): void;
  tap(x: number, y: number): void;
  doubleTap(x: number, y: number): void;
}

export interface GestureOptions {
  /** How big the brush is, in world units (the push and draw radius; swirls scale from it). */
  size: number;
  /** Movement below this (world units) is a tap, not a stroke. */
  slop: number;
  doubleTapMs: number;
  doubleTapReach: number;
}

export const DEFAULT_GESTURES: GestureOptions = { size: 0.16, slop: 0.025, doubleTapMs: 280, doubleTapReach: 0.08 };

/** Minimum spacing between recorded points of a stroke (world units): keeps the op small and smooth. */
const STEP = 0.012;

type State =
  | { k: "idle" }
  | { k: "one"; id: Touch["id"]; x0: number; y0: number; t0: number; pts: number[]; moved: boolean; sweep: number; lastAngle: number | null; reach: number }
  | { k: "two"; a: Touch["id"]; b: Touch["id"]; mx: number; my: number; d0: number; ang0: number; op: Op | null }
  | { k: "done" };

export class Gestures {
  private s: State = { k: "idle" };
  private lastTap: { x: number; y: number; t: number } | null = null;
  private pendingTap: unknown = null;

  constructor(
    private readonly out: GestureEvents,
    public brush: Brush = "push",
    public opts: GestureOptions = DEFAULT_GESTURES,
    // Wrapped, not passed bare: a browser refuses setTimeout called as a method of another object ("Illegal invocation").
    private readonly timers: { set(f: () => void, ms: number): unknown; clear(id: unknown): void } = { set: (f, ms) => setTimeout(f, ms), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) },
  ) {}

  /** All current touches (the full list, as React Native gives it), at time `t` (ms). */
  update(touches: readonly Touch[], t: number): void {
    const s = this.s;
    if (touches.length >= 2) {
      const [a, b] = touches as [Touch, Touch];
      if (s.k !== "two") {
        // A second finger turns a stroke into a two-finger gesture: the stroke so far is dropped.
        this.s = { k: "two", a: a.id, b: b.id, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d0: Math.max(0.02, dist(a, b)), ang0: Math.atan2(b.y - a.y, b.x - a.x), op: null };
        this.out.live(null);
        return;
      }
      const ta = touches.find((x) => x.id === s.a), tb = touches.find((x) => x.id === s.b);
      if (!ta || !tb) return;
      const scale = Math.max(0.02, dist(ta, tb)) / s.d0;
      let turn = Math.atan2(tb.y - ta.y, tb.x - ta.x) - s.ang0;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      const r = Math.max(0.15, Math.min(1.4, s.d0 * 0.75));
      const ln = Math.log(scale);
      let op: Op | null = null;
      // Whichever the fingers did more of: turning (twist) or spreading/pinching (explode/compress).
      if (Math.abs(turn) > 0.12 && Math.abs(turn) * 0.6 > Math.abs(ln)) op = clampWarp({ k: "twist", x: r3(s.mx), y: r3(s.my), r: r3(r), a: r3(turn * 1.6) });
      else if (Math.abs(ln) > 0.05) op = clampWarp({ k: "pinch", x: r3(s.mx), y: r3(s.my), r: r3(r), s: r3(ln * 1.3) });
      s.op = op;
      this.out.live(op);
      return;
    }
    if (touches.length === 1) {
      const p = touches[0]!;
      if (s.k === "idle") {
        this.s = { k: "one", id: p.id, x0: p.x, y0: p.y, t0: t, pts: [p.x, p.y], moved: false, sweep: 0, lastAngle: null, reach: 0 };
        return;
      }
      if (s.k !== "one" || s.id !== p.id) return; // a finger left a two-finger gesture: wait for all to lift
      const dx = p.x - s.x0, dy = p.y - s.y0;
      const d = Math.hypot(dx, dy);
      if (!s.moved && d < this.opts.slop) return;
      s.moved = true;
      s.reach = Math.max(s.reach, d);
      const lx = s.pts[s.pts.length - 2]!, ly = s.pts[s.pts.length - 1]!;
      if (Math.hypot(p.x - lx, p.y - ly) >= STEP) s.pts.push(p.x, p.y);
      if (d > this.opts.slop) {
        const angle = Math.atan2(dy, dx);
        if (s.lastAngle !== null) {
          let da = angle - s.lastAngle;
          da = Math.atan2(Math.sin(da), Math.cos(da));
          s.sweep += da;
        }
        s.lastAngle = angle;
      }
      this.out.live(this.strokeOp(s));
      return;
    }
    // No fingers: the gesture ends.
    this.end(t);
  }

  cancel(): void {
    this.s = { k: "idle" };
    this.out.live(null);
  }

  private strokeOp(s: Extract<State, { k: "one" }>): Op | null {
    const size = this.opts.size;
    switch (this.brush) {
      case "push":
        return s.pts.length >= 4 ? { k: "drag", pts: round(s.pts), r: size } : null;
      case "draw":
        return s.pts.length >= 4 ? { k: "path", pts: round(s.pts), r: size * 0.9, s: 0.6 } : null;
      case "swirl": {
        // The eye is where the finger went down; the size is how far it went; the turn is how far round it went.
        const r = Math.max(size, Math.min(1.4, s.reach * 0.85));
        return clampWarp({ k: "swirl", x: r3(s.x0), y: r3(s.y0), r: r3(r), a: r3(s.sweep * 1.2) });
      }
      case "ripple": {
        const r = Math.max(size, Math.min(1.6, s.reach));
        const wl = Math.max(0.06, r / 4);
        return clampWarp({ k: "ripple", x: r3(s.x0), y: r3(s.y0), r: r3(r), amp: r3(wl / 8), wl: r3(wl) });
      }
    }
  }

  private end(t: number) {
    const s = this.s;
    this.s = { k: "idle" };
    if (s.k === "two") {
      this.out.live(null);
      if (s.op) this.out.commit(s.op);
      return;
    }
    if (s.k !== "one") return;
    if (s.moved) {
      const op = this.strokeOp(s);
      this.out.live(null);
      // A swirl that barely turned is not a change.
      if (op && !(op.k === "swirl" && Math.abs(op.a) < 0.15)) this.out.commit(op);
      return;
    }
    // A tap: wait briefly to see whether it is a double tap.
    const last = this.lastTap;
    if (last && t - last.t <= this.opts.doubleTapMs && Math.hypot(s.x0 - last.x, s.y0 - last.y) <= this.opts.doubleTapReach) {
      if (this.pendingTap) this.timers.clear(this.pendingTap);
      this.pendingTap = null;
      this.lastTap = null;
      this.out.doubleTap(s.x0, s.y0);
      return;
    }
    this.lastTap = { x: s.x0, y: s.y0, t };
    if (this.pendingTap) this.timers.clear(this.pendingTap);
    const { x0, y0 } = s;
    this.pendingTap = this.timers.set(() => {
      this.pendingTap = null;
      this.out.tap(x0, y0);
    }, this.opts.doubleTapMs);
  }
}

const dist = (a: Touch, b: Touch) => Math.hypot(a.x - b.x, a.y - b.y);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
/** Op coordinates are kept to 1/1000 of the artwork: smaller to store, and the same on every device. */
const round = (pts: number[]) => pts.map(r3);
