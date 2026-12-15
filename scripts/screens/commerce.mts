// Ordering in TEST MODE for the browser journeys: the shared order service (feltkit/orders.ts) runs for real against
// the Prodigi simulator from @appport/prodigi/testing (seeded with the print areas and US costs Prodigi's real sandbox
// gave, docs/evidence/prodigi-sandbox.json) and the Stripe and storage stand-ins from @feltdb/commerce/testing.
// Nothing is charged or printed; the app shows its test-mode notice.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ProdigiSimulator, serveSimulator, type SimulatedProduct } from "@appport/prodigi/testing";
import { StorageStandIn, StripeStandIn, standInEnvironment, stopAll } from "@feltdb/commerce/testing";
import { PRODUCTS } from "../../shared/catalog.ts";

const ROOT = new URL("../../", import.meta.url).pathname;

export async function harnessCommerce() {
  const sandbox = JSON.parse(readFileSync(join(ROOT, "docs/evidence/prodigi-sandbox.json"), "utf8")) as { products: Array<{ product: string; printArea: [number, number]; quotes: Record<string, { method: string; vendor: string } | string> }> };
  const SHIP: Record<string, number> = { Budget: 4.5, Standard: 6.95, Express: 14.95, Overnight: 29.95 };
  const products: SimulatedProduct[] = PRODUCTS.map((p) => {
    const real = sandbox.products.find((x) => x.product === p.id)!;
    const us = real.quotes.US as { method: string; vendor: string };
    const attrs = Object.fromEntries(Object.entries(p.source.attributes).map(([k, v]) => [k, [v]]));
    return { sku: p.source.sku, dimensions: { width: p.shortIn, height: p.longIn, units: "in" as const }, attributes: attrs, variants: [{ attributes: p.source.attributes, shipsTo: ["US", "CA", "GB", "AU", "IE", "DE", "FR", "NL"], area: real.printArea }], cost: Math.max(1, Number(us.vendor.slice(1)) - (SHIP[us.method] ?? 5)), fulfillmentCountry: "US" };
  });
  const sim = new ProdigiSimulator({ products });
  const prodigi = await serveSimulator(sim);
  const stripe = new StripeStandIn();
  const storage = new StorageStandIn();
  await stripe.start();
  await storage.start();
  Object.assign(process.env, standInEnvironment(stripe, storage, "https://pattern-lab.fly.dev/"), { PRODIGI_API_KEY: sim.apiKey, PRODIGI_ENV: "sandbox", PRODIGI_BASE_URL: prodigi.url });
  return {
    sim,
    stripe,
    storage,
    async close() {
      await prodigi.close();
      await stopAll(stripe as never, storage as never);
    },
  };
}
export type HarnessCommerce = Awaited<ReturnType<typeof harnessCommerce>>;
