/**
 * Deterministic randomness. Nothing in the engine calls Math.random: every random choice comes from a generator seeded
 * by hashing the creation's seed with a key that names the choice (and, for local choices, where it is), so the same
 * recipe always makes the same artwork, and re-rolling one place leaves every other place as it was.
 */

/** 32-bit FNV-1a over the parts, finished with murmur3's mixer. Strings and numbers both hash by their text. */
export function hash32(...parts: Array<string | number>): number {
  let h = 0x811c9dc5;
  for (const part of parts) {
    const s = typeof part === "number" ? (Number.isInteger(part) ? String(part) : part.toFixed(6)) : part;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0x1f; // separator, so ("ab","c") and ("a","bc") differ
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export interface Rand {
  /** [0, 1) */
  (): number;
  range(a: number, b: number): number;
  /** An integer in [a, b] (both included). */
  int(a: number, b: number): number;
  pick<T>(items: readonly T[]): T;
  chance(p: number): boolean;
  /** A sign, ±1. */
  sign(): number;
}

/** mulberry32: small, fast, and identical on every JavaScript engine (integer arithmetic only). */
export function rand(seed: number): Rand {
  let a = seed >>> 0;
  const next = (() => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rand;
  next.range = (lo, hi) => lo + (hi - lo) * next();
  next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  next.pick = (items) => items[Math.floor(next() * items.length)]!;
  next.chance = (p) => next() < p;
  next.sign = () => (next() < 0.5 ? -1 : 1);
  return next;
}

/** A new random seed for "Surprise me" and friends: the only place randomness enters, and it is then saved. */
export function freshSeed(): number {
  const c = globalThis.crypto as { getRandomValues?(a: Uint32Array): Uint32Array } | undefined;
  if (c?.getRandomValues) return c.getRandomValues(new Uint32Array(1))[0]!;
  return hash32(Date.now(), performance.now());
}
