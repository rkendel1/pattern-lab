/** Geometry on flat point arrays [x0, y0, x1, y1, …], in world units. */

export type Path = number[];

export const TAU = Math.PI * 2;

export function circle(cx: number, cy: number, r: number, segments = 0): Path {
  const n = segments || Math.max(12, Math.min(96, Math.round(r * 160)));
  const out: Path = [];
  for (let i = 0; i < n; i++) out.push(cx + r * Math.cos((i / n) * TAU), cy + r * Math.sin((i / n) * TAU));
  return out;
}

export function polygon(cx: number, cy: number, r: number, sides: number, rot = 0): Path {
  const out: Path = [];
  for (let i = 0; i < sides; i++) out.push(cx + r * Math.cos(rot + (i / sides) * TAU), cy + r * Math.sin(rot + (i / sides) * TAU));
  return out;
}

export function arc(cx: number, cy: number, r: number, a0: number, a1: number, step = 0.06): Path {
  const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / step));
  const out: Path = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return out;
}

/** The band between two radii from a0 to a1, as one closed ring. */
export function annulusSector(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): Path {
  const outer = arc(cx, cy, r1, a0, a1);
  const inner = arc(cx, cy, r0, a1, a0);
  return r0 > 0 ? outer.concat(inner) : outer.concat([cx, cy]);
}

/** A leaf: two arcs between base and tip, `w` its half-width as a fraction of its length. */
export function leaf(x0: number, y0: number, x1: number, y1: number, w: number, n = 10): Path {
  const dx = x1 - x0, dy = y1 - y0, nx = -dy, ny = dx;
  const out: Path = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, b = Math.sin(t * Math.PI) * w;
    out.push(x0 + dx * t + nx * b, y0 + dy * t + ny * b);
  }
  for (let i = n - 1; i > 0; i--) {
    const t = i / n, b = Math.sin(t * Math.PI) * w;
    out.push(x0 + dx * t - nx * b, y0 + dy * t - ny * b);
  }
  return out;
}

/** Splits segments longer than `maxSeg`, so a warp bends straight lines smoothly. */
export function resample(p: Path, maxSeg: number, closed: boolean): Path {
  const n = p.length / 2;
  if (n < 2) return p;
  const out: Path = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const ax = p[i * 2]!, ay = p[i * 2 + 1]!;
    const j = (i + 1) % n;
    const bx = p[j * 2]!, by = p[j * 2 + 1]!;
    const len = Math.hypot(bx - ax, by - ay);
    const k = Math.max(1, Math.ceil(len / maxSeg));
    for (let s = 0; s < k; s++) out.push(ax + ((bx - ax) * s) / k, ay + ((by - ay) * s) / k);
  }
  if (!closed) out.push(p[(n - 1) * 2]!, p[(n - 1) * 2 + 1]!);
  return out;
}

/** Chaikin corner cutting, for organic outlines. */
export function chaikin(p: Path, rounds: number, closed: boolean): Path {
  let cur = p;
  for (let r = 0; r < rounds; r++) {
    const n = cur.length / 2, out: Path = [];
    const segs = closed ? n : n - 1;
    if (!closed) out.push(cur[0]!, cur[1]!);
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % n;
      const ax = cur[i * 2]!, ay = cur[i * 2 + 1]!, bx = cur[j * 2]!, by = cur[j * 2 + 1]!;
      out.push(ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25, ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75);
    }
    if (!closed) out.push(cur[(n - 1) * 2]!, cur[(n - 1) * 2 + 1]!);
    cur = out;
  }
  return cur;
}

/** Signed area (positive counter-clockwise in a y-up frame). */
export function area(p: Path): number {
  let a = 0;
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += p[i * 2]! * p[j * 2 + 1]! - p[j * 2]! * p[i * 2 + 1]!;
  }
  return a / 2;
}

/** The same ring wound positively, so many rings fill as their union under the non-zero rule. */
export function positive(p: Path): Path {
  if (area(p) >= 0) return p;
  const out: Path = [];
  for (let i = p.length / 2 - 1; i >= 0; i--) out.push(p[i * 2]!, p[i * 2 + 1]!);
  return out;
}

export function centroidOf(paths: Path[]): [number, number] {
  let sx = 0, sy = 0, n = 0;
  for (const p of paths) for (let i = 0; i < p.length; i += 2) (sx += p[i]!), (sy += p[i + 1]!), n++;
  return n ? [sx / n, sy / n] : [0, 0];
}

export function insetPolygon(p: Path, cx: number, cy: number, f: number): Path {
  const out: Path = [];
  for (let i = 0; i < p.length; i += 2) out.push(cx + (p[i]! - cx) * f, cy + (p[i + 1]! - cy) * f);
  return out;
}

/**
 * Keeps the part of a ring (Sutherland–Hodgman) or polyline on the side of the line where nx·x + ny·y ≤ c.
 * A polyline can come back in pieces.
 */
export function clipHalfPlane(p: Path, closed: boolean, nx: number, ny: number, c: number): Path[] {
  const n = p.length / 2;
  const inside = (i: number) => nx * p[i * 2]! + ny * p[i * 2 + 1]! <= c;
  const cross = (i: number, j: number): [number, number] => {
    const ax = p[i * 2]!, ay = p[i * 2 + 1]!, bx = p[j * 2]!, by = p[j * 2 + 1]!;
    const da = nx * ax + ny * ay - c, db = nx * bx + ny * by - c;
    const t = da / (da - db);
    return [ax + (bx - ax) * t, ay + (by - ay) * t];
  };
  if (closed) {
    const out: Path = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = inside(i), b = inside(j);
      if (a) out.push(p[i * 2]!, p[i * 2 + 1]!);
      if (a !== b) out.push(...cross(i, j));
    }
    return out.length >= 6 ? [out] : [];
  }
  const pieces: Path[] = [];
  let cur: Path = [];
  for (let i = 0; i < n; i++) {
    if (inside(i)) {
      if (!cur.length && i > 0) cur.push(...cross(i - 1, i));
      cur.push(p[i * 2]!, p[i * 2 + 1]!);
    } else if (cur.length) {
      cur.push(...cross(i - 1, i));
      pieces.push(cur);
      cur = [];
    }
  }
  if (cur.length >= 4) pieces.push(cur);
  return pieces.filter((q) => q.length >= 4);
}

export function bboxOf(paths: Path[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of paths)
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i]!, y = p[i + 1]!;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  return { x0, y0, x1, y1 };
}

export function pointInRing(x: number, y: number, p: Path): boolean {
  let inside = false;
  const n = p.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = p[i * 2]!, yi = p[i * 2 + 1]!, xj = p[j * 2]!, yj = p[j * 2 + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distToPolyline(x: number, y: number, p: Path, closed: boolean): number {
  let best = Infinity;
  const n = p.length / 2;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    const ax = p[i * 2]!, ay = p[i * 2 + 1]!, bx = p[j * 2]!, by = p[j * 2 + 1]!;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}
