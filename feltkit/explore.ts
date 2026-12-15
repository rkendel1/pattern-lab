/**
 * Community creations for Explore: what people chose to make public, newest first. Featured picks, the pattern of the
 * day, starters and palettes need no server (shared/explore.ts). There are no follower counts or likes here on
 * purpose: Explore is for finding something to play with.
 */
import { s } from "@feltdb/feltkit";
import { app, creations } from "./app.js";
import { headRecipe } from "./creations.js";

export const community = app.query({
  access: "explore.read",
  args: { family: s.optional(s.string({ maxLength: 20 })) },
  returns: s.array(s.object({ code: s.string(), title: s.string(), ownerName: s.string(), family: s.string(), recipe: s.string(), allowRemix: s.boolean(), remixOf: s.nullable(s.object({ creationId: s.string(), version: s.integer(), title: s.string(), ownerName: s.string() })), updatedAt: s.number() })),
  handler: async (ctx, { family }) => {
    const rows = (await ctx.db.find(creations, { visibility: "public" })).filter((r) => !family || r.family === family).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 40);
    return Promise.all(rows.map(async (r) => ({ code: r.shareCode!, title: r.title, ownerName: r.ownerName, family: r.family, recipe: await headRecipe(ctx, r), allowRemix: r.allowRemix, remixOf: r.remixOf ?? null, updatedAt: r.updatedAt })));
  },
});
