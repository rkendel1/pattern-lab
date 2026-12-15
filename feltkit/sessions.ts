/**
 * Making a pattern together, in turns (the "play with a friend" model of Color Anything, generalised to any number of
 * people and to an ordered log of changes).
 *
 * The host starts a session from a pattern and sends links (FeltKit guest links: each admits one person to this one
 * session, needs no account, and can be revoked). Whoever holds the turn changes the artwork, as many changes as they
 * like, then passes the turn on. The server is the authority for the order of changes:
 *
 *  - every change is a row with a sequence number the server assigns; a client sends the number it expects (the
 *    current seq + 1), so two changes can never silently overwrite each other: the second gets CONFLICT and the
 *    client fetches what it missed and replays its change on top (or drops it);
 *  - every change carries the client's own id for it; sending the same change again (the response was lost) returns
 *    the seq it already got instead of applying it twice;
 *  - undo is a row too (it names the change it cancels), so history is append-only and anyone reconnecting rebuilds
 *    exactly the same artwork from the rows (shared/session.ts).
 */
import { fail, s, type Doc, type MutationCtx, type QueryCtx } from "@feltdb/feltkit";
import { app, sessionOps, sessions } from "./app.js";
import { invalidRecipe } from "../shared/engine/recipe.js";
import type { Op, Recipe } from "../shared/engine/types.js";

type SessionRow = Doc<typeof sessions.shape>;

const Link = s.object({ url: s.string(), expiresAt: s.string(), linkId: s.string() });
const Participant = s.object({ key: s.string(), name: s.string(), removed: s.boolean(), host: s.boolean() });
const View = s.object({
  id: s.string(),
  title: s.string(),
  base: s.string(),
  seq: s.integer(),
  turn: s.string(),
  turnName: s.string(),
  status: s.enum(["open", "ended"]),
  participants: s.array(Participant),
  you: s.string(),
  youAreHost: s.boolean(),
  yourTurn: s.boolean(),
  updatedAt: s.number(),
});
const Row = s.object({ seq: s.integer(), op: s.string(), undoes: s.nullable(s.integer()), by: s.string(), byName: s.string(), at: s.number() });

const nameOf = (p: { id: string; displayName?: string }) => (p.displayName ?? p.id).slice(0, 80);

function parseBase(json: string): Recipe {
  let r: Recipe;
  try {
    r = JSON.parse(json) as Recipe;
  } catch {
    return fail("INVALID_ARGUMENT", "That pattern could not be read.");
  }
  const bad = invalidRecipe(r);
  if (bad) return fail("INVALID_ARGUMENT", `That pattern is not valid (${bad}).`);
  return r;
}

/** The caller's participant key. A guest reaches only its own session (the resource gate); a member only as host. */
function keyOf(ctx: QueryCtx, row: SessionRow): { key: string; host: boolean } {
  const p = ctx.auth.requirePrincipal() as { id: string; guest?: unknown };
  if (p.id === row.hostId) return { key: p.id, host: true };
  if (p.guest) return { key: p.id, host: false };
  return fail("NOT_FOUND", "There is no such session.");
}

async function load(ctx: QueryCtx, id: string) {
  const row = await ctx.db.get(sessions, id);
  if (!row) return fail("NOT_FOUND", "There is no such session.");
  const me = keyOf(ctx, row);
  const part = row.participants.find((x) => x.key === me.key);
  if (!me.host && part?.removed) return fail("FORBIDDEN", "You were removed from this session.");
  return { row, me, part };
}

function view(row: SessionRow, me: { key: string; host: boolean }) {
  const turnName = row.participants.find((p) => p.key === row.turn)?.name ?? row.hostName;
  return {
    id: row.id,
    title: row.title,
    base: row.base,
    seq: row.seq,
    turn: row.turn,
    turnName,
    status: row.status,
    participants: row.participants.map((p) => ({ key: p.key, name: p.name, removed: p.removed, host: p.key === row.hostId })),
    you: me.key,
    youAreHost: me.host,
    yourTurn: row.status === "open" && row.turn === me.key,
    updatedAt: row.updatedAt,
  };
}

async function issueLink(ctx: MutationCtx, sessionId: string, label: string) {
  const link = await ctx.grants.guestLink(sessions, sessionId, { label: label.slice(0, 60) || "invite" });
  return { url: `${link.url}&session=${encodeURIComponent(sessionId)}`, expiresAt: link.expiresAt, linkId: link.id };
}

export const start = app.mutation({
  access: "sessions.host",
  args: { title: s.string({ maxLength: 120 }), recipe: s.string({ maxLength: 512 * 1024 }), sourceCreationId: s.optional(s.string()) },
  returns: s.object({ sessionId: s.string(), link: Link }),
  capability: { name: "sessions.start", description: "Start making a pattern together: returns a link to send to the people you invite." },
  handler: async (ctx, a) => {
    parseBase(a.recipe);
    const me = ctx.auth.requirePrincipal();
    const now = Date.now();
    const id = await ctx.db.insert(sessions, {
      hostId: me.id,
      hostName: nameOf(me),
      title: a.title || "Together",
      base: a.recipe,
      seq: 0,
      turn: me.id,
      status: "open",
      participants: [{ key: me.id, name: nameOf(me), removed: false, joinedAt: now }],
      ...(a.sourceCreationId ? { sourceCreationId: a.sourceCreationId } : {}),
      createdAt: now,
      updatedAt: now,
    });
    return { sessionId: id, link: await issueLink(ctx, id, "invite") };
  },
});

/** Another link (one per person makes it possible to remove one person without stopping everyone else's link). */
export const invite = app.mutation({
  access: "sessions.host",
  args: { sessionId: s.string(), label: s.optional(s.string({ maxLength: 60 })) },
  returns: Link,
  handler: async (ctx, { sessionId, label }) => {
    const { me } = await load(ctx, sessionId);
    if (!me.host) return fail("NOT_FOUND", "There is no such session.");
    return issueLink(ctx, sessionId, label ?? "invite");
  },
});

export const mine = app.query({
  access: "sessions.host",
  returns: s.array(View),
  handler: async (ctx) => {
    const me = ctx.auth.requirePrincipal();
    const rows = (await ctx.db.find(sessions, { hostId: me.id })).sort((a, b) => b.updatedAt - a.updatedAt);
    return rows.map((r) => view(r, { key: me.id, host: true }));
  },
});

/** The session as the caller sees it. Live: it updates as changes land and turns pass. */
export const get = app.query({
  access: "sessions.play",
  args: { sessionId: s.string() },
  resource: { collection: sessions, id: "sessionId", guests: true },
  returns: View,
  handler: async (ctx, { sessionId }) => {
    const { row, me } = await load(ctx, sessionId);
    return view(row, me);
  },
});

/** The changes after `after` (0 for all): how a client catches up after joining, reconnecting or a CONFLICT. */
export const ops = app.query({
  access: "sessions.play",
  args: { sessionId: s.string(), after: s.integer({ minimum: 0 }) },
  resource: { collection: sessions, id: "sessionId", guests: true },
  returns: s.array(Row),
  handler: async (ctx, { sessionId, after }) => {
    await load(ctx, sessionId);
    const rows = await ctx.db.find(sessionOps, { sessionId }, { orderBy: [{ field: "seq", direction: "asc" }] });
    return rows.filter((r) => r.seq > after).map((r) => ({ seq: r.seq, op: r.op, undoes: r.undoes ?? null, by: r.by, byName: r.byName, at: r.at }));
  },
});

/** A guest arrives through their link: their name is added and the host is told. */
export const join = app.mutation({
  access: "sessions.play",
  args: { sessionId: s.string() },
  resource: { collection: sessions, id: "sessionId", guests: true },
  returns: View,
  handler: async (ctx, { sessionId }) => {
    const { row, me, part } = await load(ctx, sessionId);
    if (me.host || part) return view(row, me);
    const p = ctx.auth.requirePrincipal() as { id: string; displayName?: string; guest?: { link: string } };
    const participants = [...row.participants, { key: me.key, name: nameOf(p), removed: false, joinedAt: Date.now(), ...(p.guest?.link ? { linkId: p.guest.link } : {}) }];
    await ctx.db.patch(sessions, sessionId, { participants, updatedAt: Date.now() });
    ctx.afterCommit.notifications.send({ recipient: row.hostId, type: "session.joined", title: `${nameOf(p)} joined “${row.title}”`, data: { sessionId }, idempotencyKey: `session.joined:${sessionId}:${me.key}` });
    return view({ ...row, participants }, me);
  },
});

async function append(ctx: MutationCtx, row: SessionRow, me: { key: string }, a: { seq: number; clientOpId: string }, op: string, undoes?: number) {
  const dup = (await ctx.db.find(sessionOps, { sessionId: row.id, clientOpId: a.clientOpId }))[0];
  if (dup) return { seq: dup.seq, duplicate: true };
  if (row.status !== "open") return fail("FAILED_PRECONDITION", "This session has ended.");
  if (row.turn !== me.key) return fail("FAILED_PRECONDITION", "It's someone else's turn.");
  if (a.seq !== row.seq + 1) return fail("CONFLICT", `The pattern changed since you last saw it (now at ${row.seq}).`);
  const p = ctx.auth.requirePrincipal();
  const name = row.participants.find((x) => x.key === me.key)?.name ?? nameOf(p);
  await ctx.db.insert(sessionOps, { sessionId: row.id, seq: a.seq, op, ...(undoes ? { undoes } : {}), by: me.key, byName: name, clientOpId: a.clientOpId, at: Date.now() });
  await ctx.db.patch(sessions, row.id, { seq: a.seq, updatedAt: Date.now() });
  return { seq: a.seq, duplicate: false };
}

/** One change by the person whose turn it is. `seq` is the number it should get (the session's seq + 1). */
export const apply = app.mutation({
  access: "sessions.play",
  args: { sessionId: s.string(), seq: s.integer({ minimum: 1 }), clientOpId: s.string({ minLength: 1, maxLength: 64 }), op: s.string({ maxLength: 64 * 1024 }) },
  resource: { collection: sessions, id: "sessionId", guests: true },
  returns: s.object({ seq: s.integer(), duplicate: s.boolean() }),
  capability: { name: "sessions.apply", description: "Make one change to a shared pattern during your turn." },
  handler: async (ctx, a) => {
    const { row, me } = await load(ctx, a.sessionId);
    let op: Op;
    try {
      op = JSON.parse(a.op) as Op;
    } catch {
      return fail("INVALID_ARGUMENT", "That change could not be read.");
    }
    delete (op as { by?: unknown }).by; // who did it is the server's to say
    const base = JSON.parse(row.base) as Recipe;
    const bad = invalidRecipe({ ...base, ops: [op] });
    if (bad) return fail("INVALID_ARGUMENT", `That change is not valid (${bad}).`);
    return append(ctx, row, me, a, JSON.stringify(op));
  },
});

/** Undo my own most recent change still standing (during my turn). Recorded as a row, so everyone sees it. */
export const undo = app.mutation({
  access: "sessions.play",
  args: { sessionId: s.string(), seq: s.integer({ minimum: 1 }), clientOpId: s.string({ minLength: 1, maxLength: 64 }) },
  resource: { collection: sessions, id: "sessionId", guests: true },
  returns: s.object({ seq: s.integer(), duplicate: s.boolean(), undid: s.integer() }),
  handler: async (ctx, a) => {
    const { row, me } = await load(ctx, a.sessionId);
    const dup = (await ctx.db.find(sessionOps, { sessionId: row.id, clientOpId: a.clientOpId }))[0];
    if (dup) return { seq: dup.seq, duplicate: true, undid: dup.undoes ?? 0 };
    const rows = await ctx.db.find(sessionOps, { sessionId: row.id }, { orderBy: [{ field: "seq", direction: "desc" }] });
    const undone = new Set(rows.filter((r) => r.undoes).map((r) => r.undoes!));
    const mine = rows.find((r) => !r.undoes && !undone.has(r.seq) && r.by === me.key);
    if (!mine) return fail("FAILED_PRECONDITION", "You have nothing to undo.");
    const r = await append(ctx, row, me, a, "{}", mine.seq);
    return { ...r, undid: mine.seq };
  },
});

/** Pass the turn: to `to`, or to the next person in the order they joined. */
export const pass = app.mutation({
  access: "sessions.play",
  args: { sessionId: s.string(), to: s.optional(s.string()) },
  resource: { collection: sessions, id: "sessionId", guests: true },
  returns: View,
  handler: async (ctx, { sessionId, to }) => {
    const { row, me } = await load(ctx, sessionId);
    if (row.turn !== me.key && !me.host) return fail("FAILED_PRECONDITION", "It's not your turn to pass.");
    const active = row.participants.filter((p) => !p.removed);
    let next: string;
    if (to) {
      if (!active.some((p) => p.key === to)) return fail("INVALID_ARGUMENT", "That person isn't in this session.");
      next = to;
    } else {
      const i = active.findIndex((p) => p.key === row.turn);
      next = active[(i + 1) % active.length]!.key;
    }
    await ctx.db.patch(sessions, sessionId, { turn: next, updatedAt: Date.now() });
    if (next === row.hostId && me.key !== row.hostId) ctx.afterCommit.notifications.send({ recipient: row.hostId, type: "session.your-turn", title: `Your turn in “${row.title}”`, data: { sessionId }, priority: "high", idempotencyKey: `session.turn:${sessionId}:${row.seq}:${next}` });
    return view({ ...row, turn: next }, me);
  },
});

/** The host removes someone: their link is revoked at once and they can no longer change anything. */
export const remove = app.mutation({
  access: "sessions.host",
  args: { sessionId: s.string(), key: s.string() },
  returns: View,
  handler: async (ctx, { sessionId, key }) => {
    const { row, me } = await load(ctx, sessionId);
    if (!me.host) return fail("NOT_FOUND", "There is no such session.");
    if (key === row.hostId) return fail("INVALID_ARGUMENT", "The host can't be removed.");
    const target = row.participants.find((p) => p.key === key);
    if (!target) return fail("NOT_FOUND", "That person isn't in this session.");
    if (target.linkId) {
      const links = (await ctx.grants.list(sessions, sessionId)).guestLinks;
      if (links.some((l) => l.id === target.linkId && l.state === "active")) await ctx.grants.revoke(sessions, sessionId, target.linkId);
    }
    const participants = row.participants.map((p) => (p.key === key ? { ...p, removed: true } : p));
    const turn = row.turn === key ? row.hostId : row.turn;
    await ctx.db.patch(sessions, sessionId, { participants, turn, updatedAt: Date.now() });
    return view({ ...row, participants, turn }, me);
  },
});

/** End the session: the artwork stays readable to everyone in it; nobody can change it any more. */
export const end = app.mutation({
  access: "sessions.host",
  args: { sessionId: s.string() },
  returns: View,
  handler: async (ctx, { sessionId }) => {
    const { row, me } = await load(ctx, sessionId);
    if (!me.host) return fail("NOT_FOUND", "There is no such session.");
    await ctx.db.patch(sessions, sessionId, { status: "ended", updatedAt: Date.now() });
    return view({ ...row, status: "ended" }, me);
  },
});
