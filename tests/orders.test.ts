/**
 * Ordering a pattern, end to end, on a real FeltDB (createTestApp), through the real HTTP path (FeltKit's ctx.fetch) to
 * stand-ins: Prodigi (the @appport/prodigi simulator, served over HTTP), Stripe and storage (@feltdb/commerce/testing).
 * Stand-ins, not the vendors: the real sandbox run is scripts/prodigi-sandbox.mts (docs/evidence/prodigi-sandbox.json).
 *
 * What it proves: Pattern Lab orders through the shared order service and the shared Prodigi provider; the print file
 * is the recipe rendered for the product ordered at the vendor's exact print-area pixels, never stretched; one vendor
 * order per order even when the vendor's answer is lost; tracking reaches the customer.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { createTestApp, type TestApp } from "@feltdb/feltkit/testing";
import { ProdigiSimulator, serveSimulator, type ServedSimulator, type SimulatedProduct } from "@appport/prodigi/testing";
import { StorageStandIn, StripeStandIn, standInEnvironment, stopAll } from "@feltdb/commerce/testing";
import { api } from "../feltkit/_generated/api.js";
import { PRODUCTS } from "../shared/catalog.js";
import { surprise } from "../shared/engine/surprise.js";
import type { OrderArtwork } from "../shared/orderArtwork.js";

/** Print areas at 30 ppi instead of 300 so renders stay fast. */
const PPI = 30;
const PRODUCTS_AT_PRODIGI: SimulatedProduct[] = PRODUCTS.map((p) => {
  const [w, h] = [p.shortIn, p.longIn];
  const attrs = Object.fromEntries(Object.entries(p.source.attributes).map(([k, v]) => [k, [v, "other"]]));
  const combos = Object.keys(attrs).length ? [p.source.attributes, Object.fromEntries(Object.keys(attrs).map((k) => [k, "other"]))] : [{}];
  return {
    sku: p.source.sku,
    dimensions: { width: w, height: h, units: "in" as const },
    attributes: attrs,
    variants: combos.map((a) => ({ attributes: a, shipsTo: ["US", "CA", "GB"], area: [Math.round(w * PPI), Math.round(h * PPI)] as [number, number] })),
    cost: p.kind === "phone-case" ? 9 : w * h * 0.08,
    fulfillmentCountry: "US",
  };
});

let sim: ProdigiSimulator;
let prodigi: ServedSimulator;
let stripe: StripeStandIn;
let storage: StorageStandIn;
let t: TestApp;
const saved = { ...process.env };

before(async () => {
  sim = new ProdigiSimulator({ products: PRODUCTS_AT_PRODIGI });
  prodigi = await serveSimulator(sim);
  stripe = new StripeStandIn();
  storage = new StorageStandIn();
  await stripe.start();
  await storage.start();
  t = await createTestApp();
});

beforeEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, standInEnvironment(stripe, storage, "https://pattern-lab.fly.dev/"), { PRODIGI_API_KEY: sim.apiKey, PRODIGI_ENV: "sandbox", PRODIGI_BASE_URL: prodigi.url });
});

after(async () => {
  process.env = saved;
  await t.runtime.close?.();
  await prodigi.close();
  await stopAll(stripe, storage);
});

const artwork = (over: Partial<OrderArtwork> = {}): OrderArtwork => ({ v: 1, recipe: { ...surprise(77, { family: "retro" }), ops: [{ k: "swirl", x: 0, y: 0, r: 0.6, a: 2.5 }] }, orientation: "portrait", scale: 1, title: "Groove", ...over });

/** The app's order flow: offer, start, upload the composition, checkout. */
async function order(variantId: string, c: OrderArtwork = artwork()) {
  const offer = await t.action(api.orders.offer, { variantId, countryCode: "US", source: "pattern", width: 1000, height: 1000 });
  assert.equal(offer.available, true, offer.message);
  const started = await t.action(api.orders.start, { clientKey: `ck_${randomBytes(12).toString("hex")}`, variantId, countryCode: "US", source: "pattern", contentType: "application/json", acknowledgeLowQuality: false });
  const put = await fetch(started.uploadUrl, { method: "PUT", headers: started.uploadHeaders, body: JSON.stringify(c) });
  assert.equal(put.status, 200);
  const co = await t.action(api.orders.checkout, { orderId: started.orderId, token: started.token });
  return { ...started, checkoutUrl: co.checkoutUrl, total: co.total, offer };
}

const sessionOf = (url: string) => [...stripe.sessions.values()].find((s) => s.url === url)!;
const vendorOrders = (orderId: string) => [...sim.orders.values()].filter((o) => o.merchantReference === orderId);

async function printFile(orderId: string) {
  const [o] = vendorOrders(orderId);
  const item = (o!.request.items as Array<{ sku: string; attributes: Record<string, string>; assets: Array<{ url: string; md5Hash?: string }> }>)[0]!;
  const res = await fetch(item.assets[0]!.url);
  assert.equal(res.status, 200, "the vendor can download the print file");
  const bytes = Buffer.from(await res.arrayBuffer());
  return { item, bytes, png: PNG.sync.read(bytes), metadata: o!.request.metadata as Record<string, string> | undefined };
}

test("the catalog lists Pattern Lab's verified products and says ordering is open", async () => {
  const cat = await t.query(api.orders.catalog, {});
  assert.equal(cat.open, true);
  assert.equal(cat.test, true);
  assert.deepEqual(cat.products.map((p) => p.kind).filter((k, i, a) => a.indexOf(k) === i), ["poster", "framed", "canvas", "phone-case"]);
  delete process.env.STRIPE_SECRET_KEY;
  assert.equal((await t.query(api.orders.catalog, {})).open, false);
});

test("a pattern ordered, paid, made and shipped: one vendor order, the recipe rendered at the print area, tracking", async () => {
  const o = await order("poster-11x14");
  assert.match(o.total, /^\$\d+\.\d\d$/);
  stripe.pay(sessionOf(o.checkoutUrl).id);
  const submitted = await t.action(api.orders.refresh, { orderId: o.orderId, token: o.token });
  assert.equal(submitted.state, "submitted");
  assert.equal(submitted.product, "Poster, 11 × 14 in");
  assert.equal(vendorOrders(o.orderId).length, 1);
  const file = await printFile(o.orderId);
  assert.equal(file.item.sku, "GLOBAL-BLP-11X14");
  assert.deepEqual([file.png.width, file.png.height], [330, 420], "exactly the vendor's print area");
  assert.equal(file.item.assets[0]!.md5Hash, createHash("md5").update(file.bytes).digest("hex"));
  assert.equal(file.metadata?.source, "pattern-lab");
  const colours = new Set<number>();
  for (let i = 0; i < file.png.data.length; i += 4 * 37) colours.add(file.png.data.readUInt32BE(i));
  assert.ok(colours.size > 3, `only ${colours.size} colours`);
  const [vendor] = vendorOrders(o.orderId);
  sim.advance(vendor!.id, "shipped");
  const shipped = await t.action(api.orders.refresh, { orderId: o.orderId, token: o.token });
  assert.equal(shipped.state, "shipped");
  assert.ok(shipped.shipments[0]?.trackingUrl?.startsWith("https://"));
});

test("laid out per product, never stretched: a landscape canvas, a phone case that cannot turn", async () => {
  const wide = await order("canvas-16x20", artwork({ orientation: "landscape" }));
  stripe.pay(sessionOf(wide.checkoutUrl).id);
  assert.equal((await t.action(api.orders.refresh, { orderId: wide.orderId, token: wide.token })).state, "submitted");
  const canvas = await printFile(wide.orderId);
  assert.deepEqual([canvas.png.width, canvas.png.height], [600, 480]);
  assert.deepEqual(canvas.item.attributes, { wrap: "MirrorWrap" });
  const phone = await order("case-ip17pr", artwork({ orientation: "landscape", scale: 2 }));
  stripe.pay(sessionOf(phone.checkoutUrl).id);
  await t.action(api.orders.refresh, { orderId: phone.orderId, token: phone.token });
  const pc = await printFile(phone.orderId);
  assert.equal(pc.item.sku, "GLOBAL-TECH-IP17PR-CS-G");
  assert.deepEqual([pc.png.width, pc.png.height], [123, 207], "portrait: a phone case is never turned");
});

test("a damaged artwork file is refused before payment; nothing is charged or sent", async () => {
  const sessions = stripe.sessions.size;
  const started = await t.action(api.orders.start, { clientKey: `ck_${randomBytes(12).toString("hex")}`, variantId: "poster-18x24", countryCode: "US", source: "pattern", contentType: "application/json", acknowledgeLowQuality: false });
  await fetch(started.uploadUrl, { method: "PUT", headers: started.uploadHeaders, body: JSON.stringify({ v: 1, recipe: { v: 1, base: { family: "cubism" } }, orientation: "portrait", scale: 1, title: "x" }) });
  await assert.rejects(t.action(api.orders.checkout, { orderId: started.orderId, token: started.token }), /the artwork is not valid/);
  assert.equal(stripe.sessions.size, sessions);
  assert.equal(vendorOrders(started.orderId).length, 0);
});

test("the vendor creates the order but its answer is lost: settled by lookup, never a second vendor order", async () => {
  const o = await order("poster-11x14");
  stripe.pay(sessionOf(o.checkoutUrl).id);
  sim.fail({ kind: "lost-after-effect", match: /^POST \/v4\.0\/orders$/ });
  const first = await t.action(api.orders.refresh, { orderId: o.orderId, token: o.token });
  assert.equal(first.state, "submitted");
  assert.equal(vendorOrders(o.orderId).length, 1);
});

test("each order belongs to Pattern Lab and its customer; a wrong token reads nothing; operators only reconcile", async () => {
  const o = await order("framed-11x14-black");
  const r = await t.runtime.call("orders:record", { orderId: o.orderId }, { principal: null, via: "test" as never, internal: true });
  assert.ok(r.ok, JSON.stringify(r));
  const rec = r.value as { applicationId: string; tenantId: string; customerId: string };
  assert.deepEqual([rec.applicationId, rec.tenantId], ["pattern-lab", "pattern-lab"]);
  await assert.rejects(t.action(api.orders.refresh, { orderId: o.orderId, token: randomBytes(32).toString("base64url") }), /no such order/);
  await assert.rejects(t.as("sam").action(api.orders.reconcile, {}), /./);
  assert.equal(typeof (await t.as("ada").action(api.orders.reconcile, {}))[o.orderId], "string");
});

test("Pattern Lab contains no vendor or payment integration: no Prodigi or Stripe endpoint, header or key in its code", () => {
  const roots = ["feltkit", "shared", "native", "src"].filter((d) => { try { return statSync(d).isDirectory(); } catch { return false; } });
  const files: string[] = [];
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (n !== "_generated") walk(p); } else if (/\.(ts|tsx|mts)$/.test(n)) files.push(p); } };
  roots.forEach(walk);
  const offenders = files.filter((f) => /api(\.sandbox)?\.prodigi\.com|api\.stripe\.com|X-API-Key|checkout\/sessions|sk_(test|live)_/i.test(readFileSync(f, "utf8")));
  assert.deepEqual(offenders, []);
});
