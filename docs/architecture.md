# Pattern Lab: architecture

Pattern Lab is a native FeltKit app (iOS first) for making patterns by hand: generate one, push it around with your
fingers, keep the good ones, make one with friends, and order it printed. This document is the Stage 0 assessment
(what existed and what was reused), the design that came out of it, and the gaps and compromises that remain.

## Stage 0: what existed

| Existing capability | Where | Used by Pattern Lab for |
|---|---|---|
| FeltKit 0.6.6: collections, queries/mutations/actions with access rules, quotas, files service, guest links (`ctx.grants.guestLink`), revocation, native host (`feltkit build ios`), dev users, live queries | `@feltdb/feltkit` (npm) | The whole server, sign-in, guests, files, live updates, the native build |
| Shared physical commerce: `defineOrderService` (quote, start, upload, checkout, Stripe webhook, order lifecycle, reconcile, cancel, tracking), money, quality checks, testing stand-ins | `@feltdb/commerce` (feltkit repo, branch `claude/trusting-hopper-u181m2`), vendored as a tarball | Ordering, unchanged. Pattern Lab supplies only its products, prices, print renderer and wording (`feltkit/orders.ts`) |
| Prodigi provider (catalogue, quotes, orders, idempotency, simulator) | `@appport/prodigi` (appport-services repo), vendored | Reached only through the shared order service's config (`feltkit/commerce/config.ts`); no Prodigi calls in app code |
| Print rasteriser and PNG encoder | `@feltdb/raster` (feltkit repo) | Server print files and exports; on-device "Send a picture" (0.2.0 added a Node-free `./raster` subpath for this) |
| "Play with a friend" in Color Anything: a host starts, a link admits a guest, turns | color-by-number | The model for sessions, generalised to any number of people and to an ordered, append-only log of changes |
| RoutePrint native screens: navigation stack, UI kit, local order list, Orders/Track screens, browser screen harness | route-print | Copied and adapted (`native/nav.tsx`, `native/ui.tsx`, `native/order/orders.ts`, `scripts/screens/*`) |

Gaps found, and what was done:

- **No pattern engine anywhere.** Built here (`shared/engine`): five deterministic generator families, recipes as data, operations instead of pixels. App-specific, so it lives in the app.
- **No gesture engine.** Built here (`shared/play`): a recogniser, an incremental canvas model, a path-level painter cache, and the session sync client. They are pure TypeScript, tested in Node, and run unchanged on the phone.
- **The rasteriser imported Node modules** and couldn't run in React Native. Added `@feltdb/raster/raster` (0.2.0), a shared change in the feltkit repo.
- **Nothing else needed a new shared capability.** No new service, database or provider integration was added.

## Design

```
shared/engine     recipe → elements (vector paths), deterministic; generators, warps, mirror, recolour, re-roll, hit test
shared/play       canvas model (incremental), gestures, painter (run cache), on-device PNG, session sync, describe
shared/*.ts       catalog (products, prices, page layout), exports (sizes, digital product price model), session rows
feltkit/*.ts      server: creations (versions as a tree, share, remix), sessions, challenges, explore, exports, orders
feltkit/render    recipe → print-resolution PNG at the vendor's print area (via @feltdb/raster)
native/           the app: Play, Explore, My Creations, Shared, Shop, plus History, Share, Session, Challenge, Order
```

### The recipe is the creation

```ts
{ v: 1, base: { family, generator /* version */, seed, params, palette }, ops: Op[] }
```

- Every gesture and named action becomes an `Op`: drag, swirl, pinch, twist, ripple, path, jitter, reseed (a re-rolled area), recolour, mirror (x, y, quad, or a kaleidoscope with its wedge angle), param, or palette.
- Nothing is painted into a bitmap. The pattern is rebuilt from the recipe at whatever size is needed: 390 pt on the phone, 7200 px on an 18 × 24 in poster.
- Undo is dropping an op. Remix is copying a recipe and recording where it came from. Saving stores recipes as versions in a tree, with a parent for each.
- **Generator versions:** `base.generator` records which version drew it. A generator can keep drawing older versions exactly (`Generator.supports`), so improving a generator never changes a saved creation. Retro is at version 2 and still draws version 1; a golden test pins version 1.

### Direct manipulation at frame rate

- `CanvasModel` holds the committed build. A new op extends it instead of rebuilding. Warps return the same path arrays for everything they don't reach, and a growing drag applies one new segment per frame. Undo uses kept snapshots.
- `Painter` groups paths into SVG runs and reuses a run whose paths are the same arrays, so a local swirl redraws only what it touches.
- Measured per frame in Node on this container (390 × 624 canvas), swirl / push:

  | Family | Swirl | Push |
  |---|---|---|
  | geometry | 2.4 ms | 1.3 ms |
  | flow | 4.5 ms | 2.4 ms |
  | nature | 12.6 ms | 9.1 ms |
  | retro | 4.6 ms | 2.4 ms |
  | linework | 7.8 ms | 4.3 ms |

  Phone numbers are not known yet; see `device-testing.md`.

### Multiplayer

- **Sessions** (`feltkit/sessions.ts`): the host invites by guest link. Each link admits one person to one session, needs no account, and can be revoked.
  - The turn holder changes the pattern. The server orders every change as a row with a sequence number.
  - A client sends the sequence number it expects, so two changes can't silently overwrite each other; the second gets `CONFLICT` and replays on top.
  - Each change carries the client's id for it, so a resend after a lost response is recognised, not applied twice.
  - Undo is a row too, so everyone rebuilds identical art from the rows.
  - `SessionSync` (`shared/play/sync.ts`) is the client side: optimistic display, ordered sending, retry with the same id, and catch-up on `CONFLICT`.
- **Challenges** (`feltkit/challenges.ts`): everyone starts from the same pattern. Entries stay hidden until voting; each person gets one vote and can't vote for their own; then results.
- **Remix lineage:** `remixOf` on the new creation names the original, its version and its maker.

### Sharing and access

- A creation is private, reachable by link, or public in Explore. A share code (128 random bits) opens that one creation only: never the owner's others, or their account.
- Guests in a session or challenge reach that one resource only. Removing a guest revokes their link, and the removed device can't resume or redeem it.
- Explore shows public creations with no likes, counts or rankings.
- "Remix not allowed" blocks the in-app remix only. To draw the pattern, the viewer's device receives its recipe, so a determined viewer could copy it, as they could screenshot a picture. If that matters, the fix is to serve a rendered image to non-remix viewers.

### Exports and printing

- **Exports** (`feltkit/exports.ts`) are rendered on the server at their own size and stored in the files service, behind a link that expires in an hour.
  - A seamless tile is offered only when the drawing has an exact period and nothing done to it breaks that period (`tileable`). Any mirror breaks it.
  - The tile test checks seams in the pixels against a plain cut; `docs/evidence/tile-mosaic.png` shows the result.
- **Digital products:** each export has a `price` (`null` = free; `{kind: "one-time", usd}` = paid). All exports are free today, and the server refuses a priced one until a digital checkout exists. There is no subscription system.
- **Prints:** the phone uploads the *order artwork* (recipe, orientation, scale). The server draws the print at the vendor's exact print-area pixels for the product's own shape, never stretched.

## Platform gaps (found while building; worked around, not fixed in the platform)

1. **`native.json` accepts only exact npm versions**, so a vendored package (`file:`) can't be a native dependency. On-device rendering therefore imports `@feltdb/raster`'s rasteriser by relative path into `node_modules` (`shared/play/picture.ts`). Fix: publish `@feltdb/raster`, or let `native.json` take vendored tarballs.
2. **A guest link replaces a member's session on that device.** If a signed-in member opens a guest link on their own phone, they join as the guest and have to sign in again afterwards. Fix in FeltKit: hold a guest principal alongside the member session.
3. **The native host is a preview.** FeltKit verifies that the project generates, typechecks and compiles to Hermes, not that it runs. Nothing here has run on an iPhone (see `device-testing.md`).
4. **This container runs Node 22; FeltKit expects 26.** Everything ran, with FeltKit's warning.

## Compromises and operational dependencies

- `@feltdb/commerce`, `@appport/prodigi` and `@feltdb/raster` are **vendored tarballs** (`vendor/`), built from their repos' `claude/trusting-hopper-u181m2` branches. They are not published, and nothing was published.
- **Payments:** Stripe Checkout through the shared order service. No Stripe key exists in this environment, so payment was exercised only against the Stripe stand-in. Production needs a Stripe secret and webhook secret, a Prodigi live key, and a storage bucket. Those are operator configuration and are not in the app.
- **Apple Pay:** Apple's guideline 3.1.3(e) requires physical goods to be paid outside in-app purchase, so Stripe is the right path.
  - Apple Pay inside Stripe Checkout (opened in Safari) is expected to work where Stripe enables it, but it is unverified here.
  - A native Apple Pay sheet would need an Apple merchant ID, a payment-processing certificate, and a server-side PaymentIntent in the shared order service.
- **No deployment.** `pattern-lab.fly.dev` is the configured public URL for links, but nothing is deployed there.
