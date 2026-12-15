/**
 * Pattern Lab's server on a real FeltDB (createTestApp). Guests are real guests: the links the host gets are redeemed
 * exactly as the app does (runtime.redeemGuestLink), and their calls carry the guest principal FeltKit resolves.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp, type TestApp } from "@feltdb/feltkit/testing";
import { api } from "../feltkit/_generated/api.js";
import { surprise } from "../shared/engine/surprise.js";
import { sessionRecipe, contributions, type OpRow } from "../shared/session.js";
import type { Op } from "../shared/engine/types.js";
import { build } from "../shared/engine/recipe.js";
import { renderRecipe } from "../feltkit/render/pattern.js";
import { PNG } from "pngjs";
import { EXPORTS } from "../shared/exports.js";

async function open(): Promise<TestApp> {
  const t = await createTestApp();
  t.runtime.serverUrl = "http://localhost:3000";
  return t;
}

/** A guest: redeems the link like the app, then calls as that guest. */
async function guest(t: TestApp, url: string, name: string) {
  const token = new URL(url).searchParams.get("guest")!;
  const issued = await t.runtime.redeemGuestLink(token, name);
  const call = async <T = unknown>(fn: { name: string }, args: Record<string, unknown>): Promise<T> => {
    const r = await t.runtime.call(fn.name, args, { principal: issued.principal, via: "test" });
    if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code });
    return r.value as T;
  };
  return { principal: issued.principal, call };
}

const recipe = surprise(2024, { family: "geometry" });
const json = JSON.stringify(recipe);

test("creations: save, versions as a tree, go back and branch, duplicate; nobody else can read them", async () => {
  const t = await open();
  try {
    const ada = t.as("ada");
    const v1 = await ada.mutation(api.creations.save, { clientId: "c1", title: "Waves", recipe: json });
    assert.deepEqual(v1.version, 1);
    // The same save again (a retry) adds nothing.
    assert.deepEqual(await ada.mutation(api.creations.save, { clientId: "c1", title: "Waves", recipe: json }), v1);
    const swirled = JSON.stringify({ ...recipe, ops: [{ k: "swirl", x: 0, y: 0, r: 0.5, a: 2 }] });
    const v2 = await ada.mutation(api.creations.save, { clientId: "c1", title: "Waves", recipe: swirled });
    assert.equal(v2.version, 2);
    // Back to version 1, then a different change: a branch (version 3 made from 1); version 2 is kept.
    await ada.mutation(api.creations.checkout, { id: v1.id, version: 1 });
    const rippled = JSON.stringify({ ...recipe, ops: [{ k: "ripple", x: 0, y: 0, r: 0.6, amp: 0.02, wl: 0.2 }] });
    const v3 = await ada.mutation(api.creations.save, { clientId: "c1", title: "Waves", recipe: rippled });
    const hist = await ada.query(api.creations.history, { id: v1.id });
    assert.deepEqual(hist.map((h) => [h.n, h.parent]), [[1, 0], [2, 1], [3, 1]]);
    assert.equal(v3.version, 3);
    const copy = await ada.mutation(api.creations.duplicate, { id: v1.id, clientId: "c1-copy" });
    const list = await ada.query(api.creations.list, {});
    assert.deepEqual(list.map((c) => c.id).sort(), [v1.id, copy.id].sort());
    assert.equal(list.find((c) => c.id === copy.id)!.recipe, rippled);
    // Another member sees none of it.
    const sam = t.as("sam");
    assert.deepEqual(await sam.query(api.creations.list, {}), []);
    await assert.rejects(sam.query(api.creations.get, { id: v1.id }), /no such creation/);
    await assert.rejects(sam.query(api.creations.history, { id: v1.id }), /no such creation/);
    await assert.rejects(sam.mutation(api.creations.share, { id: v1.id, visibility: "public", allowRemix: true }), /no such creation/);
    // Bad recipes are refused.
    await assert.rejects(ada.mutation(api.creations.save, { clientId: "bad", title: "x", recipe: '{"v":1,"base":{"family":"cubism"}}' }), /not valid/);
  } finally {
    await t.runtime.close?.();
  }
});

test("sharing and remix: a link opens one creation only; remix needs permission and keeps the lineage", async () => {
  const t = await open();
  try {
    const ada = t.as("ada"), sam = t.as("sam");
    const mine = await ada.mutation(api.creations.save, { clientId: "a", title: "Rivers", recipe: json });
    const secret = await ada.mutation(api.creations.save, { clientId: "b", title: "Secret", recipe: json });
    const { shareCode } = await ada.mutation(api.creations.share, { id: mine.id, visibility: "link", allowRemix: false });
    assert.match(shareCode!, /^[0-9a-f]{32}$/);
    const opened = await sam.query(api.creations.open, { code: shareCode! });
    assert.equal(opened.title, "Rivers");
    assert.equal(opened.ownerName, "Ada Lovelace");
    // The code reaches that creation and nothing else of Ada's.
    await assert.rejects(sam.query(api.creations.get, { id: secret.id }), /no such creation/);
    await assert.rejects(sam.mutation(api.creations.remix, { code: shareCode!, clientId: "r1" }), /hasn't allowed remixes/);
    await ada.mutation(api.creations.share, { id: mine.id, visibility: "public", allowRemix: true });
    const remix = await sam.mutation(api.creations.remix, { code: shareCode!, clientId: "r1" });
    const samList = await sam.query(api.creations.list, {});
    assert.equal(samList.length, 1);
    assert.deepEqual(samList[0]!.remixOf, { creationId: mine.id, version: 1, title: "Rivers", ownerName: "Ada Lovelace" });
    assert.equal(samList[0]!.recipe, json);
    // The original is untouched and still Ada's; Explore lists it (public), with no counts or likes.
    assert.equal((await ada.query(api.creations.get, { id: mine.id })).versions, 1);
    const community = await sam.query(api.explore.community, {});
    assert.deepEqual(community.map((c) => c.title), ["Rivers"]);
    // Sam's remix is private until Sam shares it.
    assert.equal((await ada.query(api.explore.community, {})).some((c) => c.title.startsWith("Remix")), false);
    // Made private again: the link stops working.
    await ada.mutation(api.creations.share, { id: mine.id, visibility: "private", allowRemix: false });
    await assert.rejects(sam.query(api.creations.open, { code: shareCode! }), /doesn't open anything/);
    assert.ok(remix.id);
  } finally {
    await t.runtime.close?.();
  }
});

test("a shared session: three people, turns, conflicts, duplicates, undo, reconnection, removal", async () => {
  const t = await open();
  try {
    const ada = t.as("ada");
    const s = await ada.mutation(api.sessions.start, { title: "Together", recipe: json });
    const bea = await guest(t, s.link.url, "Bea");
    const second = await ada.mutation(api.sessions.invite, { sessionId: s.sessionId, label: "Cal" });
    const cal = await guest(t, second.url, "Cal");
    await bea.call(api.sessions.join, { sessionId: s.sessionId });
    await cal.call(api.sessions.join, { sessionId: s.sessionId });
    let view = await ada.query(api.sessions.get, { sessionId: s.sessionId });
    assert.deepEqual(view.participants.map((p) => p.name), ["Ada Lovelace", "Bea", "Cal"]);
    assert.equal(view.turn, "ada");

    const op = (o: Op) => JSON.stringify(o);
    // Only the turn holder changes the artwork.
    await assert.rejects(bea.call(api.sessions.apply, { sessionId: s.sessionId, seq: 1, clientOpId: "b-1", op: op({ k: "swirl", x: 0, y: 0, r: 0.5, a: 2 }) }), /someone else's turn/);
    assert.deepEqual(await ada.mutation(api.sessions.apply, { sessionId: s.sessionId, seq: 1, clientOpId: "a-1", op: op({ k: "swirl", x: 0, y: 0, r: 0.5, a: 2 }) }), { seq: 1, duplicate: false });
    // The same change sent again (its response was lost): the same seq, not a second change.
    assert.deepEqual(await ada.mutation(api.sessions.apply, { sessionId: s.sessionId, seq: 1, clientOpId: "a-1", op: op({ k: "swirl", x: 0, y: 0, r: 0.5, a: 2 }) }), { seq: 1, duplicate: true });
    // A change based on an old state (a second device of Ada's that missed seq 1) is refused, not merged blindly.
    await assert.rejects(ada.mutation(api.sessions.apply, { sessionId: s.sessionId, seq: 1, clientOpId: "a-other", op: op({ k: "pinch", x: 0, y: 0, r: 0.5, s: 1 }) }), (e: Error & { code?: string }) => /changed since/.test(e.message));
    // A forged contributor is ignored: the server says who did it.
    await ada.mutation(api.sessions.apply, { sessionId: s.sessionId, seq: 2, clientOpId: "a-2", op: JSON.stringify({ k: "pinch", x: 0.2, y: 0, r: 0.4, s: 1, by: { id: "cal", name: "Cal" } }) });
    await ada.mutation(api.sessions.pass, { sessionId: s.sessionId });
    view = await bea.call(api.sessions.get, { sessionId: s.sessionId });
    assert.equal((view as { yourTurn: boolean }).yourTurn, true);
    await bea.call(api.sessions.apply, { sessionId: s.sessionId, seq: 3, clientOpId: "b-1", op: op({ k: "ripple", x: 0, y: 0, r: 0.8, amp: 0.02, wl: 0.2 }) });
    await bea.call(api.sessions.apply, { sessionId: s.sessionId, seq: 4, clientOpId: "b-2", op: op({ k: "recolor", id: "n0.0.0", ink: 1 }) });
    // Bea undoes her latest; it becomes a row, so everyone sees the same thing.
    const u = await bea.call<{ undid: number }>(api.sessions.undo, { sessionId: s.sessionId, seq: 5, clientOpId: "b-undo" });
    assert.equal(u.undid, 4);
    await bea.call(api.sessions.pass, { sessionId: s.sessionId });

    // Reconnection: Cal arrives late and fetches everything; Ada catches up from seq 2. Both rebuild the same art.
    const all = await cal.call<OpRow[]>(api.sessions.ops, { sessionId: s.sessionId, after: 0 });
    const tail = await ada.query(api.sessions.ops, { sessionId: s.sessionId, after: 2 });
    const head = (await ada.query(api.sessions.ops, { sessionId: s.sessionId, after: 0 })).slice(0, 2);
    const base = JSON.parse((await ada.query(api.sessions.get, { sessionId: s.sessionId })).base);
    const fromCal = sessionRecipe(base, all), fromAda = sessionRecipe(base, [...head, ...tail]);
    assert.deepEqual(fromCal, fromAda);
    assert.deepEqual(fromCal.ops.map((o) => [o.k, o.by?.name]), [["swirl", "Ada Lovelace"], ["pinch", "Ada Lovelace"], ["ripple", "Bea"]]);
    assert.deepEqual(contributions(all).map((c) => [c.name, c.changes]), [["Ada Lovelace", 2], ["Bea", 1]]);
    assert.ok(build(fromCal, { hw: 1, hh: 1 }).elements.length > 0);

    // Cal's turn; the host removes Cal: Cal's link is revoked and Cal can do nothing more; the turn returns to the host.
    view = await ada.mutation(api.sessions.remove, { sessionId: s.sessionId, key: cal.principal.id });
    assert.equal(view.turn, "ada");
    await assert.rejects(cal.call(api.sessions.apply, { sessionId: s.sessionId, seq: 6, clientOpId: "c-1", op: op({ k: "swirl", x: 0, y: 0, r: 0.5, a: 1 }) }), /./);
    await assert.rejects(cal.call(api.sessions.get, { sessionId: s.sessionId }), /./);
    // Bea still plays. A member who is not the host cannot reach the session at all.
    assert.equal(((await bea.call(api.sessions.get, { sessionId: s.sessionId })) as { participants: unknown[] }).participants.length, 3);
    await assert.rejects(t.as("sam").query(api.sessions.get, { sessionId: s.sessionId }), /./);
    // A guest's link admits them to that session only.
    const other = await ada.mutation(api.sessions.start, { title: "Other", recipe: json });
    await assert.rejects(bea.call(api.sessions.get, { sessionId: other.sessionId }), /./);
    // Ended: nobody can change it.
    await ada.mutation(api.sessions.end, { sessionId: s.sessionId });
    await assert.rejects(ada.mutation(api.sessions.apply, { sessionId: s.sessionId, seq: 6, clientOpId: "a-late", op: op({ k: "swirl", x: 0, y: 0, r: 0.5, a: 1 }) }), /ended/);
  } finally {
    await t.runtime.close?.();
  }
});

test("a challenge: same start for all, entries hidden until voting, one vote each (not your own), results", async () => {
  const t = await open();
  try {
    const ada = t.as("ada");
    const withOps = JSON.stringify({ ...recipe, ops: [{ k: "swirl", x: 0, y: 0, r: 0.5, a: 2 }] });
    const c = await ada.mutation(api.challenges.start, { title: "Swirl-off", recipe: withOps });
    const bea = await guest(t, c.link.url, "Bea");
    const cal = await guest(t, (await ada.mutation(api.challenges.invite, { challengeId: c.challengeId })).url, "Cal");
    const view = await bea.call<{ start: string }>(api.challenges.get, { challengeId: c.challengeId });
    // Everyone starts from the untouched pattern.
    assert.deepEqual(JSON.parse(view.start), { ...recipe, ops: [] });
    const entry = (ops: Op[]) => JSON.stringify({ ...recipe, ops });
    await bea.call(api.challenges.submit, { challengeId: c.challengeId, recipe: entry([{ k: "ripple", x: 0, y: 0, r: 0.6, amp: 0.02, wl: 0.2 }]) });
    await cal.call(api.challenges.submit, { challengeId: c.challengeId, recipe: entry([{ k: "mirror", mode: "kaleido", n: 6 }]) });
    await ada.mutation(api.challenges.submit, { challengeId: c.challengeId, recipe: entry([{ k: "pinch", x: 0, y: 0, r: 0.5, s: 1.2 }]) });
    // An entry must grow from the start.
    await assert.rejects(cal.call(api.challenges.submit, { challengeId: c.challengeId, recipe: JSON.stringify(surprise(1)) }), /has to start from/);
    // While open: you see your own entry and the count only.
    const beaView = await bea.call<{ entries: Array<{ mine: boolean }>; entryCount: number }>(api.challenges.get, { challengeId: c.challengeId });
    assert.deepEqual([beaView.entries.length, beaView.entries[0]!.mine, beaView.entryCount], [1, true, 3]);
    await assert.rejects(bea.call(api.challenges.vote, { challengeId: c.challengeId, entryId: "x" }), /Voting isn't open/);
    await assert.rejects(bea.call(api.challenges.advance, { challengeId: c.challengeId }), /./, "only the host advances");
    await ada.mutation(api.challenges.advance, { challengeId: c.challengeId });
    const voting = await bea.call<{ entries: Array<{ id: string; name: string; mine: boolean }> }>(api.challenges.get, { challengeId: c.challengeId });
    assert.equal(voting.entries.length, 3);
    const byName = (n: string) => voting.entries.find((e) => e.name === n)!.id;
    await assert.rejects(bea.call(api.challenges.vote, { challengeId: c.challengeId, entryId: byName("Bea") }), /someone else's/);
    await bea.call(api.challenges.vote, { challengeId: c.challengeId, entryId: byName("Cal") });
    await bea.call(api.challenges.vote, { challengeId: c.challengeId, entryId: byName("Ada Lovelace") }); // moves the vote
    await cal.call(api.challenges.vote, { challengeId: c.challengeId, entryId: byName("Ada Lovelace") });
    await ada.mutation(api.challenges.vote, { challengeId: c.challengeId, entryId: byName("Cal") });
    const results = await ada.mutation(api.challenges.advance, { challengeId: c.challengeId });
    assert.deepEqual(results.entries.map((e) => [e.name, e.votes]), [["Ada Lovelace", 2], ["Cal", 1], ["Bea", 0]]);
    await assert.rejects(t.as("sam").query(api.challenges.get, { challengeId: c.challengeId }), /./);
  } finally {
    await t.runtime.close?.();
  }
});

test("exports: PNG at the export's own size; a seamless tile only when the pattern really repeats", async () => {
  const t = await open();
  try {
    const ada = t.as("ada");
    const social = await ada.action(api.exports.render, { recipe: json, kind: "social-portrait", title: "Rivers" });
    assert.deepEqual([social.widthPx, social.heightPx], [1080, 1350]);
    assert.ok(EXPORTS.every((e) => e.price === null), "every download is free today (paid digital products are modelled, not sold)");
    assert.ok(social.bytes > 10_000 && /^[0-9a-f]{64}$/.test(social.sha256), "a real file was stored");
    // Truchet repeats; a mandala does not.
    let tileRecipe = recipe, s = 0;
    while (build(tileRecipe, { hw: 0.2, hh: 0.2 }).mode !== "truchet") tileRecipe = surprise(++s * 31, { family: "geometry" });
    const tile = await ada.action(api.exports.render, { recipe: JSON.stringify(tileRecipe), kind: "tile" });
    assert.equal(tile.seamless, true);
    assert.equal(tile.widthPx, 2048);
    // Seamless in the pixels, not just in name: placed side by side (and above each other), the tile's last column
    // meets its first as smoothly as any two neighbouring columns inside it. The same pattern cut at a size that is
    // not its period (a plain export) has a visible seam there.
    const seam = async (opts: { tile?: boolean }) => {
      const png = PNG.sync.read((await renderRecipe(tileRecipe, 512, 512, opts)).bytes);
      const px = (x: number, y: number) => (y * png.width + x) * 4;
      const colDiff = (a: number, b: number) => { let d = 0; for (let y = 0; y < png.height; y++) for (let c = 0; c < 3; c++) d += Math.abs(png.data[px(a, y) + c]! - png.data[px(b, y) + c]!); return d / png.height; };
      const rowDiff = (a: number, b: number) => { let d = 0; for (let x = 0; x < png.width; x++) for (let c = 0; c < 3; c++) d += Math.abs(png.data[px(x, a) + c]! - png.data[px(x, b) + c]!); return d / png.width; };
      let inner = 0;
      for (let i = 1; i < png.width; i++) inner += colDiff(i - 1, i) + rowDiff(i - 1, i);
      inner /= 2 * (png.width - 1);
      return { across: colDiff(png.width - 1, 0), down: rowDiff(png.height - 1, 0), inner };
    };
    const tiled = await seam({ tile: true });
    const cut = await seam({});
    console.log(`tile seam (mean RGB step): across ${tiled.across.toFixed(1)}, down ${tiled.down.toFixed(1)}, inside ${tiled.inner.toFixed(1)}; plain cut: across ${cut.across.toFixed(1)}, down ${cut.down.toFixed(1)}`);
    assert.ok(tiled.across <= tiled.inner * 2.5 && tiled.down <= tiled.inner * 2.5, `tile seam ${JSON.stringify(tiled)}`);
    assert.ok(Math.max(cut.across, cut.down) > Math.max(tiled.across, tiled.down) * 2, `a plain cut should show a seam: ${JSON.stringify(cut)} vs ${JSON.stringify(tiled)}`);
    let mandala = recipe;
    while (build(mandala, { hw: 0.2, hh: 0.2 }).mode !== "mandala") mandala = surprise(++s * 31, { family: "geometry" });
    await assert.rejects(ada.action(api.exports.render, { recipe: JSON.stringify(mandala), kind: "tile" }), /does not repeat/);
    await assert.rejects(ada.action(api.exports.render, { recipe: json, kind: "png", widthPx: 8000, heightPx: 8000 }), /too big/);
    await assert.rejects(t.action(api.exports.render, { recipe: json, kind: "png" }), /./, "exports need an account");
  } finally {
    await t.runtime.close?.();
  }
});
