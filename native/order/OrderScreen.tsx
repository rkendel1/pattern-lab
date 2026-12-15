/**
 * Shop: the pattern on a poster, framed print, canvas or phone case; ordering one; and the person's orders.
 *
 * Every price, payment and order state comes from the shared order service (feltkit/orders.ts →
 * @feltdb/commerce/feltkit), the same one Color Anything and RoutePrint use. This file is presentation only, plus the
 * product-specific preview: the pattern laid out on the product's own shape (portrait or landscape for wall art; a
 * phone case is always portrait), at a chosen scale, never stretched. Payment is Stripe Checkout in the browser
 * (Apple Pay where Stripe offers it); Apple's in-app purchase is not used, as App Store guideline 3.1.3(e) requires
 * for physical goods. Nothing is uploaded until the person taps to pay.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useAction, useQueryState, type ResultOf } from "@feltdb/feltkit/native";
import { api } from "../../feltkit/_generated/api";
import { pageFor, productById, type Product } from "../../shared/catalog";
import type { OrderArtwork } from "../../shared/orderArtwork";
import type { Recipe } from "../../shared/engine/types";
import { useNav } from "../nav";
import { PatternThumb } from "../PatternView";
import { useDraft } from "../state";
import { C } from "../theme";
import { Chip, Header, Note, PrimaryButton, Screen, Section, Slider } from "../ui";
import { newClientKey, rememberOrder, uploadArtwork, useLocalOrders, type LocalOrder } from "./orders";

type Offer = ResultOf<typeof api.orders.offer>;
type OrderView = ResultOf<typeof api.orders.refresh>;
type Orientation = "portrait" | "landscape";

/** The pattern on a product, drawn to the product's proportions. */
export function ProductPreview({ recipe, product, orientation, scale, height }: { recipe: Recipe; product: Product; orientation: Orientation; scale: number; height: number }) {
  const page = pageFor(product, orientation);
  const h = height, w = Math.round((height * page.widthIn) / page.heightIn);
  if (product.kind === "phone-case")
    return (
      <View style={[styles.case, { width: w + 8, height: h + 8, borderRadius: w * 0.18 }]}>
        <View style={{ borderRadius: w * 0.16, overflow: "hidden" }}>
          <PatternThumb recipe={recipe} width={w} height={h} radius={w * 0.16} scale={scale} />
        </View>
        <View style={[styles.camera, { width: w * 0.42, height: w * 0.42, borderRadius: w * 0.1, top: 4 + w * 0.06, left: 4 + w * 0.06 }]} />
      </View>
    );
  const pad = product.kind === "framed" ? Math.max(8, w * 0.07) : product.kind === "poster" ? 0 : 0;
  return (
    <View style={[styles.wall, product.kind === "framed" && { backgroundColor: "#151515", padding: pad }, product.kind === "canvas" && styles.canvasEdge]}>
      {product.kind === "framed" ? (
        <View style={{ backgroundColor: "#fbfaf7", padding: pad * 0.6 }}>
          <PatternThumb recipe={recipe} width={w - pad * 2 - pad * 1.2} height={h - pad * 2 - pad * 1.2} radius={0} scale={scale} />
        </View>
      ) : (
        <PatternThumb recipe={recipe} width={w} height={h} radius={product.kind === "canvas" ? 2 : 0} scale={scale} />
      )}
    </View>
  );
}

export function ShopTab() {
  const d = useDraft();
  const nav = useNav();
  const catalog = useQueryState(api.orders.catalog, {});
  const orders = useLocalOrders();
  const kinds = useMemo(() => [...new Map((catalog.data?.products ?? []).map((p) => [p.kind, p.kindTitle])).entries()], [catalog.data]);
  return (
    <View style={styles.fill}>
      <Header title="Shop" right={orders.length ? <Pressable onPress={() => nav.push({ name: "orders" })} style={styles.link} accessibilityRole="button"><Text style={styles.linkText}>Orders ({orders.length})</Text></Pressable> : undefined} />
      <Screen>
        <Text style={styles.lead}>Your pattern, made real. “{d.title}” is drawn again for each product at full print resolution: as sharp on an 18 × 24 poster as on screen.</Text>
        {catalog.data?.test ? <Note tone="warn">Test mode: no real charge is made and nothing is printed.</Note> : null}
        {catalog.data && !catalog.data.open ? <Note tone="warn">Ordering isn't open yet. You can still see how your pattern looks on each product.</Note> : null}
        {!catalog.data ? <ActivityIndicator style={{ marginTop: 20 }} /> : null}
        {kinds.map(([kind, title]) => {
          const products = catalog.data!.products.filter((p) => p.kind === kind);
          const first = productById(products[0]!.id)!;
          return (
            <Section key={kind} title={title}>
              <View style={styles.kind}>
                <ProductPreview recipe={d.recipe} product={first} orientation="portrait" scale={1} height={130} />
                <View style={{ flex: 1, gap: 8 }}>
                  {products.map((p) => (
                    <Pressable key={p.id} onPress={() => nav.push({ name: "order", productId: p.id })} style={({ pressed }) => [styles.product, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`${p.title}, from ${p.from}`}>
                      <Text style={styles.productTitle}>
                        {p.label}
                        {p.detail ? <Text style={styles.muted}> · {p.detail}</Text> : null}
                      </Text>
                      <Text style={styles.muted}>from {p.from}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            </Section>
          );
        })}
      </Screen>
    </View>
  );
}

export function OrderScreen({ productId }: { productId: string }) {
  const d = useDraft();
  const { height } = useWindowDimensions();
  const catalog = useQueryState(api.orders.catalog, {});
  const offer = useAction(api.orders.offer);
  const start = useAction(api.orders.start);
  const checkout = useAction(api.orders.checkout);
  const product = productById(productId)!;
  const [orientation, setOrientation] = useState<Orientation>("portrait");
  const [scale, setScale] = useState(1);
  const [country, setCountry] = useState("US");
  const [quote, setQuote] = useState<Offer | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cat = catalog.data;
  const page = pageFor(product, orientation);

  useEffect(() => {
    if (!cat?.open) return;
    let live = true;
    setQuote(null);
    setQuoteError(null);
    // The print is drawn from the recipe at the vendor's own print-area pixels: always sharp, so any size is offered.
    void offer
      .run({ variantId: product.id, countryCode: country, source: "pattern", width: Math.round(page.widthIn * 300), height: Math.round(page.heightIn * 300) })
      .then((q) => live && setQuote(q))
      .catch((e: Error) => live && setQuoteError(e.message));
    return () => void (live = false);
  }, [product.id, country, orientation, cat?.open]);

  const pay = async () => {
    if (!quote?.available) return;
    setError(null);
    try {
      setBusy("Starting your order…");
      const started = await start.run({ clientKey: newClientKey(), variantId: product.id, countryCode: country, source: "pattern", contentType: "application/json", acknowledgeLowQuality: false });
      await rememberOrder({ orderId: started.orderId, token: started.token, label: `${d.title} · ${product.label}${product.detail ? `, ${product.detail}` : ""}`, createdAt: new Date().toISOString() });
      setBusy("Sending your pattern…");
      const artwork: OrderArtwork = { v: 1, recipe: d.recipe, orientation: product.turnable ? orientation : "portrait", scale, title: d.title.slice(0, 120) };
      await uploadArtwork(artwork, started.uploadUrl, started.uploadHeaders);
      setBusy("Drawing your print…");
      const { checkoutUrl } = await checkout.run({ orderId: started.orderId, token: started.token });
      setBusy(null);
      await Linking.openURL(checkoutUrl);
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <View style={styles.fill}>
      <Header title={product.kind === "phone-case" ? product.label : `${product.label}${product.detail ? `, ${product.detail}` : ""}`} subtitle={d.title} />
      <Screen footer={cat?.open ? <PrimaryButton label={busy ?? (quote?.total ? `Pay ${quote.total}` : "Pay")} disabled={!!busy || !quote?.available} onPress={() => void pay()} /> : undefined}>
        <View style={styles.preview}>
          <ProductPreview recipe={d.recipe} product={product} orientation={orientation} scale={scale} height={Math.min(340, height * 0.38)} />
        </View>
        {product.turnable ? (
          <View style={styles.chips}>
            <Chip label="Portrait" selected={orientation === "portrait"} onPress={() => setOrientation("portrait")} />
            <Chip label="Landscape" selected={orientation === "landscape"} onPress={() => setOrientation("landscape")} />
          </View>
        ) : null}
        <Slider label="Pattern size" left="Large motifs" right="More repeats" value={(scale - 0.5) / 3.5} onChange={(v) => setScale(Math.round((0.5 + v * 3.5) * 100) / 100)} />
        <Note>
          {page.widthIn} × {page.heightIn} in, printed at 300 pixels per inch from the pattern itself (not an enlarged picture).
          {product.kind === "phone-case" ? " The camera opening is cut where shown." : ""}
        </Note>
        {cat && !cat.open ? <Note tone="warn">Ordering isn't open yet: payments aren't set up on this server. Nothing can be bought.</Note> : null}
        {cat?.test ? <Note tone="warn">Test mode: no real charge is made and nothing is printed.</Note> : null}
        <Section title="Ship to">
          <View style={styles.chips}>
            {(cat?.countries ?? []).map((k) => (
              <Chip key={k.code} label={k.name} selected={country === k.code} onPress={() => setCountry(k.code)} />
            ))}
          </View>
        </Section>
        {quote ? (
          <View style={styles.price}>
            <Line label={product.kind === "phone-case" ? "Case" : "Print"} value={quote.item} />
            <Line label="Shipping" value={quote.shipping} />
            <Line label="Total" value={quote.total} bold />
            {quote.productionDays ? <Text style={styles.muted}>Made in {quote.productionDays[0]}–{quote.productionDays[1]} working days, then shipped.</Text> : null}
            {!quote.taxIncluded ? <Text style={styles.muted}>Any sales tax or import duty due is not included.</Text> : null}
            {!quote.available ? <Note tone="warn">{quote.message}</Note> : null}
          </View>
        ) : quoteError ? (
          <Note tone="bad">{quoteError}</Note>
        ) : cat?.open ? (
          <ActivityIndicator style={{ marginTop: 12 }} />
        ) : null}
        {error ? <Note tone="bad">{error}</Note> : null}
        <Note>You pay securely with Stripe (card, or Apple Pay where available). Your pattern is sent to the printer only after you pay.</Note>
      </Screen>
    </View>
  );
}

function Line({ label, value, bold }: { label: string; value: string | null; bold?: boolean }) {
  return (
    <View style={styles.line}>
      <Text style={[styles.lineText, bold && { fontWeight: "700" }]}>{label}</Text>
      <Text style={[styles.lineText, bold && { fontWeight: "700" }]}>{value ?? "—"}</Text>
    </View>
  );
}

export function OrdersScreen() {
  const orders = useLocalOrders();
  return (
    <View style={styles.fill}>
      <Header title="Orders" />
      <Screen>
        {orders.length === 0 ? <Note>No orders yet.</Note> : orders.map((o) => <OrderCard key={o.orderId} order={o} />)}
      </Screen>
    </View>
  );
}

function OrderCard({ order }: { order: LocalOrder }) {
  const refresh = useAction(api.orders.refresh);
  const cancel = useAction(api.orders.cancel);
  const [view, setView] = useState<OrderView | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const load = useCallback(() => {
    void refresh
      .run({ orderId: order.orderId, token: order.token })
      .then(setView)
      .catch((e: Error) => setMessage(e.message));
  }, [order.orderId]);
  useEffect(load, [load]);
  return (
    <View style={styles.order}>
      <Text style={styles.productTitle}>{order.label}</Text>
      {view ? (
        <>
          <Text style={[styles.status, { color: C.accent }]}>{view.title}</Text>
          <Text style={styles.muted}>{view.detail}</Text>
          {view.next ? <Text style={styles.muted}>{view.next}</Text> : null}
          {view.total ? <Text style={styles.muted}>{view.total}{view.test ? " · test" : ""}</Text> : null}
          {view.shipments.map((s, i) => (
            <View key={i} style={{ marginTop: 6 }}>
              <Text style={styles.muted}>
                {s.carrier ?? "Carrier"} {s.trackingNumber ?? ""}
              </Text>
              {s.trackingUrl ? <PrimaryButton secondary label="Track it" onPress={() => void Linking.openURL(s.trackingUrl!)} /> : null}
            </View>
          ))}
          <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
            {view.checkoutUrl ? <PrimaryButton label="Finish payment" onPress={() => void Linking.openURL(view.checkoutUrl!)} /> : null}
            {view.canCancel ? <PrimaryButton secondary label="Cancel order" onPress={() => void cancel.run({ orderId: order.orderId, token: order.token }).then((r) => (setView(r.order), setMessage(r.message))).catch((e: Error) => setMessage(e.message))} /> : null}
            <PrimaryButton secondary label="Refresh" onPress={load} />
          </View>
        </>
      ) : (
        <ActivityIndicator style={{ marginTop: 8 }} />
      )}
      {message ? <Note>{message}</Note> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  lead: { fontSize: 15, color: C.ink, lineHeight: 21, marginBottom: 12 },
  link: { paddingHorizontal: 8, height: 44, justifyContent: "center" },
  linkText: { color: C.accent, fontWeight: "700" },
  kind: { flexDirection: "row", gap: 14, alignItems: "center" },
  product: { backgroundColor: C.card, borderRadius: 12, padding: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  productTitle: { fontSize: 15, fontWeight: "700", color: C.ink },
  muted: { fontSize: 13, color: C.muted, fontWeight: "400", marginTop: 2 },
  preview: { alignItems: "center", paddingVertical: 18, backgroundColor: "#e9e5dd", borderRadius: 16, marginBottom: 12 },
  wall: { shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4, backgroundColor: "#fff" },
  canvasEdge: { borderRightWidth: 3, borderBottomWidth: 3, borderColor: "rgba(0,0,0,0.25)" },
  case: { backgroundColor: "#222", padding: 4, shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4 },
  camera: { position: "absolute", backgroundColor: "rgba(20,20,20,0.92)", borderWidth: 2, borderColor: "#444" },
  chips: { flexDirection: "row", flexWrap: "wrap", marginBottom: 4 },
  price: { backgroundColor: C.card, borderRadius: 12, padding: 12, marginTop: 8 },
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  lineText: { fontSize: 15, color: C.ink },
  order: { backgroundColor: C.card, borderRadius: 12, padding: 12, marginBottom: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  status: { fontSize: 14, marginTop: 4, fontWeight: "700" },
});
