/**
 * Pattern Lab's products against Prodigi's real SANDBOX, through the same path the server uses (@appport/prodigi's
 * localInvoker behind @feltdb/commerce's appportFulfillment). Nothing here is Pattern Lab code talking to Prodigi
 * directly: it is the shared adapter, driven with Pattern Lab's catalog.
 *
 *   (default)  read-only: product details (print area, ships-to) and a quote per product and country; the margin at
 *              Pattern Lab's retail. → docs/evidence/prodigi-sandbox.json
 *   --render   renders the real print file for one product of each kind, exactly as the order service would
 *              (feltkit/orders.ts: the pattern source kind, the vendor's print-area pixels, 300 ppi), from a genuine
 *              Pattern Lab creation (docs/evidence/print-files/order-artwork.json). → docs/evidence/print-files/*.png
 *   --order --asset-base <https URL of docs/evidence/print-files/>
 *              creates one SANDBOX order per product kind with those files, replays it (idempotency), finds it and
 *              cancels it. Sandbox orders are never made or shipped, and nothing is charged.
 *
 *   PRODIGI_API_KEY=… node --import tsx scripts/prodigi-sandbox.mts [--render] [--order --asset-base https://…/]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { appportFulfillment, chooseShipping, price, money, formatMoney, type CapabilityInvoker } from "@feltdb/commerce";
import { localInvoker, PRODIGI_EVIDENCE } from "@appport/prodigi";
import { PRODUCTS, SELL_TO, pageFor, productTitle, type Product } from "../shared/catalog.js";
import { invalidOrderArtwork, type OrderArtwork } from "../shared/orderArtwork.js";
import { renderRecipe } from "../feltkit/render/pattern.js";

const apiKey = process.env.PRODIGI_API_KEY;
if (!apiKey) throw new Error("PRODIGI_API_KEY is not set");
const rendering = process.argv.includes("--render");
const ordering = process.argv.includes("--order");
const assetBase = process.argv[process.argv.indexOf("--asset-base") + 1];
if (ordering && !assetBase?.startsWith("https://")) throw new Error("--order needs --asset-base https://…/");
const OUT = "docs/evidence/prodigi-sandbox.json";
const FILES = "docs/evidence/print-files";

const calls: Array<{ capability: string; ms: number; ok: boolean }> = [];
const http = async (r: { url: string; method?: string; headers?: Record<string, string>; body?: unknown; signal?: AbortSignal }) => {
  const res = await fetch(r.url, { method: r.method ?? "GET", headers: r.headers, body: r.body as string | undefined, signal: r.signal });
  const text = await res.text();
  return { status: res.status, ok: res.ok, headers: { get: (n: string) => res.headers.get(n) }, text: async () => text, json: async () => JSON.parse(text) };
};
const inner = await localInvoker({ apiKey, fetch: http, applicationId: "pattern-lab", config: { environment: "sandbox" } });
const invoke: CapabilityInvoker = async (capability, input, options) => {
  const t0 = performance.now();
  try {
    const r = await (inner as CapabilityInvoker)(capability, input, options);
    calls.push({ capability, ms: Math.round(performance.now() - t0), ok: true });
    return r;
  } catch (e) {
    calls.push({ capability, ms: Math.round(performance.now() - t0), ok: false });
    throw e;
  }
};
const prodigi = appportFulfillment({ name: "prodigi", invoke, capabilities: PRODIGI_EVIDENCE, metadata: { source: "pattern-lab" } });

const previous = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, "utf8")) as { products?: unknown[]; printFiles?: unknown[]; orders?: unknown[] }) : {};
const results: Array<{ product: string; printArea: [number, number] | null; [k: string]: unknown }> = [];
for (const p of PRODUCTS) {
  const d = await prodigi.productDetails(p.source.sku, p.source.attributes);
  const area = d.printAreas?.find((a) => a.name === "default") ?? d.printAreas?.[0];
  const page = pageFor(p, "portrait");
  const areaAspect = area ? Math.min(area.width, area.height) / Math.max(area.width, area.height) : NaN;
  const pageAspect = page.widthIn / page.heightIn;
  const quotes: Record<string, unknown> = {};
  for (const c of SELL_TO) {
    if (d.shipsTo.length && !d.shipsTo.includes(c.code)) {
      quotes[c.code] = "does not ship";
      continue;
    }
    try {
      const q = chooseShipping(await prodigi.quote({ sku: p.source.sku, copies: 1, attributes: p.source.attributes }, c.code, "USD"), c.code);
      if (!q) {
        quotes[c.code] = "no method";
        continue;
      }
      const b = price(money(p.retailUsd, "USD"), q, { shippingRoundTo: 50, feePercent: 2.9, feeFixed: 30, minMargin: 300 });
      quotes[c.code] = { method: q.shippingMethod, vendor: formatMoney(b.vendorCost), customer: formatMoney(b.subtotal), grossMargin: formatMoney(b.grossMargin), sellable: b.sellable, from: q.fulfillmentCountry };
    } catch (e) {
      quotes[c.code] = `error: ${(e as Error).message}`;
    }
  }
  const row = {
    product: p.id,
    title: productTitle(p),
    sku: p.source.sku,
    attributes: p.source.attributes,
    sizeIn: [d.widthIn, d.heightIn],
    printArea: area ? ([area.width, area.height] as [number, number]) : null,
    catalogPageIn: [page.widthIn, page.heightIn],
    // Pattern Lab draws the pattern for the print area's own shape (more pattern, never stretched), so a difference
    // between the catalogue's nominal size and the vendor's print area changes how much pattern shows, nothing else.
    aspectDiffPct: Math.round((Math.abs(areaAspect - pageAspect) / pageAspect) * 10000) / 100,
    shipsTo: d.shipsTo,
    quotes,
  };
  results.push(row);
  console.log(`${p.id.padEnd(20)} ${p.source.sku.padEnd(26)} area ${area ? `${area.width}×${area.height}` : "none"}  Δ ${row.aspectDiffPct}%  US: ${JSON.stringify(quotes.US)}`);
}

/** One product of each kind: the first in the catalogue. */
const oneOfEach = (): Product[] => {
  const kinds = new Map<string, Product>();
  for (const p of PRODUCTS) if (!kinds.has(p.kind)) kinds.set(p.kind, p);
  return [...kinds.values()];
};

let printFiles = (previous.printFiles ?? []) as Array<{ product: string; file: string; widthPx: number; heightPx: number; sha256: string; bytes: number; ms: number }>;
if (rendering) {
  mkdirSync(FILES, { recursive: true });
  const artwork = JSON.parse(readFileSync(`${FILES}/order-artwork.json`, "utf8")) as OrderArtwork;
  const bad = invalidOrderArtwork(artwork);
  if (bad) throw new Error(`order-artwork.json: ${bad}`);
  printFiles = [];
  for (const p of oneOfEach()) {
    const area = results.find((r) => r.product === p.id)!.printArea;
    if (!area) throw new Error(`${p.id}: no print area`);
    // As the order service does (feltkit/orders.ts): the vendor's print-area pixels, portrait unless turned.
    const [w, h] = artwork.orientation === "landscape" && p.turnable ? [Math.max(...area), Math.min(...area)] : [Math.min(...area), Math.max(...area)];
    const r = await renderRecipe(artwork.recipe, w, h, { scale: artwork.scale, ppi: 300 });
    const file = `${p.id}.png`;
    writeFileSync(`${FILES}/${file}`, r.bytes);
    printFiles.push({ product: p.id, file, widthPx: r.widthPx, heightPx: r.heightPx, sha256: r.sha256, bytes: r.bytes.length, ms: r.ms });
    console.log(`rendered ${file}: ${r.widthPx}×${r.heightPx}, ${(r.bytes.length / 1e6).toFixed(1)} MB, ${r.ms} ms`);
  }
}

let orders = (previous.orders ?? []) as unknown[];
if (ordering) {
  orders = [];
  for (const p of oneOfEach()) {
    const f = printFiles.find((x) => x.product === p.id);
    if (!f) throw new Error(`no print file for ${p.id}: run --render first`);
    const assetUrl = `${assetBase!.replace(/\/?$/, "/")}${f.file}`;
    const head = await fetch(assetUrl, { method: "HEAD" });
    if (!head.ok) throw new Error(`${assetUrl} is not reachable (${head.status}): push docs/evidence/print-files first`);
    const orderId = `pl_sandbox_${p.id}_${Date.now().toString(36)}`;
    const submit = { orderId, shippingMethod: "Budget" as const, recipient: { name: "Pattern Lab Sandbox", address: { line1: "1 Main St", townOrCity: "Springfield", stateOrCounty: "IL", postalOrZipCode: "62701", countryCode: "US" } }, item: { sku: p.source.sku, copies: 1, attributes: p.source.attributes }, assetUrl };
    const first = await prodigi.submitOrder(submit as never);
    // The same order again (a retry after a lost response): Prodigi's idempotency must return the same order.
    const again = await prodigi.submitOrder(submit as never);
    const found = await prodigi.findOrder(orderId);
    const vendorOrderId = first.kind === "on-hold" ? first.vendorOrderId : first.order.vendorOrderId;
    const againId = again.kind === "on-hold" ? again.vendorOrderId : again.order.vendorOrderId;
    const cancelled = await prodigi.cancelOrder(vendorOrderId);
    const cancelledAgain = await prodigi.cancelOrder(vendorOrderId);
    const row = { product: p.id, sku: p.source.sku, asset: assetUrl, assetSha256: f.sha256, printFilePx: [f.widthPx, f.heightPx], orderId, vendorOrderId, first: first.kind, replaySameOrder: againId === vendorOrderId, found: found?.vendorOrderId === vendorOrderId, cancel: cancelled, cancelAgain: cancelledAgain };
    orders.push(row);
    console.log(JSON.stringify(row));
  }
}

const ms = calls.map((c) => c.ms).sort((a, b) => a - b);
const summary = {
  at: new Date().toISOString(),
  environment: "sandbox",
  note: "Prodigi SANDBOX: catalogue, quotes and test orders only. Nothing was made, shipped or charged.",
  calls: calls.length,
  failedCalls: calls.filter((c) => !c.ok).length,
  medianMs: ms[Math.floor(ms.length / 2)],
  maxMs: ms.at(-1),
  products: results,
  printFiles,
  orders,
};
writeFileSync(OUT, JSON.stringify(summary, null, 2) + "\n");
console.log(`calls ${summary.calls}, failed ${summary.failedCalls}, median ${summary.medianMs} ms, max ${summary.maxMs} ms`);
