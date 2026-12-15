/**
 * The playground's canvas core (shared/play): what the phone shows while a finger moves is exactly the artwork the
 * recipe rebuilds to (so a saved creation, a print and a collaborator's screen all match what was seen), gestures
 * become the ops they should, and a local gesture redraws only what it touches. Also measures the per-frame cost.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "../shared/engine/recipe.js";
import { actionOp, surprise } from "../shared/engine/surprise.js";
import { FAMILIES, type Op, type Recipe } from "../shared/engine/types.js";
import { CANVAS_BUILD, CanvasModel } from "../shared/play/canvas.js";
import { Gestures, type GestureEvents } from "../shared/play/gestures.js";
import { Painter } from "../shared/play/painter.js";

const frame = { hw: 1, hh: 1.6 };
const ops: Op[] = [
  { k: "drag", pts: [-0.3, 0, -0.2, 0.05, -0.1, 0.1, 0, 0.12], r: 0.16 },
  { k: "swirl", x: 0.2, y: -0.3, r: 0.4, a: 2.5 },
  { k: "recolor", id: "", ink: 1 },
  { k: "pinch", x: 0, y: 0.5, r: 0.3, s: 0.8 },
  { k: "mirror", mode: "x" },
  { k: "twist", x: 0, y: 0, r: 0.5, a: 1 },
];

const sameElements = (a: unknown, b: unknown) => assert.equal(JSON.stringify(a), JSON.stringify(b));

test("adding ops one at a time on the canvas gives exactly the full build, for every family", () => {
  for (const family of FAMILIES) {
    let r: Recipe = surprise(77, { family });
    const m = new CanvasModel();
    m.set(r, frame);
    const first = build(r, frame, CANVAS_BUILD).elements[3]!;
    for (const op of ops) {
      const o = op.k === "recolor" ? { ...op, id: first.id } : op;
      r = { ...r, ops: [...r.ops, o] };
      const b = m.set(r, frame);
      assert.equal(m.lastChange, "extend", `${family}: ${op.k} should extend`);
      sameElements(b.elements, build(r, frame, CANVAS_BUILD).elements);
    }
    // Undo back two steps: a kept snapshot, identical to rebuilding.
    const back = { ...r, ops: r.ops.slice(0, -2) };
    sameElements(m.set(back, frame).elements, build(back, frame, CANVAS_BUILD).elements);
    assert.equal(m.lastChange, "extend");
    // A parameter change rebuilds.
    const p: Recipe = { ...back, ops: [...back.ops, { k: "param", key: "density", value: 0.9 }] };
    sameElements(m.set(p, frame).elements, build(p, frame, CANVAS_BUILD).elements);
    assert.equal(m.lastChange, "rebuild");
  }
});

test("a push shown segment by segment equals the whole stroke applied at once", () => {
  const r = surprise(5, { family: "flow" });
  const m = new CanvasModel();
  m.set(r, frame);
  const pts: number[] = [];
  let shown = null as ReturnType<CanvasModel["preview"]>;
  for (let i = 0; i < 40; i++) {
    pts.push(Math.round(Math.cos(i / 6) * 500) / 1000, Math.round(Math.sin(i / 6) * 500) / 1000);
    if (pts.length >= 4) shown = m.preview({ k: "drag", pts: [...pts], r: 0.16 });
  }
  const op: Op = { k: "drag", pts, r: 0.16 };
  const full = build({ ...r, ops: [op] }, frame, CANVAS_BUILD);
  sameElements(shown!.elements, full.elements);
  // Committing it keeps what was drawn, and it matches the rebuild.
  sameElements(m.set({ ...r, ops: [op] }, frame).elements, full.elements);
});

function harness() {
  const log: Array<[string, unknown]> = [];
  const timers = new Map<number, () => void>();
  let n = 0;
  const ev: GestureEvents = {
    live: (op) => log.push(["live", op]),
    commit: (op) => log.push(["commit", op]),
    tap: (x, y) => log.push(["tap", [x, y]]),
    doubleTap: (x, y) => log.push(["double", [x, y]]),
  };
  const g = new Gestures(ev, "push", undefined, { set: ((f: () => void) => (timers.set(++n, f), n)) as never, clear: ((id: number) => void timers.delete(id)) as never });
  return { g, log, flush: () => { const fs = [...timers.values()]; timers.clear(); fs.forEach((f) => f()); }, commits: () => log.filter((l) => l[0] === "commit").map((l) => l[1] as Op) };
}

test("gestures: a push stroke, a swirl, a ripple, a drawn line", () => {
  for (const [brush, kind] of [["push", "drag"], ["swirl", "swirl"], ["ripple", "ripple"], ["draw", "path"]] as const) {
    const h = harness();
    h.g.brush = brush;
    let t = 0;
    // A finger goes down at (0.1, 0) and circles a quarter turn and more around (0, 0)... for swirl, around its start.
    for (let i = 0; i <= 30; i++) {
      const a = (i / 30) * Math.PI * 1.5;
      const x = brush === "swirl" ? 0.1 + 0.3 * Math.cos(a) - 0.3 : 0.1 + i * 0.02;
      const y = brush === "swirl" ? 0.3 * Math.sin(a) : i * 0.01;
      h.g.update([{ id: 1, x, y }], (t += 16));
    }
    h.g.update([], (t += 16));
    const [op] = h.commits();
    assert.equal(op?.k, kind, brush);
    if (op?.k === "swirl") assert.ok(Math.abs(op.a) > 2, `swirl turned ${op.a}`);
    if (op?.k === "drag") assert.ok(op.pts.length >= 10);
  }
});

test("gestures: two fingers spread (explode), pinch (compress), turn (twist)", () => {
  const cases: Array<[string, (i: number) => [number, number, number, number], (op: Op) => boolean]> = [
    ["spread", (i) => [-0.1 - i * 0.01, 0, 0.1 + i * 0.01, 0], (op) => op.k === "pinch" && op.s > 0],
    ["pinch", (i) => [-0.3 + i * 0.008, 0, 0.3 - i * 0.008, 0], (op) => op.k === "pinch" && op.s < 0],
    ["turn", (i) => { const a = i * 0.04; return [-0.2 * Math.cos(a), -0.2 * Math.sin(a), 0.2 * Math.cos(a), 0.2 * Math.sin(a)]; }, (op) => op.k === "twist" && op.a > 0],
  ];
  for (const [name, at, ok] of cases) {
    const h = harness();
    let t = 0;
    for (let i = 0; i <= 20; i++) {
      const [ax, ay, bx, by] = at(i);
      h.g.update([{ id: 1, x: ax, y: ay }, { id: 2, x: bx, y: by }], (t += 16));
    }
    h.g.update([{ id: 2, x: 0, y: 0 }], (t += 16));
    h.g.update([], (t += 16));
    const c = h.commits();
    assert.equal(c.length, 1, name);
    assert.ok(ok(c[0]!), `${name}: ${JSON.stringify(c[0])}`);
  }
});

test("gestures: a tap recolours after the double-tap window; a double tap re-rolls instead", () => {
  const h = harness();
  h.g.update([{ id: 1, x: 0.2, y: 0.2 }], 0);
  h.g.update([], 60);
  assert.equal(h.log.filter((l) => l[0] === "tap").length, 0, "waits");
  h.flush();
  assert.deepEqual(h.log.find((l) => l[0] === "tap")?.[1], [0.2, 0.2]);
  const d = harness();
  d.g.update([{ id: 1, x: 0.2, y: 0.2 }], 0);
  d.g.update([], 50);
  d.g.update([{ id: 1, x: 0.21, y: 0.2 }], 150);
  d.g.update([], 200);
  d.flush();
  assert.equal(d.log.filter((l) => l[0] === "tap").length, 0);
  assert.equal(d.log.filter((l) => l[0] === "double").length, 1);
  // A tiny wobble is still a tap, not a stroke.
  const w = harness();
  w.g.update([{ id: 1, x: 0, y: 0 }], 0);
  w.g.update([{ id: 1, x: 0.01, y: 0 }], 16);
  w.g.update([], 32);
  w.flush();
  assert.equal(w.commits().length, 0);
  assert.equal(w.log.filter((l) => l[0] === "tap").length, 1);
});

test("painter: a local swirl redraws only the paths it reaches; per-frame cost by family", () => {
  const rows: string[] = [];
  for (const family of FAMILIES) {
    const r = surprise(31, { family });
    const m = new CanvasModel();
    const W = 390, H = 624;
    const t0 = performance.now();
    const b = m.set(r, { hw: 1, hh: H / W });
    const p = new Painter();
    const runs0 = p.paint(b.elements, b.palette, b.frame, W, H);
    const tBuild = performance.now() - t0;
    // 60 frames of a swirl under the finger, then 60 frames of a push stroke.
    let swirlMs = 0, pushMs = 0, rebuilt = 0;
    for (let i = 1; i <= 60; i++) {
      const s = performance.now();
      const v = m.preview({ k: "swirl", x: 0.3, y: 0.2, r: 0.25, a: i * 0.05 })!;
      p.paint(v.elements, v.palette, v.frame, W, H);
      swirlMs += performance.now() - s;
      rebuilt += p.rebuilt;
    }
    const pts: number[] = [];
    for (let i = 0; i < 60; i++) {
      pts.push(-0.5 + i * 0.015, 0.1 * Math.sin(i / 5));
      if (pts.length < 4) continue;
      const s = performance.now();
      const v = m.preview({ k: "drag", pts: [...pts], r: 0.16 })!;
      p.paint(v.elements, v.palette, v.frame, W, H);
      pushMs += performance.now() - s;
    }
    rows.push(`${family.padEnd(9)} first ${tBuild.toFixed(1)} ms, ${runs0.length} paths; swirl ${(swirlMs / 60).toFixed(2)} ms/frame (${(rebuilt / 60).toFixed(1)} paths redrawn); push ${(pushMs / 58).toFixed(2)} ms/frame`);
    // Where the swirl reaches only some of the lines and shapes, only some runs are redrawn.
    const probe = m.preview({ k: "swirl", x: 0.3, y: 0.2, r: 0.25, a: 1 })!;
    const all = b.elements.flatMap((e) => e.paths), after = probe.elements.flatMap((e) => e.paths);
    const touched = after.filter((p, i) => p !== all[i]).length;
    if (touched < all.length / 2) assert.ok(rebuilt / 60 < runs0.length, `${family}: a local swirl should not redraw every path (${rebuilt / 60} of ${runs0.length})`);
    rows[rows.length - 1] += `; swirl moves ${touched}/${all.length} lines and shapes`;
  }
  console.log(`  canvas cost on this machine (Node), 390×624 pt canvas:\n  ${rows.join("\n  ")}`);
});

test("a picture made on the phone (no zlib) is a valid PNG of the pattern", async () => {
  const { picture } = await import("../shared/play/picture.js");
  const { PNG } = await import("pngjs");
  const r = surprise(9, { family: "retro" });
  const t0 = performance.now();
  const bytes = picture(r, 540, 675);
  const ms = performance.now() - t0;
  const png = PNG.sync.read(Buffer.from(bytes));
  assert.deepEqual([png.width, png.height], [540, 675]);
  // Not blank: many distinct colours (the palette plus anti-aliasing).
  const seen = new Set<number>();
  for (let i = 0; i < png.data.length; i += 4 * 97) seen.add((png.data[i]! << 16) | (png.data[i + 1]! << 8) | png.data[i + 2]!);
  assert.ok(seen.size > 5, `only ${seen.size} colours`);
  console.log(`  on-device picture 540×675: ${ms.toFixed(0)} ms in Node, ${(bytes.length / 1e6).toFixed(2)} MB`);
});

test("“Make it symmetrical” repeats the busiest slice of the drawing, and rebuilds exactly", () => {
  // Drawing near the middle (inside the unit circle, where the kaleidoscope's copies meet): vertices there.
  const ink = (els: ReturnType<typeof build>["elements"]) => {
    let n = 0;
    for (const e of els) for (const p of e.paths) for (let i = 0; i < p.length; i += 2) if (p[i]! * p[i]! + p[i + 1]! * p[i + 1]! < 1) n++;
    return n;
  };
  let better = 0;
  for (const family of FAMILIES) {
    for (const seed of [3, 11, 29]) {
      // An off-centre swirl leaves most of the drawing on one side: the case where wedge 0 can be nearly empty.
      const r0: Recipe = { ...surprise(seed, { family }), ops: [{ k: "swirl", x: -0.3, y: -0.3, r: 0.6, a: 6 }] };
      const op = actionOp("symmetry", r0, seed) as Extract<Op, { k: "mirror" }>;
      assert.equal(op.mode, "kaleido");
      assert.equal(typeof op.at, "number");
      const chosen = build({ ...r0, ops: [...r0.ops, op] }, frame, CANVAS_BUILD).elements;
      const plain = build({ ...r0, ops: [...r0.ops, { ...op, at: undefined }] }, frame, CANVAS_BUILD).elements;
      assert.ok(ink(chosen) >= ink(plain) * 0.9, `${family}/${seed}: chosen slice should hold about as much as wedge 0 or more`);
      if (ink(chosen) > ink(plain) * 1.2) better++;
      // The canvas extends with it and lands on exactly the full build.
      const m = new CanvasModel();
      m.set(r0, frame);
      sameElements(m.set({ ...r0, ops: [...r0.ops, op] }, frame).elements, chosen);
      // Deterministic: the same seed picks the same op.
      assert.deepEqual(actionOp("symmetry", r0, seed), op);
    }
  }
  assert.ok(better > 0, "the busiest slice should beat wedge 0 somewhere");
  console.log(`symmetry: busiest slice held >20% more drawing than wedge 0 in ${better}/15 cases`);
});
