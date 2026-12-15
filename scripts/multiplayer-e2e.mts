/**
 * Multiplayer end to end: separate FeltKit clients (each its own session, over HTTP) against a real `feltkit dev`
 * server, each running the app's own SessionSync (shared/play/sync.ts, the code the phone runs). Network faults are
 * injected at each client's fetch: a response lost after the server applied the change, and a client going offline.
 *
 *   node --import tsx scripts/multiplayer-e2e.mts      → docs/evidence/multiplayer-e2e.json
 *
 * What it does not show: phones on a real cellular network, or the live-query push (the screens journeys show that
 * in browsers). Here clients catch up by fetching, which is also what the phone does after a reconnect or CONFLICT.
 */
import { rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { startDev } from "@feltdb/feltkit/server";
import { FeltKitClient, type TokenStore } from "@feltdb/feltkit/client";
import { api } from "../feltkit/_generated/api.js";
import { SessionSync, type SyncTransport } from "../shared/play/sync.ts";
import { surprise } from "../shared/engine/surprise.ts";
import { build } from "../shared/engine/recipe.ts";
import type { Op, Recipe } from "../shared/engine/types.ts";

const ROOT = new URL("../", import.meta.url).pathname;
const PORT = Number(process.env.PORT ?? 4396);
const BASE = `http://localhost:${PORT}`;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(name: string, ok: boolean, detail = "") {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? `: ${detail}` : ""}`);
}
async function refused(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "";
  } catch (e) {
    return `${(e as { code?: string }).code ?? "?"}: ${(e as Error).message}`;
  }
}

/** A device: its own client and session, with a fetch that can lose responses or go offline. */
function device(name: string, guests: TokenStore = memoryStore()) {
  const faults = { offline: false, loseNextResponseTo: null as string | null, lost: 0, offlineRefusals: 0 };
  const flaky: typeof fetch = async (input, init) => {
    const url = decodeURIComponent(String(input instanceof Request ? input.url : input)) + " " + (typeof init?.body === "string" ? init.body.slice(0, 200) : init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body).slice(0, 200) : "");
    if (faults.offline) {
      faults.offlineRefusals++;
      throw new TypeError("fetch failed (offline)");
    }
    const res = await fetch(input, init);
    if (faults.loseNextResponseTo && url.includes(faults.loseNextResponseTo)) {
      faults.loseNextResponseTo = null;
      faults.lost++;
      await res.arrayBuffer();
      throw new TypeError("fetch failed (response lost)");
    }
    return res;
  };
  const client = new FeltKitClient({ url: BASE, session: "bearer", tokens: memoryStore(), guests, fetch: flaky });
  return { name, client, faults, guests };
}
function memoryStore(): TokenStore {
  let v: string | null = null;
  return { get: () => v, set: (t) => void (v = t) };
}
type Device = ReturnType<typeof device>;

function syncFor(d: Device, sessionId: string, base: Recipe, me: string) {
  const t: SyncTransport = {
    apply: (a) => d.client.mutation(api.sessions.apply, { sessionId, ...a }),
    undo: (a) => d.client.mutation(api.sessions.undo, { sessionId, ...a }),
    ops: (after) => d.client.query(api.sessions.ops, { sessionId, after }),
  };
  const s = new SessionSync(t, base, () => {}, { newId: () => `${d.name}-${Math.random().toString(36).slice(2, 10)}`, sleep: (ms) => sleep(Math.min(ms, 300)), maxTries: 8 });
  s.me = me;
  return s;
}
async function settle(...syncs: SessionSync[]) {
  for (let i = 0; i < 200 && syncs.some((s) => s.pending.length || s.state !== "idle"); i++) await sleep(50);
  for (const s of syncs) await s.refresh().catch(() => {});
}
const same = (a: Recipe, b: Recipe) => JSON.stringify(a) === JSON.stringify(b);
const rowsOf = (s: SessionSync) => s.rows.map((r) => `${r.seq}:${r.undoes ? `undo ${r.undoes}` : (JSON.parse(r.op) as Op).k}:${r.byName}`).join(" ");

// ---- server ----
rmSync(join(ROOT, ".feltkit/development"), { recursive: true, force: true });
await startDev({ projectDir: ROOT, port: PORT, logger: { info() {}, warn() {}, error: (...a: unknown[]) => console.error(...a), debug() {} } as never });
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(`${BASE}/`)).status < 500) break;
  } catch {}
  await sleep(300);
}

const started = Date.now();
try {
  // ---- invitation acceptance: a member hosts, two guests join by their own links, from their own devices ----
  const ada = device("ada");
  const ada2 = device("ada-tablet"); // the host's second device, same account
  await ada.client.signInAsDevUser("ada");
  await ada2.client.signInAsDevUser("ada");
  const recipe = surprise(31337, { family: "flow" });
  const s = await ada.client.mutation(api.sessions.start, { title: "Three of us", recipe: JSON.stringify(recipe) });
  const sessionId = s.sessionId;
  const calInvite = await ada.client.mutation(api.sessions.invite, { sessionId, label: "Cal" });
  const token = (url: string) => new URL(url).searchParams.get("guest")!;

  const bea = device("bea");
  const beaP = await bea.client.redeemGuestLink(token(s.link.url), "Bea");
  await bea.client.mutation(api.sessions.join, { sessionId });
  const calGuests = memoryStore();
  const cal = device("cal", calGuests);
  const calP = await cal.client.redeemGuestLink(token(calInvite.url), "Cal");
  await cal.client.mutation(api.sessions.join, { sessionId });
  const view = await ada.client.query(api.sessions.get, { sessionId });
  check("invitations accepted: three participants, from three devices", view.participants.map((p) => p.name).join(",") === "Ada Lovelace,Bea,Cal", view.participants.map((p) => p.name).join(","));
  const adaId = view.participants[0]!.key;
  const base = JSON.parse(view.base) as Recipe;

  const A = syncFor(ada, sessionId, base, adaId);
  const A2 = syncFor(ada2, sessionId, base, adaId);
  const B = syncFor(bea, sessionId, base, beaP.id);
  const C = syncFor(cal, sessionId, base, calP.id);

  // ---- simultaneous changes: the host's phone and tablet both change it at once ----
  const swirl: Op = { k: "swirl", x: 0.1, y: -0.2, r: 0.5, a: 2 };
  const pinch: Op = { k: "pinch", x: -0.2, y: 0.3, r: 0.4, s: 1 };
  A.apply(swirl);
  A2.apply(pinch);
  // Bea, not holding the turn, tries at the same moment: refused, not applied.
  B.apply({ k: "ripple", x: 0, y: 0, r: 0.8, amp: 0.02, wl: 0.2 });
  await settle(A, A2, B, C);
  check("simultaneous changes from two devices: both land, once each, in one order", A.rows.length === 2 && rowsOf(A) === rowsOf(A2) && same(A.recipe(), A2.recipe()), rowsOf(A));
  check("a change out of turn is refused and never shown to anyone", !!B.refused && B.pending.length === 0 && B.rows.length === 2 && same(B.recipe(), A.recipe()), B.refused ?? "");
  B.refused = null;

  // ---- a lost response: the server applied it, the phone never heard; it sends again with the same id ----
  ada.faults.loseNextResponseTo = "sessions:apply";
  A.apply({ k: "twist", x: 0, y: 0, r: 0.5, a: 1 });
  await settle(A, A2, B, C);
  check("a lost response: sent again with the same id, applied exactly once", ada.faults.lost === 1 && A.rows.filter((r) => !r.undoes && (JSON.parse(r.op) as Op).k === "twist").length === 1 && A.rows.length === 3, `${rowsOf(A)} (lost ${ada.faults.lost})`);

  // ---- duplicate and out-of-order rows (a live update and a fetch delivering the same rows) change nothing ----
  const snapshot = JSON.stringify(C.recipe());
  C.receive([...C.rows].reverse());
  C.receive(C.rows.slice(1));
  check("duplicate and out-of-order rows change nothing", JSON.stringify(C.recipe()) === snapshot);

  // ---- reconnection: Bea goes offline; the turn passes to her; her change waits and goes when she's back ----
  await ada.client.mutation(api.sessions.pass, { sessionId });
  await B.refresh();
  bea.faults.offline = true;
  B.apply({ k: "ripple", x: 0.2, y: 0.1, r: 0.6, amp: 0.02, wl: 0.22 });
  await sleep(700);
  const whileOffline = { pending: B.pending.length, shown: B.recipe().ops.length, server: (await A.refresh(), A.rows.length) };
  bea.faults.offline = false;
  await settle(A, A2, B, C);
  check("offline: the change stays on the phone (shown), then lands once on reconnect", whileOffline.pending === 1 && whileOffline.server === 3 && B.rows.length === 4 && rowsOf(B) === rowsOf(A), `${JSON.stringify(whileOffline)} → ${rowsOf(B)} (refused while offline ${bea.faults.offlineRefusals}×)`);

  // ---- undo travels as a row: everyone sees the same thing ----
  B.undo();
  await settle(A, A2, B, C);
  check("undo is shared: every device shows the same artwork", same(A.recipe(), B.recipe()) && same(A.recipe(), C.recipe()) && same(A.recipe(), A2.recipe()) && A.recipe().ops.length === 3, rowsOf(A));
  await bea.client.mutation(api.sessions.pass, { sessionId });

  // ---- session restore: Cal's app is closed and opened again (a new client, the same device store) ----
  const cal2 = device("cal-reopened", calGuests);
  const saved = cal2.client.savedGuest();
  const resumed = await cal2.client.resumeGuest();
  const C2 = syncFor(cal2, sessionId, base, calP.id);
  await C2.refresh();
  const calView = await cal2.client.query(api.sessions.get, { sessionId });
  check("session restore: the reopened app is the same guest, sees everything, and holds the turn", saved?.displayName === "Cal" && resumed?.id === calP.id && same(C2.recipe(), A.recipe()) && (calView as { yourTurn: boolean }).yourTurn === true, `saved ${saved?.displayName}, same principal ${resumed?.id === calP.id}`);
  C2.apply({ k: "drag", pts: [-0.3, 0, -0.1, 0.05, 0.1, 0.1], r: 0.15 });
  await settle(A, B, C2);
  check("the restored guest's change reaches everyone", rowsOf(A) === rowsOf(C2) && rowsOf(A) === rowsOf(B) && A.rows.at(-1)?.byName === "Cal", rowsOf(A));

  // ---- unauthorized access ----
  const sam = device("sam");
  await sam.client.signInAsDevUser("sam");
  const other = await ada.client.mutation(api.sessions.start, { title: "Ada's other session", recipe: JSON.stringify(recipe) });
  const denials = {
    memberNotInvited: await refused(sam.client.query(api.sessions.get, { sessionId })),
    memberNotInvitedOps: await refused(sam.client.query(api.sessions.ops, { sessionId, after: 0 })),
    guestOtherSession: await refused(bea.client.query(api.sessions.get, { sessionId: other.sessionId })),
    guestOwnCreations: await refused(bea.client.query(api.creations.list, {})),
    guestInvites: await refused(bea.client.mutation(api.sessions.invite, { sessionId, label: "Eve" })),
    guestRemoves: await refused(bea.client.mutation(api.sessions.remove, { sessionId, key: calP.id })),
    guestEnds: await refused(bea.client.mutation(api.sessions.end, { sessionId })),
    signedOut: await refused(new FeltKitClient({ url: BASE, session: "bearer", tokens: memoryStore() }).query(api.sessions.get, { sessionId })),
  };
  const notRefused = Object.entries(denials).filter(([, v]) => !v).map(([k]) => k);
  check("unauthorized: an uninvited member, another session, a guest's account reach, host-only actions, signed out", notRefused.length === 0, notRefused.length ? `NOT refused: ${notRefused.join(", ")}` : Object.entries(denials).map(([k, v]) => `${k} → ${v.split(":")[0]}`).join("; "));

  // ---- removal and revocation ----
  await ada.client.mutation(api.sessions.remove, { sessionId, key: calP.id });
  C2.apply({ k: "swirl", x: 0, y: 0, r: 0.4, a: 1 });
  await settle(C2);
  const afterRemoval = {
    change: C2.refused ?? "",
    read: await refused(cal2.client.query(api.sessions.get, { sessionId })),
    rejoin: await refused(cal2.client.mutation(api.sessions.join, { sessionId })),
    resume: (await device("cal-third", calGuests).client.resumeGuest().catch(() => null)) === null,
    redeem: await refused(device("cal-new").client.redeemGuestLink(token(calInvite.url), "Cal again")),
  };
  check("removed: the guest's change is refused, reading and rejoining fail, the link can't be resumed or redeemed", !!afterRemoval.change && !!afterRemoval.read && !!afterRemoval.rejoin && afterRemoval.resume && !!afterRemoval.redeem, JSON.stringify(afterRemoval));
  const stillB = await bea.client.query(api.sessions.get, { sessionId });
  check("the others play on", (stillB as { participants: unknown[] }).participants.length >= 2);

  // ---- everyone who is still in builds the identical artwork ----
  await settle(A, A2, B);
  const finals = [A, A2, B].map((x) => JSON.stringify(build(x.recipe(), { hw: 1, hh: 1.6 }).elements).length);
  check("all remaining devices hold the same ordered changes and build the same artwork", same(A.recipe(), A2.recipe()) && same(A.recipe(), B.recipe()) && new Set(finals).size === 1, rowsOf(A));

  // ---- ending it: nobody can change it any more ----
  await ada.client.mutation(api.sessions.end, { sessionId });
  A.apply({ k: "swirl", x: 0, y: 0, r: 0.3, a: 1 });
  await settle(A);
  check("ended: a change after the end is refused", !!A.refused, A.refused ?? "");
} catch (e) {
  check("run completed", false, (e as Error).stack ?? String(e));
}

const failed = checks.filter((c) => !c.ok).length;
mkdirSync(join(ROOT, "docs/evidence"), { recursive: true });
writeFileSync(join(ROOT, "docs/evidence/multiplayer-e2e.json"), JSON.stringify({ at: new Date().toISOString(), server: "feltkit dev (local)", clients: "FeltKitClient over HTTP, bearer sessions, one per device; SessionSync from shared/play/sync.ts", ms: Date.now() - started, passed: checks.length - failed, failed, checks }, null, 2) + "\n");
console.log(`${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
