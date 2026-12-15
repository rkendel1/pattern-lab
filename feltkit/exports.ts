/**
 * Digital exports: the recipe rendered on the server at the export's own size (shared/exports.ts), stored in the
 * files service, returned as a link that expires in an hour. Unsaved work can be exported too: the recipe is the
 * whole artwork, and it is checked before anything is drawn.
 */
import { fail, s } from "@feltdb/feltkit";
import { app, exportsLog } from "./app.js";
import { api } from "./_generated/api.js";
import { renderRecipe } from "./render/pattern.js";
import { EXPORTS, MAX_PIXELS, MAX_SIDE, exportById } from "../shared/exports.js";
import { invalidRecipe } from "../shared/engine/recipe.js";
import type { Recipe } from "../shared/engine/types.js";

export const remember = app.mutation({
  access: "exports.write",
  visibility: "internal",
  args: { kind: s.string(), fileId: s.string(), widthPx: s.integer(), heightPx: s.integer(), bytes: s.integer(), sha256: s.string() },
  handler: async (ctx, a) => {
    await ctx.db.insert(exportsLog, { owner: ctx.auth.requirePrincipal().id, ...a, createdAt: Date.now() });
  },
});

export const render = app.action({
  access: "exports.write",
  quota: [{ per: "principal", limit: 10, windowMs: 60_000 }],
  args: {
    recipe: s.string({ maxLength: 512 * 1024 }),
    kind: s.enum(EXPORTS.map((e) => e.id) as [string, ...string[]]),
    title: s.optional(s.string({ maxLength: 120 })),
    /** For "png": a custom size (both sides at most 8000 px, 48 MP in all). */
    widthPx: s.optional(s.integer({ minimum: 64, maximum: MAX_SIDE })),
    heightPx: s.optional(s.integer({ minimum: 64, maximum: MAX_SIDE })),
  },
  returns: s.object({ url: s.string(), expiresAt: s.string(), fileId: s.string(), widthPx: s.integer(), heightPx: s.integer(), bytes: s.integer(), sha256: s.string(), seamless: s.boolean() }),
  capability: { name: "exports.render", description: "Render a pattern as a PNG: high resolution, social post, wallpaper, or a seamless tile when the pattern really repeats." },
  handler: async (ctx, a) => {
    let recipe: Recipe;
    try {
      recipe = JSON.parse(a.recipe) as Recipe;
    } catch {
      return fail("INVALID_ARGUMENT", "That pattern could not be read.");
    }
    const bad = invalidRecipe(recipe);
    if (bad) return fail("INVALID_ARGUMENT", `That pattern is not valid (${bad}).`);
    const kind = exportById(a.kind)!;
    if (kind.price) return fail("FAILED_PRECONDITION", "That download is not available yet.");
    const w = a.kind === "png" && a.widthPx ? a.widthPx : kind.widthPx;
    const h = a.kind === "png" && a.heightPx ? a.heightPx : kind.heightPx;
    if (w * h > MAX_PIXELS) return fail("INVALID_ARGUMENT", "That size is too big (48 megapixels at most).");
    let r;
    try {
      r = await renderRecipe(recipe, w, h, { tile: a.kind === "tile", ppi: 300 });
    } catch (e) {
      if (e instanceof RangeError) return fail("FAILED_PRECONDITION", e.message);
      throw e;
    }
    const name = `${(a.title || "pattern").replace(/[^A-Za-z0-9]+/g, "-").slice(0, 60) || "pattern"}-${a.kind}-${r.widthPx}x${r.heightPx}.png`;
    const file = await ctx.services.files.upload({ name, contentType: "image/png", content: r.bytes, metadata: { kind: a.kind, widthPx: r.widthPx, heightPx: r.heightPx } });
    await ctx.runMutation(api.exports.remember, { kind: a.kind, fileId: file.id, widthPx: r.widthPx, heightPx: r.heightPx, bytes: r.bytes.length, sha256: r.sha256 });
    const link = await ctx.services.files.link(file.id, { expiresInSeconds: 3600, disposition: "attachment" });
    return { url: link.url, expiresAt: link.expiresAt, fileId: file.id, widthPx: r.widthPx, heightPx: r.heightPx, bytes: r.bytes.length, sha256: r.sha256, seamless: a.kind === "tile" };
  },
});
