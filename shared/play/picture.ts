/**
 * A picture of a pattern made on the phone itself, to show someone (Messages, AirDrop, a photo album): no account,
 * no connection, no server. The scene is drawn by the same rasteriser as prints (@feltdb/raster/raster, which has no
 * Node imports) and written as a PNG with uncompressed ("stored") deflate blocks, which needs no zlib. The file is
 * larger than a compressed PNG (about 3 bytes a pixel) but exactly as sharp; print files are made on the server.
 */
// The installed @feltdb/raster, by path: the phone's bundler resolves packages only from the generated native project,
// whose native.json takes published npm versions only, and @feltdb/raster is not published (docs/architecture.md,
// "Platform gaps"). The path is the same package the server uses; no copy of its code is kept here.
import { rasterize } from "../../node_modules/@feltdb/raster/dist/src/raster.js";
import { build } from "../engine/recipe.js";
import { toScene } from "../engine/scene.js";
import { frameFor, type Recipe } from "../engine/types.js";

let CRC: Uint32Array | null = null;
function crc32(bytes: Uint8Array, start: number, end: number): number {
  if (!CRC) {
    CRC = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** PNG bytes of raw RGB rows (each `width * 3` bytes). */
export function encodePng(rgb: Uint8Array, width: number, height: number): Uint8Array {
  const row = width * 3 + 1;
  const raw = row * height;
  const MAX = 65535;
  const blocks = Math.max(1, Math.ceil(raw / MAX));
  const zlibLen = 2 + raw + blocks * 5 + 4;
  const chunks = 8 + (12 + 13) + (12 + zlibLen) + 12;
  const out = new Uint8Array(chunks);
  const dv = new DataView(out.buffer);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  let p = 8;
  const chunk = (type: string, len: number, fill: (at: number) => void) => {
    dv.setUint32(p, len);
    for (let i = 0; i < 4; i++) out[p + 4 + i] = type.charCodeAt(i);
    fill(p + 8);
    dv.setUint32(p + 8 + len, crc32(out, p + 4, p + 8 + len));
    p += 12 + len;
  };
  chunk("IHDR", 13, (at) => {
    dv.setUint32(at, width);
    dv.setUint32(at + 4, height);
    out.set([8, 2, 0, 0, 0], at + 8); // 8-bit RGB, no interlace
  });
  chunk("IDAT", zlibLen, (at) => {
    out[at] = 0x78;
    out[at + 1] = 0x01;
    let q = at + 2;
    let a = 1, b = 0; // adler-32
    let left = raw, y = 0, x = 0; // position in the filtered stream (x = byte in row, 0 = filter byte)
    for (let blk = 0; blk < blocks; blk++) {
      const n = Math.min(MAX, left);
      left -= n;
      out[q] = left === 0 ? 1 : 0;
      out[q + 1] = n & 0xff;
      out[q + 2] = n >>> 8;
      out[q + 3] = ~n & 0xff;
      out[q + 4] = (~n >>> 8) & 0xff;
      q += 5;
      for (let i = 0; i < n; i++) {
        const v = x === 0 ? 0 : rgb[y * width * 3 + x - 1]!;
        out[q++] = v;
        a = (a + v) % 65521;
        b = (b + a) % 65521;
        if (++x === row) (x = 0), y++;
      }
    }
    dv.setUint32(q, ((b << 16) | a) >>> 0);
  });
  chunk("IEND", 0, () => {});
  return out;
}

/** The pattern at `width` × `height` pixels, as PNG bytes (the page shape decides how much pattern shows). */
export function picture(recipe: Recipe, width: number, height: number): Uint8Array {
  const built = build(recipe, frameFor(width / height), { maxSeg: 0.01 });
  const scene = toScene(built, width, height, { cull: true, minStrokePx: 0.8 });
  const rgb = new Uint8Array(width * height * 3);
  rasterize(scene, (strip, y0, n) => rgb.set(strip.subarray(0, n * width * 3), y0 * width * 3));
  return encodePng(rgb, width, height);
}
