/**
 * The creative engine: every family draws, the same recipe draws the same thing, families differ, parameters stay in
 * range, each gesture changes the artwork locally (and undo is exact), symmetry is exact, and tiles really tile.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rasterize } from "@feltdb/raster";
import { GENERATORS } from "../shared/engine/families/index.js";
import { elementAt } from "../shared/engine/hit.js";
import { build, invalidRecipe, tileable } from "../shared/engine/recipe.js";
import { toScene } from "../shared/engine/scene.js";
import { ACTIONS, actionOp, another, randomColors, surprise, variations } from "../shared/engine/surprise.js";
import { FAMILIES, type Family, type Op, type Recipe } from "../shared/engine/types.js";

const square = { hw: 1, hh: 1 };
const digest = (r: Recipe, frame = square, opts = {}) => createHash("sha256").update(JSON.stringify(build(r, frame, opts).elements)).digest("hex");

function pixels(r: Recipe, w: number, h: number, opts: { tile?: boolean; resample?: boolean } = {}): Uint8Array {
  const built = build(r, opts.tile ? square : { hw: w >= h ? w / h : 1, hh: h > w ? h / w : 1 }, opts);
  const scene = toScene(built, w, h);
  const out = new Uint8Array(w * h * 3);
  rasterize(scene, (rgb, y0, n) => out.set(rgb.subarray(0, n * w * 3), y0 * w * 3));
  return out;
}

const meanDiff = (a: Uint8Array, b: Uint8Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i]! - b[i]!);
  return s / a.length;
};

/** A recipe of a family in a given mode (searching seeds; the mode is chosen by the seed). */
function inMode(family: Family, mode: string): Recipe {
  for (let s = 1; s < 400; s++) {
    const r = surprise(s * 104729, { family });
    if (build(r, { hw: 0.2, hh: 0.2 }).mode === mode) return r;
  }
  throw new Error(`no seed gives ${family}/${mode}`);
}

test("every family and mode draws valid elements; versions are identified", () => {
  const modes: Record<Family, string[]> = { geometry: ["nested", "truchet", "mandala", "tessellation"], flow: ["streams", "spirals", "waves"], nature: ["branches", "coral", "cells", "botanical"], retro: ["arches", "sunburst", "groovy", "pop"], linework: ["contours", "weave", "moire", "hatch"] };
  for (const family of FAMILIES) {
    assert.equal(GENERATORS[family].version, family === "retro" ? 2 : 1);
    for (const mode of modes[family]) {
      const r = inMode(family, mode);
      const b = build(r, square);
      assert.ok(b.elements.length > 0, `${family}/${mode} drew nothing`);
      for (const e of b.elements) {
        assert.ok(e.ink >= -1 && e.ink < r.base.palette.inks.length, `${family}/${mode} ink ${e.ink}`);
        for (const p of e.paths) {
          assert.equal(p.length % 2, 0);
          assert.ok(p.every(Number.isFinite), `${family}/${mode} non-finite point`);
        }
        if (!e.fill) assert.ok(e.w! > 0);
      }
      // Ids are unique, except that in a repeating pattern a motif and its repeats share one (recolouring a motif
      // recolours it wherever it repeats, which keeps the pattern seamless). Within one period they are unique.
      const keyed = new Set(b.elements.map((e) => `${e.id}@${e.paths[0]![0]!.toFixed(4)},${e.paths[0]![1]!.toFixed(4)}`));
      assert.equal(keyed.size, b.elements.length, `${family}/${mode} elements are distinct`);
      if (!b.period) assert.equal(new Set(b.elements.map((e) => e.id)).size, b.elements.length, `${family}/${mode} element ids are unique`);
    }
  }
});

test("the same recipe gives the same artwork, every time; another seed gives another", () => {
  for (const family of FAMILIES) {
    const r = surprise(42, { family });
    assert.equal(digest(r), digest(structuredClone(r)), family);
    assert.notEqual(digest(r), digest({ ...r, base: { ...r.base, seed: r.base.seed + 1 } }), family);
  }
  // A recipe survives JSON (what is stored) unchanged.
  const r = surprise(7);
  const ops: Op[] = [{ k: "swirl", x: 0.1, y: 0, r: 0.5, a: 2 }, actionOp("mix", r, 3), actionOp("symmetry", r, 4)];
  const full = { ...r, ops };
  assert.equal(digest(full), digest(JSON.parse(JSON.stringify(full))));
});

test("families are meaningfully different: their pictures differ far more than seeds within a family", () => {
  // Signature: fraction of ink coverage and of stroke vs fill, over 4 seeds each.
  const sig = (family: Family) => {
    let fills = 0, strokes = 0;
    const modes = new Set<string>();
    for (let s = 0; s < 12; s++) {
      const b = build(surprise(s * 7777, { family }), square);
      modes.add(b.mode);
      for (const e of b.elements) e.fill ? fills++ : strokes++;
    }
    return { modes, strokeShare: strokes / (fills + strokes) };
  };
  const all = FAMILIES.map((f) => ({ f, ...sig(f) }));
  // No two families share a drawing mode.
  const seen = new Map<string, string>();
  for (const a of all) for (const m of a.modes) {
    assert.ok(!seen.has(m), `${m} in both ${seen.get(m)} and ${a.f}`);
    seen.set(m, a.f);
  }
  // Retro is all flat shapes; linework is almost all lines.
  assert.ok(all.find((a) => a.f === "retro")!.strokeShare < 0.05);
  assert.ok(all.find((a) => a.f === "linework")!.strokeShare > 0.6);
});

test("parameters are clamped to 0..1 and invalid recipes are refused", () => {
  const r = surprise(9);
  const b = build({ ...r, ops: [{ k: "param", key: "density", value: 5 }] }, square);
  assert.equal(b.params.density, 1);
  assert.equal(invalidRecipe(r), null);
  assert.match(invalidRecipe({ ...r, base: { ...r.base, family: "cubism" } }) ?? "", /family/);
  assert.match(invalidRecipe({ ...r, base: { ...r.base, generator: 99 } }) ?? "", /version/);
  assert.match(invalidRecipe({ ...r, ops: [{ k: "swirl", x: 0, y: 0, r: 0.5, a: 1e9 }] }) ?? "", /change/);
  assert.match(invalidRecipe({ ...r, ops: [{ k: "exec", cmd: "rm" }] }) ?? "", /change/);
  assert.match(invalidRecipe({ ...r, base: { ...r.base, palette: { name: "x", bg: "red", inks: [] } } }) ?? "", /palette/);
});

test("each gesture bends the artwork where it was made and leaves far-away parts alone", () => {
  const r = inMode("geometry", "truchet");
  const W = 160;
  const before = pixels(r, W, W, { resample: true });
  // In pixels the artwork spans [-1, 1]: (0.5, 0.5) world is pixel (120, 120); the far corner (-0.9, -0.9) is (8, 8).
  const gestures: Op[] = [
    { k: "drag", pts: [0.3, 0.5, 0.5, 0.5, 0.7, 0.5], r: 0.15 },
    { k: "swirl", x: 0.5, y: 0.5, r: 0.2, a: 3 },
    { k: "pinch", x: 0.5, y: 0.5, r: 0.2, s: 1.2 },
    { k: "pinch", x: 0.5, y: 0.5, r: 0.2, s: -0.6 },
    { k: "twist", x: 0.5, y: 0.5, r: 0.2, a: 1 },
    { k: "ripple", x: 0.5, y: 0.5, r: 0.25, amp: 0.02, wl: 0.15 },
    { k: "path", pts: [0.3, 0.3, 0.7, 0.7], r: 0.15, s: 0.7 },
    { k: "reseed", x: 0.5, y: 0.5, r: 0.25, seed: 99 },
  ];
  const region = (px: Uint8Array, cx: number, cy: number, rad: number) => {
    const out: number[] = [];
    for (let y = cy - rad; y < cy + rad; y++) for (let x = cx - rad; x < cx + rad; x++) out.push(px[(y * W + x) * 3]!, px[(y * W + x) * 3 + 1]!, px[(y * W + x) * 3 + 2]!);
    return Uint8Array.from(out);
  };
  for (const op of gestures) {
    const after = pixels({ ...r, ops: [op] }, W, W, { resample: true });
    assert.ok(meanDiff(region(before, 120, 120, 14), region(after, 120, 120, 14)) > 3, `${op.k} changed nothing where it was made`);
    assert.equal(meanDiff(region(before, 20, 20, 12), region(after, 20, 20, 12)), 0, `${op.k} reached the far corner`);
  }
});

test("named actions and discovery: every action changes the artwork; variations and 'another' are new but related", () => {
  const r = inMode("retro", "pop");
  const base = digest(r);
  for (const a of ACTIONS) assert.notEqual(digest({ ...r, ops: [actionOp(a.id, r, 5)] }), base, a.label);
  const vs = variations(r, 1);
  assert.equal(vs.length, 6);
  assert.equal(new Set(vs.map((v) => digest(v))).size, 6);
  for (const v of vs) assert.equal(v.base.family, r.base.family);
  const next = another(r, 2);
  assert.equal(next.base.family, r.base.family);
  assert.deepEqual(next.base.palette, r.base.palette);
  assert.notEqual(next.base.seed, r.base.seed);
  const colors = randomColors(r, 3);
  assert.equal(colors.k, "palette");
  assert.notEqual(build({ ...r, ops: [colors] }, square).palette.inks.join(), r.base.palette.inks.join());
});

test("undo is exact: building with the first n ops equals the recipe cut to n ops", () => {
  const r = surprise(31);
  const ops: Op[] = [{ k: "swirl", x: 0, y: 0, r: 0.6, a: 2 }, { k: "recolor", id: build(r, square).elements[0]!.id, ink: 1 }, actionOp("explode", r, 1)];
  const full = { ...r, ops };
  for (let n = 0; n <= ops.length; n++) assert.equal(digest(full, square, { upto: n }), digest({ ...r, ops: ops.slice(0, n) }));
});

test("recolor changes exactly the tapped element (and its reflections)", () => {
  const r = inMode("geometry", "nested");
  const b = build(r, square);
  const target = b.elements.find((e) => e.fill && Math.abs(e.paths[0]![0]!) < 0.5 && Math.abs(e.paths[0]![1]!) < 0.5)!;
  const [tx, ty] = [0, 1].map((k) => target.paths[0]!.filter((_, i) => i % 2 === k).reduce((a, v, _, all) => a + v / all.length, 0)) as [number, number];
  const hit = elementAt(b.elements, tx, ty, 0.01)!;
  assert.ok(hit);
  const ink = (hit.ink + 1) % r.base.palette.inks.length;
  const after = build({ ...r, ops: [{ k: "mirror", mode: "x" }, { k: "recolor", id: hit.id, ink }] }, square);
  const changed = after.elements.filter((e) => e.id.split("|")[0] === hit.id);
  assert.ok(changed.length >= 1 && changed.every((e) => e.ink === ink));
  const others = after.elements.filter((e) => e.id.split("|")[0] !== hit.id);
  const mirroredOnly = build({ ...r, ops: [{ k: "mirror", mode: "x" }] }, square).elements.filter((e) => e.id.split("|")[0] !== hit.id);
  assert.deepEqual(others.map((e) => e.ink), mirroredOnly.map((e) => e.ink));
});

test("symmetry is exact: a mirrored picture equals its own reflection", () => {
  const r = { ...surprise(77, { family: "flow" }), ops: [{ k: "swirl", x: 0.3, y: 0.2, r: 0.5, a: 2 }, { k: "mirror", mode: "x" }] as Op[] };
  const W = 120;
  const px = pixels(r, W, W);
  let diff = 0;
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) diff += Math.abs(px[(y * W + x) * 3 + c]! - px[(y * W + (W - 1 - x)) * 3 + c]!);
  assert.ok(diff / (W * W * 3) < 1.5, `mean asymmetry ${diff / (W * W * 3)}`);
});

test("seamless tiles: repeating families tile exactly (warps included); others say they cannot", () => {
  for (const [family, mode] of [["geometry", "truchet"], ["geometry", "tessellation"], ["retro", "pop"], ["linework", "contours"], ["linework", "weave"]] as const) {
    const r0 = inMode(family, mode);
    const r = { ...r0, ops: [{ k: "swirl", x: 0.1, y: 0.1, r: 0.3, a: 2 }] as Op[] };
    const period = tileable(r)!;
    assert.ok(period, `${family}/${mode} should tile`);
    // A tile T pixels wide, and a render of two periods side by side (2T): the right half must equal the left.
    const T = 64;
    const scale = T / period.px;
    const H = Math.round(period.py * scale);
    const tile = toScene(build(r, square, { tile: true }), T, H);
    const one = new Uint8Array(T * H * 3);
    rasterize(tile, (rgb, y0, n) => one.set(rgb.subarray(0, n * T * 3), y0 * T * 3));
    // The tile's left and right edges continue each other: compare column 0 with the column after the last, which
    // we get by rendering the same tile shifted by a full period (it must be identical).
    const shifted = build({ ...r, ops: r.ops.map((o) => ("x" in o ? { ...o, x: (o as { x: number }).x + period.px } : o)) as Op[] }, square, { tile: true });
    const two = new Uint8Array(T * H * 3);
    rasterize(toScene(shifted, T, H), (rgb, y0, n) => two.set(rgb.subarray(0, n * T * 3), y0 * T * 3));
    assert.ok(meanDiff(one, two) < 0.5, `${family}/${mode}: shifting the warp by a period changed the tile`);
    // Edge continuity: the last column and the first column of the tile, wrapped, differ no more than neighbours do.
    let edge = 0, inner = 0;
    for (let y = 0; y < H; y++)
      for (let c = 0; c < 3; c++) {
        edge += Math.abs(one[(y * T + T - 1) * 3 + c]! - one[(y * T) * 3 + c]!);
        inner += Math.abs(one[(y * T + T / 2) * 3 + c]! - one[(y * T + T / 2 + 1) * 3 + c]!);
      }
    assert.ok(edge <= inner * 1.6 + H * 3 * 4, `${family}/${mode}: seam at the tile edge (${edge} vs ${inner})`);
  }
  for (const [family, mode] of [["geometry", "mandala"], ["nature", "branches"], ["flow", "streams"], ["retro", "sunburst"], ["linework", "moire"]] as const) {
    assert.equal(tileable(inMode(family, mode)), null, `${family}/${mode} must not claim to tile`);
    assert.throws(() => build(inMode(family, mode), square, { tile: true }), /does not repeat/);
  }
  // A mirror breaks the repeat.
  assert.equal(tileable({ ...inMode("retro", "pop"), ops: [{ k: "mirror", mode: "x" }] }), null);
});

test("any page shape: wider pages show more pattern, never a stretched one", () => {
  const r = inMode("retro", "pop");
  const sq = build(r, square);
  const wide = build(r, { hw: 2, hh: 1 });
  // Elements in the square page are the same elements (same ids, same geometry) in the wide page.
  const key = (e: { id: string; paths: number[][] }) => `${e.id}@${e.paths[0]![0]!.toFixed(6)},${e.paths[0]![1]!.toFixed(6)}`;
  const byKey = new Map(wide.elements.map((e) => [key(e), e]));
  for (const e of sq.elements) assert.deepEqual(byKey.get(key(e))?.paths, e.paths);
  assert.ok(wide.elements.length > sq.elements.length);
});

test("print reconstruction: a high-resolution render is the same picture as the preview, downscaled", () => {
  const r = { ...surprise(1234), ops: [{ k: "swirl", x: 0, y: 0, r: 0.5, a: 2.5 }, { k: "ripple", x: 0.3, y: -0.2, r: 0.5, amp: 0.02, wl: 0.2 }] as Op[] };
  const small = pixels(r, 100, 100);
  const big = pixels(r, 400, 400);
  const down = new Uint8Array(100 * 100 * 3);
  for (let y = 0; y < 100; y++)
    for (let x = 0; x < 100; x++)
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += big[((y * 4 + j) * 400 + x * 4 + i) * 3 + c]!;
        down[(y * 100 + x) * 3 + c] = s / 16;
      }
  assert.ok(meanDiff(small, down) < 12, `preview and print differ by ${meanDiff(small, down).toFixed(1)}`);
});

test("saved creations never change: retro version 1 still draws exactly as it did (version 2 is for new ones)", () => {
  // Hashes recorded from the version 1 code before version 2 existed.
  const golden = "1:groovy:503d7d960259b049 2:groovy:3cf86f00ab535d71 3:arches:ff0da5afee76c389 6:groovy:100d32020c7c3bc4 10:groovy:dc8721a9bb57d292 11:groovy:775e324e8c63054f";
  const out: string[] = [];
  let s = 0, n = 0;
  while (n < 6) {
    const r = surprise(++s * 101, { family: "retro" });
    assert.equal(r.base.generator, 2, "new creations get the current version");
    r.base.generator = 1;
    const b = build(r, { hw: 1, hh: 1.4 });
    if (b.mode !== "groovy" && n >= 3) continue;
    out.push(`${s}:${b.mode}:${createHash("sha256").update(JSON.stringify(b.elements)).digest("hex").slice(0, 16)}`);
    n++;
  }
  assert.equal(out.join(" "), golden);
  assert.equal(invalidRecipe({ ...surprise(1, { family: "retro" }), base: { ...surprise(1, { family: "retro" }).base, generator: 1 } }), null);
  assert.equal(invalidRecipe({ ...surprise(1, { family: "retro" }), base: { ...surprise(1, { family: "retro" }).base, generator: 3 } }), "unsupported generator version");
});
