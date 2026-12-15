/**
 * Digital exports: what sizes exist, and what each is. Every export is rendered from the recipe at its own size and
 * shape (more pattern on a wider page, never a stretched picture). A seamless tile is offered only when the creation
 * really repeats (shared/engine/recipe.ts tileable): a picture that merely looks repetitive is not called seamless.
 */
export interface ExportKind {
  id: "png" | "social-portrait" | "social-square" | "wallpaper-phone" | "wallpaper-desktop" | "tile";
  label: string;
  widthPx: number;
  heightPx: number;
  detail: string;
  /**
   * Digital products: null is free (every export today). A one-time price marks a paid digital product (a premium
   * size, a licensed file); there is deliberately no subscription. A priced export is refused by the server until a
   * digital checkout exists: the shared commerce service sells physical products only.
   */
  price: null | { kind: "one-time"; usd: number };
}

export const EXPORTS: readonly ExportKind[] = [
  { id: "png", label: "High resolution", widthPx: 4096, heightPx: 4096, detail: "4096 × 4096 PNG", price: null },
  { id: "social-portrait", label: "Social post", widthPx: 1080, heightPx: 1350, detail: "1080 × 1350 (4:5)", price: null },
  { id: "social-square", label: "Square post", widthPx: 1080, heightPx: 1080, detail: "1080 × 1080", price: null },
  { id: "wallpaper-phone", label: "Phone wallpaper", widthPx: 1290, heightPx: 2796, detail: "1290 × 2796", price: null },
  { id: "wallpaper-desktop", label: "Desktop wallpaper", widthPx: 3840, heightPx: 2160, detail: "3840 × 2160 (4K)", price: null },
  { id: "tile", label: "Seamless tile", widthPx: 2048, heightPx: 2048, detail: "One repeat, 2048 px wide; tiles edge to edge", price: null },
];

export const exportById = (id: string) => EXPORTS.find((e) => e.id === id);

/** The largest export the server makes (pixels on a side, and in all). */
export const MAX_SIDE = 8000;
export const MAX_PIXELS = 48_000_000;
