/**
 * Creations and their history. A creation belongs to one person; its versions form a tree (going back to an earlier
 * version and saving starts a branch, and nothing is lost). Sharing is explicit: a creation is private until its owner
 * makes it reachable by a share code (link) or also lists it in Explore (public), and remixing needs the owner's
 * permission. A remix is a new creation, owned by the remixer, that keeps where it came from.
 */
import { fail, s, type Doc, type QueryCtx } from "@feltdb/feltkit";
import { app, creations, versions } from "./app.js";
import { invalidRecipe } from "../shared/engine/recipe.js";
import type { Recipe } from "../shared/engine/types.js";

const MAX_RECIPE = 512 * 1024;

function parseRecipe(json: string): Recipe {
  let r: Recipe;
  try {
    r = JSON.parse(json) as Recipe;
  } catch {
    return fail("INVALID_ARGUMENT", "That creation could not be read.");
  }
  const bad = invalidRecipe(r);
  if (bad) return fail("INVALID_ARGUMENT", `That creation is not valid (${bad}).`);
  return r;
}

export function shareCode(): string {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

const nameOf = (p: { id: string; displayName?: string }) => (p.displayName ?? p.id).slice(0, 80);

const Summary = s.object({
  id: s.string(),
  clientId: s.string(),
  title: s.string(),
  family: s.string(),
  head: s.integer(),
  versions: s.integer(),
  visibility: s.enum(["private", "link", "public"]),
  allowRemix: s.boolean(),
  shareCode: s.nullable(s.string()),
  remixOf: s.nullable(s.object({ creationId: s.string(), version: s.integer(), title: s.string(), ownerName: s.string() })),
  contributors: s.array(s.object({ id: s.string(), name: s.string() })),
  ownerName: s.string(),
  recipe: s.string(),
  updatedAt: s.number(),
});

type Row = Doc<typeof creations.shape>;

async function getOwned(ctx: QueryCtx, id: string): Promise<Row> {
  const row = await ctx.db.get(creations, id);
  if (!row || row.owner !== ctx.auth.requirePrincipal().id) return fail("NOT_FOUND", "There is no such creation.");
  return row;
}

export async function headRecipe(ctx: QueryCtx, row: Row): Promise<string> {
  const v = (await ctx.db.find(versions, { creationId: row.id, n: row.head }))[0];
  return v?.recipe ?? "";
}

function summary(row: Row, recipe: string, owner: boolean) {
  return {
    id: row.id,
    clientId: row.clientId,
    title: row.title,
    family: row.family,
    head: row.head,
    versions: row.versions,
    visibility: row.visibility,
    allowRemix: row.allowRemix,
    shareCode: owner ? (row.shareCode ?? null) : null,
    remixOf: row.remixOf ?? null,
    contributors: row.contributors ?? [],
    ownerName: row.ownerName,
    recipe,
    updatedAt: row.updatedAt,
  };
}

/**
 * Save: creates the creation (first save) or adds a version made from `parent` (default: the current head). Sending
 * the same recipe again (a retry) adds nothing.
 */
export const save = app.mutation({
  access: "creations.write",
  args: {
    clientId: s.string({ minLength: 1, maxLength: 64 }),
    title: s.string({ maxLength: 120 }),
    recipe: s.string({ maxLength: MAX_RECIPE }),
    parent: s.optional(s.integer({ minimum: 1 })),
    note: s.optional(s.string({ maxLength: 120 })),
    contributors: s.optional(s.array(s.object({ id: s.string({ maxLength: 120 }), name: s.string({ maxLength: 80 }) }), { maxItems: 50 })),
  },
  returns: s.object({ id: s.string(), version: s.integer() }),
  capability: { name: "creations.save", description: "Save a pattern recipe as a new creation or a new version of one." },
  handler: async (ctx, a) => {
    const me = ctx.auth.requirePrincipal();
    const r = parseRecipe(a.recipe);
    const now = Date.now();
    const existing = (await ctx.db.find(creations, { owner: me.id, clientId: a.clientId }))[0];
    if (!existing) {
      const id = await ctx.db.insert(creations, {
        owner: me.id,
        ownerName: nameOf(me),
        clientId: a.clientId,
        title: a.title || "Untitled",
        family: r.base.family,
        head: 1,
        versions: 1,
        visibility: "private",
        allowRemix: false,
        ...(a.contributors?.length ? { contributors: a.contributors } : {}),
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert(versions, { creationId: id, n: 1, parent: 0, recipe: a.recipe, note: a.note ?? "", createdAt: now });
      return { id, version: 1 };
    }
    const head = (await ctx.db.find(versions, { creationId: existing.id, n: existing.head }))[0];
    if (head && head.recipe === a.recipe && (a.parent ?? existing.head) === existing.head) return { id: existing.id, version: existing.head };
    const parent = a.parent ?? existing.head;
    if (parent > existing.versions) return fail("INVALID_ARGUMENT", "That version does not exist.");
    const n = existing.versions + 1;
    await ctx.db.insert(versions, { creationId: existing.id, n, parent, recipe: a.recipe, note: a.note ?? "", createdAt: now });
    await ctx.db.patch(creations, existing.id, { head: n, versions: n, title: a.title || existing.title, family: r.base.family, updatedAt: now, ...(a.contributors?.length ? { contributors: a.contributors } : {}) });
    return { id: existing.id, version: n };
  },
});

export const list = app.query({
  access: "creations.read",
  returns: s.array(Summary),
  capability: { name: "creations.list", description: "List my saved creations, newest first." },
  handler: async (ctx) => {
    const me = ctx.auth.requirePrincipal();
    const rows = (await ctx.db.find(creations, { owner: me.id })).sort((a, b) => b.updatedAt - a.updatedAt);
    return Promise.all(rows.map(async (r) => summary(r, await headRecipe(ctx, r), true)));
  },
});

export const get = app.query({
  access: "creations.read",
  args: { id: s.string() },
  returns: Summary,
  handler: async (ctx, { id }) => {
    const row = await getOwned(ctx, id);
    return summary(row, await headRecipe(ctx, row), true);
  },
});

/** The version tree of one of my creations (to browse, compare and branch). */
export const history = app.query({
  access: "creations.read",
  args: { id: s.string() },
  returns: s.array(s.object({ n: s.integer(), parent: s.integer(), recipe: s.string(), note: s.string(), createdAt: s.number() })),
  handler: async (ctx, { id }) => {
    await getOwned(ctx, id);
    const rows = await ctx.db.find(versions, { creationId: id }, { orderBy: [{ field: "n", direction: "asc" }] });
    return rows.map((v) => ({ n: v.n, parent: v.parent, recipe: v.recipe, note: v.note, createdAt: v.createdAt }));
  },
});

/** Go back to a version: it becomes the head; the next save branches from it. Nothing is deleted. */
export const checkout = app.mutation({
  access: "creations.write",
  args: { id: s.string(), version: s.integer({ minimum: 1 }) },
  handler: async (ctx, { id, version }) => {
    const row = await getOwned(ctx, id);
    if (version > row.versions) return fail("INVALID_ARGUMENT", "That version does not exist.");
    await ctx.db.patch(creations, id, { head: version, updatedAt: Date.now() });
    return { head: version };
  },
});

/** A copy of one of my creations (its current version), with its own history from here. */
export const duplicate = app.mutation({
  access: "creations.write",
  args: { id: s.string(), clientId: s.string({ minLength: 1, maxLength: 64 }) },
  returns: s.object({ id: s.string() }),
  handler: async (ctx, { id, clientId }) => {
    const me = ctx.auth.requirePrincipal();
    const row = await getOwned(ctx, id);
    const recipe = await headRecipe(ctx, row);
    const again = (await ctx.db.find(creations, { owner: me.id, clientId }))[0];
    if (again) return { id: again.id };
    const now = Date.now();
    const copy = await ctx.db.insert(creations, { owner: me.id, ownerName: row.ownerName, clientId, title: `${row.title} (copy)`.slice(0, 120), family: row.family, head: 1, versions: 1, visibility: "private", allowRemix: false, ...(row.remixOf ? { remixOf: row.remixOf } : {}), createdAt: now, updatedAt: now });
    await ctx.db.insert(versions, { creationId: copy, n: 1, parent: 0, recipe, note: `Copy of version ${row.head}`, createdAt: now });
    return { id: copy };
  },
});

/** Who can see it. Making it private again drops the share code: old links stop working. */
export const share = app.mutation({
  access: "creations.write",
  args: { id: s.string(), visibility: s.enum(["private", "link", "public"]), allowRemix: s.boolean() },
  returns: s.object({ shareCode: s.nullable(s.string()) }),
  capability: { name: "creations.share", description: "Make a creation private, reachable by link, or public in Explore; allow or forbid remixes." },
  handler: async (ctx, a) => {
    const row = await getOwned(ctx, a.id);
    const code = a.visibility === "private" ? null : (row.shareCode ?? shareCode());
    await ctx.db.patch(creations, a.id, { visibility: a.visibility, allowRemix: a.allowRemix, shareCode: code ?? undefined, updatedAt: Date.now() });
    return { shareCode: code };
  },
});

async function shared(ctx: QueryCtx, code: string): Promise<Row | null> {
  if (!/^[0-9a-f]{32}$/.test(code)) return null;
  const row = (await ctx.db.find(creations, { shareCode: code }))[0];
  return row && row.visibility !== "private" ? row : null;
}

/** Open a creation someone shared (by its code): what it is and who made it; never their other creations. */
export const open = app.query({
  access: "creations.read",
  args: { code: s.string({ maxLength: 64 }) },
  returns: s.object({ title: s.string(), ownerName: s.string(), recipe: s.string(), allowRemix: s.boolean(), version: s.integer(), remixOf: s.nullable(s.object({ creationId: s.string(), version: s.integer(), title: s.string(), ownerName: s.string() })) }),
  handler: async (ctx, { code }) => {
    const row = await shared(ctx, code);
    if (!row) return fail("NOT_FOUND", "That link doesn't open anything (it may have been made private).");
    return { title: row.title, ownerName: row.ownerName, recipe: await headRecipe(ctx, row), allowRemix: row.allowRemix, version: row.head, remixOf: row.remixOf ?? null };
  },
});

/** Remix a shared creation: a new creation of mine, starting from its current version, that remembers its origin. */
export const remix = app.mutation({
  access: "creations.write",
  args: { code: s.string({ maxLength: 64 }), clientId: s.string({ minLength: 1, maxLength: 64 }) },
  returns: s.object({ id: s.string() }),
  capability: { name: "creations.remix", description: "Make my own copy of a creation someone shared with remixing allowed; the original is kept and credited." },
  handler: async (ctx, { code, clientId }) => {
    const me = ctx.auth.requirePrincipal();
    const row = await shared(ctx, code);
    if (!row) return fail("NOT_FOUND", "That link doesn't open anything (it may have been made private).");
    if (!row.allowRemix && row.owner !== me.id) return fail("FORBIDDEN", `${row.ownerName} hasn't allowed remixes of this one.`);
    const again = (await ctx.db.find(creations, { owner: me.id, clientId }))[0];
    if (again) return { id: again.id };
    const recipe = await headRecipe(ctx, row);
    const now = Date.now();
    const id = await ctx.db.insert(creations, {
      owner: me.id,
      ownerName: nameOf(me),
      clientId,
      title: `Remix of ${row.title}`.slice(0, 120),
      family: row.family,
      head: 1,
      versions: 1,
      visibility: "private",
      allowRemix: false,
      remixOf: { creationId: row.id, version: row.head, title: row.title, ownerName: row.ownerName },
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert(versions, { creationId: id, n: 1, parent: 0, recipe, note: `Remixed from ${row.ownerName}'s ${row.title}`.slice(0, 120), createdAt: now });
    return { id };
  },
});

export const remove = app.mutation({
  access: "creations.write",
  args: { id: s.string() },
  handler: async (ctx, { id }) => {
    await getOwned(ctx, id);
    for (const v of await ctx.db.find(versions, { creationId: id })) await ctx.db.delete(versions, v.id);
    await ctx.db.delete(creations, id);
    return { ok: true };
  },
});
