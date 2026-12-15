/**
 * Ordering configuration, from the server's environment only (nothing here reaches the app). The shared variables
 * (PRINT_ORDER_SECRET, STRIPE_*, PRINT_STORAGE_*, PRINT_RETURN_URL, pricing policy) are read by @feltdb/commerce's
 * readCommerceConfig; Pattern Lab adds its fulfilment provider:
 *
 *   PRODIGI_API_KEY    Prodigi key (sandbox or live, matching PRODIGI_ENV)
 *   PRODIGI_ENV        "sandbox" (default) or "live"; live is refused with a test Stripe key and the reverse
 *   PRODIGI_BASE_URL   override (tests)
 *
 * Prodigi is reached only through @appport/prodigi, hosted privately in this server (localInvoker: a service
 * principal, the key from server secrets, nothing published), behind the provider-independent contract of
 * @feltdb/commerce. Pattern Lab contains no Prodigi code.
 */
import { appportFulfillment, type CapabilityInvoker, type Fetch } from "@feltdb/commerce";
import { readCommerceConfig, type ConfigResult } from "@feltdb/commerce/feltkit";
import { PRODIGI_EVIDENCE, localInvoker, type HttpFetch } from "@appport/prodigi";

/** The order service's Fetch as the provider package's HTTP client. */
function httpFetch(fetch: Fetch): HttpFetch {
  return async (r) => {
    const res = await fetch(r.url, { method: r.method ?? "GET", headers: { ...(r.headers ?? {}) }, ...(r.body !== undefined ? { body: r.body as string } : {}), ...(r.signal ? { signal: r.signal } : {}) });
    const text = await res.text();
    return { status: res.status, ok: res.status >= 200 && res.status < 300, headers: { get: () => null }, text: async () => text, json: async () => JSON.parse(text) };
  };
}

export function readConfig(env: Record<string, string | undefined>, fetch: Fetch): ConfigResult {
  return readCommerceConfig(env, fetch, {
    defaultReturnUrl: "https://pattern-lab.fly.dev/",
    providerKeys: ["PRODIGI_API_KEY"],
    providers: (e, f) => {
      const environment = e.PRODIGI_ENV === "live" ? "live" : "sandbox";
      let invoker: Promise<CapabilityInvoker> | null = null;
      const invoke: CapabilityInvoker = async (capability, input, options) => {
        invoker ??= localInvoker({ apiKey: e.PRODIGI_API_KEY!, fetch: httpFetch(f), applicationId: "pattern-lab", config: { environment, ...(e.PRODIGI_BASE_URL ? { apiBase: e.PRODIGI_BASE_URL } : {}) } }) as Promise<CapabilityInvoker>;
        return (await invoker)(capability, input, options);
      };
      return { live: environment === "live", providers: { prodigi: appportFulfillment({ name: "prodigi", invoke, capabilities: PRODIGI_EVIDENCE, metadata: { source: "pattern-lab" } }) } };
    },
  });
}
