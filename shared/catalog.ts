/**
 * What Pattern Lab sells, and for how much. Pattern Lab owns its product choices and prices; the order lifecycle,
 * payment and fulfilment are the shared commerce service's (feltkit/orders.ts, @feltdb/commerce/feltkit), and the
 * vendor integration is @appport/prodigi's.
 *
 * Every SKU and attribute here is one Color Anything verified against Prodigi's sandbox (product details and quotes,
 * 2026-12-14), re-checked for Pattern Lab by scripts/prodigi-sandbox.mts (docs/evidence/prodigi-sandbox.json). Only
 * those are offered. Later candidates (blankets, cushions, tapestries, notebooks, cards, wrapping paper, bags) are not
 * listed until they are verified the same way.
 */
export const STORE_CURRENCY = "USD";

export const SELL_TO: readonly { code: string; name: string }[] = [
  { code: "US", name: "United States" },
  { code: "CA", name: "Canada" },
  { code: "GB", name: "United Kingdom" },
  { code: "AU", name: "Australia" },
  { code: "DE", name: "Germany" },
  { code: "FR", name: "France" },
  { code: "NL", name: "Netherlands" },
];

export type Kind = "poster" | "framed" | "canvas" | "phone-case";

export const KIND_TITLES: Record<Kind, string> = { poster: "Poster", framed: "Framed print", canvas: "Canvas", "phone-case": "Phone case" };

export interface Product {
  id: string;
  kind: Kind;
  label: string;
  detail?: string;
  /** Physical size, short and long side, inches (the vendor's print area decides the exact pixels). */
  shortIn: number;
  longIn: number;
  /** Wall art can hang either way; a phone case cannot turn. */
  turnable: boolean;
  retailUsd: number;
  productionDays: [number, number];
  source: { provider: "prodigi"; sku: string; attributes: Record<string, string> };
}

const prodigi = (sku: string, attributes: Record<string, string> = {}) => ({ provider: "prodigi" as const, sku, attributes });
const phone = (code: string, name: string, model: string, w: number, h: number): Product => ({ id: `case-${code.toLowerCase()}`, kind: "phone-case", label: name, detail: "Gloss snap case", shortIn: w, longIn: h, turnable: false, retailUsd: 2900, productionDays: [2, 4], source: prodigi(`GLOBAL-TECH-${code}-CS-G`, { brand: "Apple", finish: "gloss", size: model, style: "Snap" }) });

export const PRODUCTS: readonly Product[] = [
  { id: "poster-11x14", kind: "poster", label: "11 × 14 in", shortIn: 11, longIn: 14, turnable: true, retailUsd: 2400, productionDays: [1, 4], source: prodigi("GLOBAL-BLP-11X14") },
  { id: "poster-18x24", kind: "poster", label: "18 × 24 in", shortIn: 18, longIn: 24, turnable: true, retailUsd: 3400, productionDays: [1, 4], source: prodigi("GLOBAL-BLP-18X24") },
  { id: "framed-11x14-black", kind: "framed", label: "11 × 14 in", detail: "Black frame", shortIn: 11, longIn: 14, turnable: true, retailUsd: 7900, productionDays: [4, 4], source: prodigi("GLOBAL-CFP-11X14", { color: "black" }) },
  { id: "framed-12x16-black", kind: "framed", label: "30 × 40 cm", detail: "Black frame", shortIn: 11.8, longIn: 15.7, turnable: true, retailUsd: 8900, productionDays: [4, 4], source: prodigi("GLOBAL-CFP-12X16", { color: "black" }) },
  { id: "canvas-12x16", kind: "canvas", label: "12 × 16 in", detail: "Mirrored edges", shortIn: 12, longIn: 16, turnable: true, retailUsd: 6900, productionDays: [3, 5], source: prodigi("GLOBAL-CAN-12X16", { wrap: "MirrorWrap" }) },
  { id: "canvas-16x20", kind: "canvas", label: "16 × 20 in", detail: "Mirrored edges", shortIn: 16, longIn: 20, turnable: true, retailUsd: 8500, productionDays: [3, 5], source: prodigi("GLOBAL-CAN-16X20", { wrap: "MirrorWrap" }) },
  phone("IP17PR", "iPhone 17 Pro", "iphone 17 pro", 4.1, 6.9),
  phone("IP17", "iPhone 17", "iphone 17", 4.1, 7.0),
  phone("IP16PR", "iPhone 16 Pro", "iphone 16 pro", 4.0, 6.8),
  phone("IP15", "iPhone 15", "iphone 15", 4.0, 6.8),
];

export const productById = (id: string): Product | undefined => PRODUCTS.find((p) => p.id === id);
export const productTitle = (p: Product): string => `${KIND_TITLES[p.kind]}, ${p.label}${p.detail ? `, ${p.detail}` : ""}`;

/**
 * How a pattern is laid out on a product: never stretched. The page is the product's own shape (portrait or, for wall
 * art, landscape if chosen); the pattern fills it at the chosen `scale` (1 = the shorter side shows what the phone's
 * square canvas shows; 2 = twice as many repeats).
 */
export function pageFor(p: Product, orientation: "portrait" | "landscape"): { widthIn: number; heightIn: number } {
  return orientation === "landscape" && p.turnable ? { widthIn: p.longIn, heightIn: p.shortIn } : { widthIn: p.shortIn, heightIn: p.longIn };
}
