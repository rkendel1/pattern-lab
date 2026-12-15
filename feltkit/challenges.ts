/**
 * Pattern challenges: one person picks a starting pattern and sends a link; everyone gets exactly the same start
 * (generator, version, seed, parameters, palette) and plays with their own copy. While the challenge is open nobody
 * sees anyone else's entry (only how many there are); when the host opens voting, everyone sees all entries and has one
 * vote (not for their own); closing shows the results.
 *
 * An entry must grow from the start: its base must be the start's base, exactly. What was done to it is the entry.
 */
import { fail, s, type Doc, type MutationCtx, type QueryCtx } from "@feltdb/feltkit";
import { app, challenges, entries, votes } from "./app.js";
import { invalidRecipe } from "../shared/engine/recipe.js";
import type { Recipe } from "../shared/engine/types.js";

type ChallengeRow = Doc<typeof challenges.shape>;

const nameOf = (p: { id: string; displayName?: string }) => (p.displayName ?? p.id).slice(0, 80);
const canonical = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

const Entry = s.object({ id: s.string(), name: s.string(), recipe: s.string(), mine: s.boolean(), votes: s.nullable(s.integer()), updatedAt: s.number() });
const View = s.object({
  id: s.string(),
  title: s.string(),
  hostName: s.string(),
  start: s.string(),
  status: s.enum(["open", "voting", "closed"]),
  entryCount: s.integer(),
  entries: s.array(Entry),
  youAreHost: s.boolean(),
  yourVote: s.nullable(s.string()),
});

function who(ctx: QueryCtx, row: ChallengeRow): { key: string; host: boolean } {
  const p = ctx.auth.requirePrincipal() as { id: string; guest?: unknown };
  if (p.id === row.hostId) return { key: p.id, host: true };
  if (p.guest) return { key: p.id, host: false };
  return fail("NOT_FOUND", "There is no such challenge.");
}

async function load(ctx: QueryCtx, id: string) {
  const row = await ctx.db.get(challenges, id);
  if (!row) return fail("NOT_FOUND", "There is no such challenge.");
  return { row, me: who(ctx, row) };
}

async function view(ctx: QueryCtx, row: ChallengeRow, me: { key: string; host: boolean }) {
  const all = await ctx.db.find(entries, { challengeId: row.id });
  const allVotes = await ctx.db.find(votes, { challengeId: row.id });
  const reveal = row.status !== "open";
  const counts = new Map<string, number>();
  for (const v of allVotes) counts.set(v.entryId, (counts.get(v.entryId) ?? 0) + 1);
  const shown = (reveal ? all : all.filter((e) => e.participant === me.key)).sort((a, b) => (row.status === "closed" ? (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) : a.updatedAt - b.updatedAt));
  return {
    id: row.id,
    title: row.title,
    hostName: row.hostName,
    start: row.start,
    status: row.status,
    entryCount: all.length,
    entries: shown.map((e) => ({ id: e.id, name: e.name, recipe: e.recipe, mine: e.participant === me.key, votes: row.status === "closed" ? (counts.get(e.id) ?? 0) : null, updatedAt: e.updatedAt })),
    youAreHost: me.host,
    yourVote: allVotes.find((v) => v.voter === me.key)?.entryId ?? null,
  };
}

async function link(ctx: MutationCtx, id: string) {
  const l = await ctx.grants.guestLink(challenges, id, { label: "challenge" });
  return { url: `${l.url}&challenge=${encodeURIComponent(id)}`, expiresAt: l.expiresAt };
}

export const start = app.mutation({
  access: "challenges.host",
  args: { title: s.string({ maxLength: 120 }), recipe: s.string({ maxLength: 512 * 1024 }) },
  returns: s.object({ challengeId: s.string(), link: s.object({ url: s.string(), expiresAt: s.string() }) }),
  capability: { name: "challenges.start", description: "Start a pattern challenge: everyone gets the same starting pattern, then the group votes." },
  handler: async (ctx, a) => {
    let r: Recipe;
    try {
      r = JSON.parse(a.recipe) as Recipe;
    } catch {
      return fail("INVALID_ARGUMENT", "That pattern could not be read.");
    }
    const bad = invalidRecipe(r);
    if (bad) return fail("INVALID_ARGUMENT", `That pattern is not valid (${bad}).`);
    // The start is the base only: everyone begins from the same untouched pattern.
    const startRecipe = JSON.stringify({ ...r, ops: [] });
    const me = ctx.auth.requirePrincipal();
    const now = Date.now();
    const id = await ctx.db.insert(challenges, { hostId: me.id, hostName: nameOf(me), title: a.title || "Pattern challenge", start: startRecipe, status: "open", createdAt: now, updatedAt: now });
    return { challengeId: id, link: await link(ctx, id) };
  },
});

export const invite = app.mutation({
  access: "challenges.host",
  args: { challengeId: s.string() },
  returns: s.object({ url: s.string(), expiresAt: s.string() }),
  handler: async (ctx, { challengeId }) => {
    const { me } = await load(ctx, challengeId);
    if (!me.host) return fail("NOT_FOUND", "There is no such challenge.");
    return link(ctx, challengeId);
  },
});

export const mine = app.query({
  access: "challenges.host",
  returns: s.array(s.object({ id: s.string(), title: s.string(), status: s.enum(["open", "voting", "closed"]), start: s.string(), updatedAt: s.number() })),
  handler: async (ctx) => {
    const me = ctx.auth.requirePrincipal();
    return (await ctx.db.find(challenges, { hostId: me.id })).sort((a, b) => b.updatedAt - a.updatedAt).map((c) => ({ id: c.id, title: c.title, status: c.status, start: c.start, updatedAt: c.updatedAt }));
  },
});

export const get = app.query({
  access: "challenges.play",
  args: { challengeId: s.string() },
  resource: { collection: challenges, id: "challengeId", guests: true },
  returns: View,
  handler: async (ctx, { challengeId }) => {
    const { row, me } = await load(ctx, challengeId);
    return view(ctx, row, me);
  },
});

/** Submit (or replace) my entry while the challenge is open. */
export const submit = app.mutation({
  access: "challenges.play",
  args: { challengeId: s.string(), recipe: s.string({ maxLength: 512 * 1024 }) },
  resource: { collection: challenges, id: "challengeId", guests: true },
  returns: s.object({ entryId: s.string() }),
  handler: async (ctx, a) => {
    const { row, me } = await load(ctx, a.challengeId);
    if (row.status !== "open") return fail("FAILED_PRECONDITION", "Entries are closed.");
    let r: Recipe;
    try {
      r = JSON.parse(a.recipe) as Recipe;
    } catch {
      return fail("INVALID_ARGUMENT", "That entry could not be read.");
    }
    const bad = invalidRecipe(r);
    if (bad) return fail("INVALID_ARGUMENT", `That entry is not valid (${bad}).`);
    const start = JSON.parse(row.start) as Recipe;
    if (canonical(r.base) !== canonical(start.base)) return fail("INVALID_ARGUMENT", "An entry has to start from the challenge's pattern.");
    const p = ctx.auth.requirePrincipal();
    const now = Date.now();
    const existing = (await ctx.db.find(entries, { challengeId: row.id, participant: me.key }))[0];
    if (existing) {
      await ctx.db.patch(entries, existing.id, { recipe: a.recipe, updatedAt: now });
      return { entryId: existing.id };
    }
    const entryId = await ctx.db.insert(entries, { challengeId: row.id, participant: me.key, name: nameOf(p), recipe: a.recipe, updatedAt: now });
    if (!me.host) ctx.afterCommit.notifications.send({ recipient: row.hostId, type: "challenge.entry", title: `${nameOf(p)} entered “${row.title}”`, data: { challengeId: row.id }, idempotencyKey: `challenge.entry:${row.id}:${me.key}` });
    return { entryId };
  },
});

/** The host moves the challenge on: open → voting → closed. */
export const advance = app.mutation({
  access: "challenges.host",
  args: { challengeId: s.string() },
  returns: View,
  handler: async (ctx, { challengeId }) => {
    const { row, me } = await load(ctx, challengeId);
    if (!me.host) return fail("NOT_FOUND", "There is no such challenge.");
    if (row.status === "closed") return fail("FAILED_PRECONDITION", "This challenge is finished.");
    const status = row.status === "open" ? ("voting" as const) : ("closed" as const);
    await ctx.db.patch(challenges, challengeId, { status, updatedAt: Date.now() });
    return view(ctx, { ...row, status }, me);
  },
});

/** One vote each, for someone else's entry; voting again moves the vote. */
export const vote = app.mutation({
  access: "challenges.play",
  args: { challengeId: s.string(), entryId: s.string() },
  resource: { collection: challenges, id: "challengeId", guests: true },
  returns: s.object({ ok: s.boolean() }),
  handler: async (ctx, { challengeId, entryId }) => {
    const { row, me } = await load(ctx, challengeId);
    if (row.status !== "voting") return fail("FAILED_PRECONDITION", "Voting isn't open.");
    const entry = await ctx.db.get(entries, entryId);
    if (!entry || entry.challengeId !== challengeId) return fail("NOT_FOUND", "There is no such entry.");
    if (entry.participant === me.key) return fail("INVALID_ARGUMENT", "Vote for someone else's.");
    const existing = (await ctx.db.find(votes, { challengeId, voter: me.key }))[0];
    if (existing) await ctx.db.patch(votes, existing.id, { entryId, at: Date.now() });
    else await ctx.db.insert(votes, { challengeId, voter: me.key, entryId, at: Date.now() });
    return { ok: true };
  },
});
