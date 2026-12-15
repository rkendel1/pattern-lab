/**
 * Ordering a pattern as a poster, framed print, canvas or phone case.
 *
 * Pattern Lab implements no checkout, payment, vendor integration or order lifecycle: all of that is the shared
 * physical-commerce service (`defineOrderService`, @feltdb/commerce/feltkit), the same one Color Anything and
 * RoutePrint run on, with Prodigi reached only through @appport/prodigi (feltkit/commerce/config.ts). What is Pattern
 * Lab's own: its products and prices (shared/catalog.ts), how a recipe becomes a print file (feltkit/render/pattern.ts),
 * and its wording.
 *
 * The upload is the order artwork (shared/orderArtwork.ts): the recipe, orientation and scale. The print is rendered
 * on the server at the vendor's print-area pixels, laid out for the product's own shape: more pattern on a longer
 * page, never stretched.
 */
import { fail, s, type FunctionDefinition } from "@feltdb/feltkit";
import { defineOrderService, type OrderFunctions, type SellableVariant, type SourceKindSpec } from "@feltdb/commerce/feltkit";
import { formatMoney, money } from "@feltdb/commerce";
import { app } from "./app.js";
import { readConfig } from "./commerce/config.js";
import { renderRecipe } from "./render/pattern.js";
import { KIND_TITLES, PRODUCTS, SELL_TO, STORE_CURRENCY, pageFor, productById, productTitle, type Product } from "../shared/catalog.js";
import { invalidOrderArtwork, type OrderArtwork } from "../shared/orderArtwork.js";

function sellable(p: Product): SellableVariant {
  return { id: p.id, retail: p.retailUsd, shortIn: p.shortIn, longIn: p.longIn, layout: "face", turnable: p.turnable, productionDays: p.productionDays, title: productTitle(p) };
}

function parse(bytes: Uint8Array): OrderArtwork {
  let a: OrderArtwork;
  try {
    a = JSON.parse(new TextDecoder().decode(bytes)) as OrderArtwork;
  } catch {
    throw new Error("the artwork file is damaged");
  }
  const bad = invalidOrderArtwork(a);
  if (bad) throw new Error(`the artwork is not valid (${bad})`);
  return a;
}

const pattern: SourceKindSpec = {
  contentTypes: ["application/json"],
  maxBytes: 1024 * 1024,
  // Drawn from vectors at the print's own pixels: always sharp at any size.
  quality: "artwork",
  label: "Your pattern",
  async open(bytes, _ctx, order) {
    const a = parse(bytes);
    const page = pageFor(productById(order.variant.id)!, a.orientation);
    return {
      size: { width: Math.round(page.widthIn * 300), height: Math.round(page.heightIn * 300) },
      render: async (assessment) => {
        const out = assessment.output;
        const r = await renderRecipe(a.recipe, out.width, out.height, { scale: a.scale, ppi: 300 });
        return { bytes: new Uint8Array(r.bytes), type: "image/png", ext: "png", width: r.widthPx, height: r.heightPx };
      },
    };
  },
};

const service = defineOrderService(app, {
  s,
  fail,
  module: "orders",
  applicationId: "pattern-lab",
  operatorAccess: "orders.operate",
  currency: STORE_CURRENCY,
  countries: SELL_TO,
  variant: (id) => {
    const p = productById(id);
    return p ? sellable(p) : undefined;
  },
  sources: (variant) => [productById(variant.id)!.source],
  kinds: { pattern },
  config: readConfig,
  returnPath: (id, outcome) => `/order/${id}/${outcome}`,
  checkoutItem: (variant) => {
    const p = productById(variant.id)!;
    return { name: `${KIND_TITLES[p.kind]}, ${p.label}`, description: `${p.detail ? `${p.detail}. ` : ""}Your pattern, printed and shipped to you.` };
  },
  paymentDescription: (id) => `Pattern Lab order ${id}`,
  logPrefix: "[orders]",
  messages: {
    notConfigured: "Ordering isn't available right now.",
    unavailable: "Ordering isn't available right now. Please try again later. You haven't been charged.",
    wrongContentType: "A pattern is uploaded as its recipe file.",
  },
});

type Typed = { [K in keyof OrderFunctions]: FunctionDefinition<OrderFunctions[K]["kind"], OrderFunctions[K]["args"], OrderFunctions[K]["result"]> };
export const commerceOrders = service.collections.orders;
export const commerceEvents = service.collections.events;
export const { move, create, record, open, events, offer, start, checkout, refresh, cancel, reconcile } = service.functions as Typed;

/** What can be ordered, and whether ordering is open. Static: no vendor call. */
export const catalog = app.query({
  access: "public",
  args: {},
  handler: async () => {
    const { open: isOpen, test } = service.isOpen();
    return {
      open: isOpen,
      test,
      products: PRODUCTS.map((p) => ({ id: p.id, kind: p.kind as string, kindTitle: KIND_TITLES[p.kind], label: p.label, detail: p.detail ?? null, title: productTitle(p), from: formatMoney(money(p.retailUsd, STORE_CURRENCY)), shortIn: p.shortIn, longIn: p.longIn, turnable: p.turnable })),
      countries: SELL_TO.map((c) => ({ code: c.code, name: c.name })),
    };
  },
});
