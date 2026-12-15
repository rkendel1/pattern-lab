// The journeys the harness drives (scripts/screens/run.mts): what a person does, through the real screens, against
// the real server. Each check reads what the app or the server actually holds afterwards.
import { writeFileSync, mkdirSync } from "node:fs";
import type { Phone } from "./run.mts";
import type { HarnessCommerce } from "./commerce.mts";
import type { Op, Recipe } from "../../shared/engine/types.ts";
import type { OpRow } from "../../shared/session.ts";

interface Kit {
  phone(name: string, query?: string): Promise<Phone>;
  check(name: string, ok: boolean, detail?: string): void;
  sleep(ms: number): Promise<void>;
  commerce: HarnessCommerce;
  strokes: { circle(cx: number, cy: number, r: number, turns: number, n?: number): Array<[number, number]>; line(x0: number, y0: number, x1: number, y1: number, n?: number): Array<[number, number]> };
}

type Draft = { recipe: Recipe; redo: Op[]; title: string; creationId: string | null; key: string };
const draft = (p: Phone) => p.page.evaluate(() => (window as unknown as { __draft(): unknown }).__draft()) as Promise<Draft>;
const shared = (p: Phone) => p.page.evaluate(() => ((window as unknown as { __shared?: unknown[] }).__shared ?? []).slice()) as Promise<Array<{ message?: string; uri?: string; mimeType?: string }>>;
const kinds = (d: Draft) => d.recipe.ops.map((o) => o.k);

export async function journeys(k: Kit) {
  const { phone, check, sleep, strokes } = k;

  // ------------------------------------------------------------ 1. Hand someone the phone: no account, no instructions
  const a = await phone("phone A");
  await a.shot("play-first-launch", "First launch: a pattern, ready to touch, with one line of hint");
  let d = await draft(a);
  check("first launch shows a playable pattern with no changes", d.recipe.ops.length === 0, d.recipe.base.family);

  await a.touch([strokes.line(0.2, 0.35, 0.75, 0.55, 24)], 700);
  d = await draft(a);
  check("one-finger drag pushes the pattern (a drag op)", kinds(d).join() === "drag", kinds(d).join());
  await a.shot("play-pushed", "Dragged a finger across: the pattern follows it (Push brush, the default)");

  await a.press("button", "Swirl");
  await a.touch([[[0.5, 0.42], ...strokes.circle(0.5, 0.42, 0.18, 1.15, 36)]], 900);
  d = await draft(a);
  check("sweeping round with the Swirl brush swirls it", d.recipe.ops.at(-1)?.k === "swirl" && Math.abs((d.recipe.ops.at(-1) as { a: number }).a) > 1, JSON.stringify(d.recipe.ops.at(-1)));
  await a.shot("play-swirled", "Swirl brush: finger down at the eye, sweep around it");

  await a.touch([strokes.line(0.45, 0.6, 0.3, 0.6, 16), strokes.line(0.55, 0.6, 0.7, 0.6, 16)], 600);
  d = await draft(a);
  check("two fingers spreading explode the pattern there (pinch, s > 0)", d.recipe.ops.at(-1)?.k === "pinch" && (d.recipe.ops.at(-1) as { s: number }).s > 0, JSON.stringify(d.recipe.ops.at(-1)));
  const turn = (i: number, r: number, sign: number): [number, number] => [0.5 + sign * r * Math.cos(i * 0.06) * 0.8, 0.3 + sign * r * Math.sin(i * 0.06) * 0.5];
  await a.touch([Array.from({ length: 18 }, (_, i) => turn(i, 0.18, -1)), Array.from({ length: 18 }, (_, i) => turn(i, 0.18, 1))], 600);
  d = await draft(a);
  check("two fingers turning twist it", d.recipe.ops.at(-1)?.k === "twist", JSON.stringify(d.recipe.ops.at(-1)));
  await a.shot("play-twisted", "Two fingers: spread to explode, turn to twist");

  const before = d.recipe.ops.length;
  await a.tapCanvas(0.62, 0.72);
  await sleep(500);
  d = await draft(a);
  check("a tap changes the colour of the shape under it", d.recipe.ops.length === before + 1 && d.recipe.ops.at(-1)?.k === "recolor", JSON.stringify(d.recipe.ops.at(-1)));
  await a.doubleTap(0.3, 0.25);
  await sleep(500);
  d = await draft(a);
  check("a double tap re-rolls that area (one reseed op, no recolour)", d.recipe.ops.at(-1)?.k === "reseed" && d.recipe.ops.length === before + 2, kinds(d).join());
  await a.shot("play-recolored-rerolled", "Tap: recolour a shape. Double tap: re-roll that area");

  const n = d.recipe.ops.length;
  await a.press("button", "Undo");
  await a.press("button", "Undo");
  d = await draft(a);
  check("undo takes back the last changes (kept for redo)", d.recipe.ops.length === n - 2 && d.redo.length === 2);
  await a.press("button", "Redo");
  d = await draft(a);
  check("redo puts one back", d.recipe.ops.length === n - 1 && d.redo.length === 1);

  await a.press("button", "Magic");
  await a.shot("play-magic", "Magic: the named actions (Swirl it, Mix it up, Explode it, …) and keep-part-of-it choices");
  await a.press("button", "Make it symmetrical");
  d = await draft(a);
  check("“Make it symmetrical” adds a kaleidoscope", d.recipe.ops.at(-1)?.k === "mirror", JSON.stringify(d.recipe.ops.at(-1)));
  await a.press("button", "Tune");
  await a.shot("play-tune", "Tune: density, detail, wildness, weight; colours; style");
  await a.press("button", "Tune");
  await a.shot("play-symmetric", "After “Make it symmetrical”");

  const kept = await draft(a);
  await a.press("button", "Surprise me");
  d = await draft(a);
  check("Surprise me makes a whole new pattern", d.key !== kept.key && d.recipe.ops.length === 0);
  await a.shot("play-surprise", "Surprise me: something new (the last one is kept)");
  await a.press("button", "Previous pattern");
  d = await draft(a);
  check("the previous pattern comes back unchanged (never lost)", JSON.stringify(d.recipe) === JSON.stringify(kept.recipe));

  await a.press("button", "Save");
  await a.text("Kept on this phone");
  check("Save with no account keeps it on the phone", true);
  await a.shot("play-saved-locally", "Save with no account: kept on this phone");

  await a.press("button", "Share");
  await a.press("button", "Send a picture");
  let s = await shared(a);
  for (let i = 0; i < 40 && !s.length; i++) (await sleep(250), (s = await shared(a)));
  check("“Send a picture” makes a PNG on the phone and opens the share sheet", s.length === 1 && s[0]!.mimeType === "image/png", JSON.stringify(s[0]));
  await a.shot("share-no-account", "Share: a picture made on the phone (no account), links and downloads after signing in");
  await a.press("button", "Back");

  await a.press("button", "Variations");
  await a.shot("variations", "Variations of the current pattern; tap one to keep playing with it");
  await a.press("button", "Back");
  await a.press("button", /history$/);
  await a.shot("history-steps", "History: every step, tap one to go back to it");
  await a.press("button", "Back");

  // ------------------------------------------------------------ 2. An account: saved versions, branches, sharing
  await a.press("tab", "My Creations");
  await a.shot("creations-signed-out", "My Creations before signing in: everything kept on this phone");
  await a.press("button", "Sign in");
  await a.press("button", "Continue as Ada Lovelace");
  await sleep(800);
  await a.press("tab", "Play");
  await a.press("button", "Save");
  await a.text(/Saved · version 1/);
  d = await draft(a);
  check("saving to the account makes version 1", !!d.creationId);
  await a.press("button", "Draw");
  await a.touch([strokes.line(0.15, 0.8, 0.85, 0.2, 26)], 700);
  await a.press("button", "Save");
  await a.text(/Saved · version 2/);
  await a.press("button", /history$/);
  await a.text("Saved versions");
  await a.page.mouse.wheel(0, 2000);
  await a.shot("history-versions", "Saved versions as a tree: open one to branch, or compare");
  await a.press("button", "Open");
  await a.press("button", "Push");
  await a.touch([strokes.line(0.7, 0.3, 0.4, 0.4, 16)], 500);
  await a.press("button", "Save");
  await a.text(/Saved · version 3/);
  await a.press("button", /history$/);
  await a.page.mouse.wheel(0, 2000);
  await a.shot("history-branch", "Opening an earlier version and changing it saved a branch (version 3 from 1)");
  await a.press("button", "Compare");
  await a.shot("compare", "Compare a version with now");
  await a.press("button", "Back");
  await a.press("button", "Back");

  await a.press("button", "Share");
  await a.press("button", "Public in Explore");
  await sleep(600);
  await a.press("switch", /Let people remix it/);
  await sleep(600);
  await a.shot("share-public", "Share: public in Explore, remixing allowed; the link opens this pattern only");
  await a.press("button", "Send the link");
  s = await shared(a);
  const code = /open\/([0-9a-f]{32})/.exec(s.at(-1)?.message ?? "")?.[1];
  check("sharing gives a link with a share code", !!code, s.at(-1)?.message);
  await a.press("button", "Back");
  const artwork = await draft(a);

  // ------------------------------------------------------------ 3. Someone else remixes it (lineage kept)
  const b = await phone("phone B");
  await b.press("tab", "My Creations");
  await b.press("button", "Sign in");
  await b.press("button", "Continue as Sam Rivera");
  await sleep(600);
  await b.press("tab", "Explore");
  await sleep(800);
  await b.page.mouse.wheel(0, 2400);
  await b.shot("explore-community", "Explore: day, featured, styles, palettes, and community patterns (no likes or counts)");
  await b.press("tab", "Shared");
  await b.type("Paste a link or a share code", `patternlab://open/${code}`);
  await b.press("button", "Open");
  await b.text("Remix it");
  await b.shot("open-shared", "Opening a shared link: Ada's pattern, remixable");
  await b.press("button", "Remix it");
  await b.text(/Remix of Ada Lovelace/);
  await b.shot("remix", "Sam's remix: a new creation of Sam's that keeps where it came from");
  check("remix creates the remixer's own creation with lineage", true);

  // ------------------------------------------------------------ 4. Making a pattern together (real clients, real server)
  await a.press("tab", "Shared");
  await a.press("button", "Start a session");
  await a.text(/Your turn/);
  s = await shared(a);
  const invite = s.at(-1)?.message ?? "";
  const token = /[?&]guest=([^&\s]+)/.exec(invite)?.[1];
  const sessionId = /[?&]session=([^&\s]+)/.exec(invite)?.[1];
  check("starting a session gives an invitation link", !!token && !!sessionId, invite.slice(0, 80));
  await a.shot("session-host", "Ada's session: her turn; the invite went out through the share sheet");

  const c = await phone("phone C (guest)", `?guest=${token}`);
  await c.text("You're invited");
  await c.shot("guest-invited", "A friend opens the link: no account, just a name");
  await c.type("Your name", "Lee");
  await c.press("button", "Join");
  await c.text(/Ada Lovelace's turn/);
  await c.shot("guest-watching", "Lee is in, watching Ada's turn");

  await a.press("button", "Push");
  await a.touch([strokes.line(0.25, 0.5, 0.7, 0.45, 20)], 600);
  await sleep(1500);
  await a.press("button", "Pass the turn");
  await c.text(/Your turn/, 15_000);
  await c.shot("guest-turn", "Ada passed the turn: Lee sees her change live and it's now his turn");
  await c.press("button", "Swirl");
  await c.touch([[[0.5, 0.5], ...strokes.circle(0.5, 0.5, 0.2, 1, 30)]], 800);
  await sleep(2000);
  const rowsOf = (p: Phone) => p.page.evaluate(async (id) => {
    const w = window as unknown as { __client: { query(f: unknown, a: unknown): Promise<unknown> }; __api: { sessions: { ops: unknown } } };
    return w.__client.query(w.__api.sessions.ops, { sessionId: id, after: 0 });
  }, sessionId) as unknown as Promise<OpRow[]>;
  const ra = await rowsOf(a).catch((e) => (check("host reads the session rows", false, String(e)), [] as OpRow[]));
  const rc = await rowsOf(c).catch((e) => (check("guest reads the session rows", false, String(e)), [] as OpRow[]));
  check("both phones hold the same ordered changes (host's push, guest's swirl)", ra.length === 2 && JSON.stringify(ra) === JSON.stringify(rc) && ra[0]!.byName === "Ada Lovelace" && ra[1]!.byName === "Lee", ra.map((r) => `${r.seq}:${r.byName}`).join(", "));
  await a.press("button", "People");
  await a.shot("host-sees-guest", "Ada sees Lee's swirl as it lands, and who changed what");

  // Removal: the host removes Lee; his link is revoked and the session closes to him.
  await a.press("button", "Remove Lee");
  await sleep(1500);
  await c.text(/can't open this session/, 15_000);
  await c.shot("guest-removed", "Ada removed Lee: his link is revoked and the session is closed to him");
  check("a removed guest loses access at once", true);
  const again = await phone("phone C again", `?guest=${token}`);
  await again.type("Your name", "Lee");
  await again.press("button", "Join");
  await again.text(/expired or was withdrawn/, 15_000);
  check("the revoked invitation can't be used again", true);
  await again.shot("revoked-link", "Opening the revoked link again: refused");
  await again.close();
  await c.close();

  // ------------------------------------------------------------ 5. A challenge: same start, private entries, a vote
  await a.press("button", "Back");
  await a.press("button", "Start a challenge");
  await a.text(/Submit my entry/);
  s = await shared(a);
  const ctoken = /[?&]guest=([^&\s]+)/.exec(s.at(-1)?.message ?? "")?.[1];
  await a.press("button", "Swirl");
  await a.touch([[[0.4, 0.4], ...strokes.circle(0.4, 0.4, 0.15, 1, 24)]], 700);
  await a.press("button", "Submit my entry");
  await a.text(/Entry in/);
  const m = await phone("phone D (guest)", `?guest=${ctoken}`);
  await m.type("Your name", "Mo");
  await m.press("button", "Join");
  await m.text(/Submit my entry/);
  await m.touch([strokes.line(0.2, 0.2, 0.8, 0.8, 20)], 600);
  await m.press("button", "Submit my entry");
  await m.text(/Entry in/);
  await m.shot("challenge-entry", "Mo plays from the same start and submits; entries stay hidden until voting");
  await a.press("button", "Open voting");
  await m.text(/Vote for your favourite/, 15_000);
  await m.press("button", "Vote for Ada Lovelace");
  await a.press("button", "Vote for Mo");
  await m.shot("challenge-vote", "Voting: everyone sees all entries, one vote each, not for their own");
  await a.press("button", "Close and show results");
  await m.text(/Results/, 15_000);
  await m.shot("challenge-results", "Results");
  check("challenge: entries, voting and results across two phones", true);
  await m.close();
  await a.press("button", "Back");

  // ------------------------------------------------------------ 6. Shop (test mode)
  await a.press("tab", "Shop");
  await a.shot("shop", "Shop: the pattern on each product's own shape");
  await a.page.mouse.wheel(0, 1600);
  await a.shot("shop-more", "Canvas and phone cases");
  await a.page.mouse.wheel(0, -1600);
  await a.press("button", /18 × 24 in/);
  await a.text(/^Pay \$/, 30_000);
  await a.shot("order-poster", "Order: 18 × 24 poster, live price from the shared order service (test mode)");
  await a.press("button", "Landscape");
  await a.text(/^Pay \$/, 30_000);
  await a.shot("order-poster-landscape", "Turned to landscape: more pattern, nothing stretched");
  await a.press("button", "Back");
  await a.page.mouse.wheel(0, 1600);
  await a.press("button", /iPhone 17 Pro/);
  await a.text(/^Pay \$/, 30_000);
  await a.shot("order-case", "Phone case: always portrait, camera opening shown");
  const pay = await a.page.evaluate(() => [...document.querySelectorAll("*")].map((e) => (e as HTMLElement).innerText).find((t) => /^Pay \$[\d.]+$/.test(t ?? "")) ?? "");
  await a.press("button", pay);
  for (let i = 0; i < 240 && k.commerce.stripe.sessions.size === 0; i++) await sleep(500);
  const payScreen = k.commerce.stripe.sessions.size ? "" : (await a.page.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(-900);
  check("paying starts a (test) checkout after the artwork is uploaded and the print drawn", k.commerce.stripe.sessions.size === 1, payScreen);
  const session = [...k.commerce.stripe.sessions.values()][0];
  if (session) k.commerce.stripe.pay(session.id);
  await a.press("button", "Back");
  await a.page.mouse.wheel(0, -3000);
  await a.press("button", /^Orders/);
  await sleep(1500);
  await a.press("button", "Refresh");
  await a.text(/Order placed|printer|being made|Sent/i, 60_000);
  await a.shot("orders", "Orders: paid (Stripe stand-in), sent to the printer (Prodigi simulator)");
  const vendor = [...k.commerce.sim.orders.values()][0];
  check("the order reached the (simulated) printer exactly once", k.commerce.sim.orders.size === 1, vendor ? vendor.id : "none");

  // The creation used for the sandbox print files: Ada's own, made through these screens.
  mkdirSync("docs/evidence/print-files", { recursive: true });
  writeFileSync("docs/evidence/print-files/order-artwork.json", JSON.stringify({ v: 1, recipe: artwork.recipe, orientation: "portrait", scale: 1, title: artwork.title }, null, 2) + "\n");
  await b.close();
  await a.close();
}
