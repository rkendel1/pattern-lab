/**
 * Seeded 2-D gradient noise (Perlin's improved noise with hashed gradients), optionally periodic: with a period of
 * (px, py) lattice cells it repeats exactly, which is what makes contour and flow patterns seamless when they tile.
 */
import { hash32 } from "./rng.js";

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mod = (a: number, n: number) => ((a % n) + n) % n;

export type Noise = (x: number, y: number) => number;

/** Noise in about [-1, 1], lattice spacing 1. `period` (whole cells) makes it repeat. */
export function gradientNoise(seed: number, period?: { x: number; y: number }): Noise {
  const table = new Float32Array(512);
  for (let i = 0; i < 256; i++) {
    const a = (hash32(seed, "g", i) / 4294967296) * Math.PI * 2;
    table[i * 2] = Math.cos(a);
    table[i * 2 + 1] = Math.sin(a);
  }
  const grad = (ix: number, iy: number, dx: number, dy: number) => {
    if (period) (ix = mod(ix, period.x)), (iy = mod(iy, period.y));
    // A cheap integer hash of the lattice point (integer math only: the same on every engine).
    let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    const g = ((h ^ (h >>> 16)) & 255) * 2;
    return table[g]! * dx + table[g + 1]! * dy;
  };
  return (x, y) => {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const u = fade(fx), v = fade(fy);
    const n = lerp(lerp(grad(x0, y0, fx, fy), grad(x0 + 1, y0, fx - 1, fy), u), lerp(grad(x0, y0 + 1, fx, fy - 1), grad(x0 + 1, y0 + 1, fx - 1, fy - 1), u), v);
    return n * 1.414;
  };
}

/** Fractal sum of octaves (each octave doubles the frequency, so a periodic noise stays periodic). */
export function fbm(noise: Noise, octaves: number): Noise {
  return (x, y) => {
    let sum = 0, amp = 1, f = 1, norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * noise(x * f, y * f);
      norm += amp;
      amp *= 0.5;
      f *= 2;
    }
    return sum / norm;
  };
}
