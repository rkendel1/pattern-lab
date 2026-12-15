# Pattern Lab: implementation report

## Status levels used here

| Level | Meaning |
|---|---|
| **Implemented** | The code exists |
| **Locally tested** | Run against a real local server: Node tests, the browser journeys (real screens, real touch events), or the multi-client script. Payment and printing use stand-ins |
| **Sandbox verified** | Done against Prodigi's real sandbox API |
| **Physically verified** | Something real was made and delivered |
| **Production operational** | Deployed and live |

Nothing is physically verified or production operational. Nothing has run on an iPhone.

## 1. What was implemented

| Feature | Level |
|---|---|
| Five deterministic generator families (geometry, flow, nature, retro, linework), 3–4 modes each; recipe with generator version, seed, params, palette, ops; old generator versions kept drawable | Locally tested (`tests/engine.test.ts`, `docs/samples/`) |
| Direct manipulation: push (drag), swirl, ripple, draw a path (one finger); pinch/explode and twist (two fingers); tap to recolour; double tap to re-roll an area; nine named actions | Locally tested in Node and in the browser with real touch events. **Not on a device** |
| Undo/redo, history of steps (tap to go back), saved versions as a tree, branch, compare | Locally tested (browser journeys, server tests) |
| Surprise me, Another, Previous pattern (never lost), variations, discoveries kept on the phone without an account | Locally tested |
| Save to an account; duplicate; delete | Locally tested |
| Share: private / link / public in Explore; remix permission; remix with lineage | Locally tested |
| "Send a picture": a PNG made on the phone, no account needed | Locally tested in the browser. Hermes on-device speed unknown |
| Explore: pattern of the day, featured, styles, palettes, community (no metrics) | Locally tested |
| Sessions: invite by guest link, turns, live changes, undo, remove (revokes the link), end, save a copy with contributors | Locally tested with independent clients (see 8) |
| Challenges: same start, hidden entries, voting (one each, not your own), results | Locally tested (browser, member + guest; server test) |
| Exports: high-res, social, wallpaper, seamless tile only when the drawing really repeats | Locally tested; the tile is checked for seams in its pixels |
| Digital products in the data model (`price` on exports; all free, priced ones refused); no subscriptions | Implemented and tested |
| Shop: poster (11×14, 18×24), framed (11×14, 30×40 cm), canvas (12×16, 16×20), phone cases (iPhone 17 Pro, 17, 16 Pro, 15). Live quote, portrait/landscape, pattern size, never stretched | Products and print areas sandbox verified; app ordering locally tested with stand-ins |
| Orders list with status, tracking, cancel | Locally tested (stand-ins) |

## 2. Existing capabilities reused

- **FeltKit 0.6.6:** server, access rules, quotas, files, guest links and revocation, live queries, dev users, native build.
- **The shared order service:** `defineOrderService` from `@feltdb/commerce`, the same one Color Anything and RoutePrint use. It provides quote, checkout, Stripe, lifecycle, reconcile, cancel and tracking. Pattern Lab has no payment, provider or lifecycle code.
- **`@appport/prodigi`:** the only route to Prodigi, through the shared service's config.
- **`@feltdb/raster`:** server print files, exports, and the on-device picture.
- **Color Anything's "play with a friend" model**, generalised (`architecture.md`).
- **RoutePrint's** native navigation, UI kit, local orders and Orders screens, and its browser screen harness (copied and adapted).

## 3. New shared capabilities, and why

- **`@feltdb/raster` 0.2.0, `./raster` subpath** (feltkit repo): the rasteriser with no Node imports, so a phone can make a picture without a server or an account. Tests: 6/6.
- **No other shared capability was added.** The engine, gestures and sync are Pattern Lab's own: no other app needs them yet. If one does, `shared/engine` and `shared/play` are pure TypeScript with no app imports and can be lifted out as they are.

## 4. Repositories and packages changed

| Repository (branch `claude/trusting-hopper-u181m2`) | Change |
|---|---|
| `rkendel1/pattern-lab` | The whole app (server, native screens, engine, play core, tests, harness, docs, evidence) |
| feltkit repo (`@feltdb/raster`) | 0.2.0: `./raster` subpath export |
| feltkit, appport-services, color-by-number, route-print | Earlier missions (shared commerce, Prodigi provider). Pattern Lab vendors the commerce, Prodigi and raster packages as tarballs |

Nothing was published to npm. Nothing was deployed.

## 5. Tests and their actual results (last runs)

| Suite | Result |
|---|---|
| `npx feltkit test` (engine, orders, play, server) | **33/33** |
| Browser journeys, `npm run screenshots` | **24/24 checks**, 37 screenshots, no page errors |
| Multi-client, `npm run multiplayer` | **14/14** (`docs/evidence/multiplayer-e2e.json`) |
| Prodigi sandbox, `scripts/prodigi-sandbox.mts` | **100 calls, 0 failed** (`docs/evidence/prodigi-sandbox.json`) |
| `npx tsc --noEmit`; `scripts/typecheck-native.mjs`; `npx feltkit build ios` | Clean; clean; Hermes bundle 2.1 MB |

Two fixes came out of reviewing the screenshots, not from failing tests:
- "Make it symmetrical" could wipe most of a creation by repeating an empty slice. It now repeats the busiest slice.
- Retro "groovy" patterns from different seeds looked the same. Retro version 2 fixes this; version 1 is kept exactly.

## 6. Tests using mocks or stand-ins

- **Payment:** the Stripe stand-in (`@feltdb/commerce/testing`) in the order tests and the browser journeys. No real Stripe call was made; no key exists.
- **Printing in the app journeys:** the Prodigi simulator, seeded with the print areas and costs the real sandbox returned. The sandbox script talks to the real Prodigi sandbox.
- **Storage:** a local stand-in for the presigned-URL bucket. The browser harness adds the CORS headers a real bucket would be configured to send.
- **Phones:** browsers with emulated touch (see 7).

## 7. Features tested on actual devices

**None.** No iPhone or Simulator was available. The real screens ran in Chromium through react-native-web, with real multi-touch events. That is evidence that the screens, gestures and flows work; it is not evidence of how they feel or perform on a phone. `device-testing.md` is the plan, starting with the hand-off test and frame-rate measurement.

## 8. Multiplayer scenarios tested with independent clients

All against a real `feltkit dev` server, each participant its own client and session.

- **Browser journeys:** separate browser contexts, real screens. Two members (Ada, Sam) and two guests (Lee, Mo).
  - A guest joins by link without an account.
  - Turns pass, and changes appear on both screens.
  - Both phones end with the same ordered rows.
  - The host removes the guest, who loses access at once; the revoked link is refused.
  - A challenge runs with a guest: entries, voting, results.
  - Remix with lineage across two members.
- **Multi-client script:** four FeltKit clients over HTTP, each running the app's `SessionSync`, with faults injected at the fetch layer.
  - Invitation acceptance by two guests.
  - Simultaneous changes from two devices (`CONFLICT` and catch-up).
  - Out-of-turn refusal.
  - A response lost after the server applied the change: resent with the same id, applied once.
  - Duplicate and out-of-order rows.
  - Offline, then reconnect.
  - Shared undo.
  - Session restore on a reopened app: the same guest, the same turn.
  - Unauthorized access:
    - a member who wasn't invited;
    - a guest reaching another session;
    - a guest reaching account data;
    - a guest trying host-only actions;
    - a signed-out client.
  - Removal: changes are refused, reading and rejoining fail, and the link can't be resumed or redeemed.
  - Ending the session.
- **Not tested:** phones on a real mobile network; more than four participants; the live-query push under packet loss. Clients caught up by fetching, as the phone does after reconnecting.

## 9. Provider products and operations verified

Prodigi **sandbox**:

- **Catalogue:** product details and print areas for all 10 products, checked against the app's catalogue (aspect within 0.8%).
- **Quotes:** for each product to 7 countries (US, CA, GB, AU, DE, FR, NL).
- **Orders:** for one product of each kind (poster 11×14, framed 11×14, canvas 12×16, iPhone 17 Pro case):
  - **submitted**, with print files rendered from a Pattern Lab creation;
  - **resubmitted** with the same id, returning the same order (idempotent);
  - **found** by id;
  - **cancelled**; a second cancel is reported as not cancellable.

Not done:
- payment with a real Stripe account;
- production at a lab;
- shipping and delivery;
- live (non-sandbox) Prodigi.

## 10. Did an actual Pattern Lab artwork complete a physical fulfilment journey?

**No.** A creation made through the app's screens was saved by the journey as `docs/evidence/print-files/order-artwork.json`. Its print files were rendered at Prodigi's print areas and submitted to the Prodigi **sandbox**, then cancelled. Nothing was paid for, made or shipped.

A physical test needs:
- a live Prodigi key;
- a Stripe key, or a direct order without payment if you prefer;
- your authorization to buy.

Estimated cost of one of each kind to a US address, from Prodigi's sandbox quotes (product and shipping, each shipped separately, before tax):

| Product | Cost |
|---|---|
| Poster 11×14 | about $12.60 |
| Framed 11×14 | about $65.30 |
| Canvas 12×16 | about $54.30 |
| iPhone case | about $21.13 |
| **All four** | **about $153** |

## 11. What remains incomplete

- **Device testing:** all of it, including 60 fps verification and the hand-off test (`device-testing.md`).
- **Payments:** blocked on a Stripe key. **Apple Pay:** Apple's guideline 3.1.3(e) requires physical goods to be paid outside in-app purchase.
  - Apple Pay through Stripe Checkout in Safari is unverified.
  - A native Apple Pay sheet needs a merchant ID, a certificate and a server-side PaymentIntent.
- **Production:** no deployment, no live keys, no storage bucket, no monitoring. Nothing is published.
- **Physical fulfilment:** awaits authorization (see 10).
- **Remix protection:** a non-remixable share still sends its recipe to the viewer's device (`architecture.md`).
- **Notifications:** none. A guest learns it's their turn only while the app is open.

## 12. Architectural compromises and operational dependencies

- **Vendored tarballs** for `@feltdb/commerce`, `@appport/prodigi` and `@feltdb/raster`, until they are published.
- **On-device raster import by relative path:** `native.json` takes npm versions only.
- **A guest link replaces a member's session on that device** (FeltKit).
- **FeltKit's native host is a preview.** This container runs Node 22, where FeltKit expects 26.
- **Operational dependencies:**
  - Stripe (secret and webhook secret);
  - Prodigi (live key);
  - an S3-compatible bucket for order artwork;
  - FeltKit hosting with a public URL for links (`pattern-lab.fly.dev` is configured but not deployed);
  - the files service for exports.
