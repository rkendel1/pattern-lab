# Pattern Lab

Make patterns with your fingers: generate one, push, swirl, pinch and twist it, keep the good ones, make one with
friends, and order it as a poster, framed print, canvas or phone case. A native FeltKit app (iOS first).

- Tabs: **Play**, **Explore**, **My Creations**, **Shared**, **Shop**.
- Every creation is a recipe (generator and version, seed, parameters, palette, and the list of changes), never a painted
  bitmap. It can be undone, rebuilt exactly, remixed, and printed at any size.

**Status: not tested on an iPhone yet, and not deployed.** See [docs/report.md](docs/report.md) for exactly what is
implemented, locally tested and sandbox verified, and [docs/device-testing.md](docs/device-testing.md) for the device plan.

## Run it

```bash
npm install
```

```bash
npx feltkit dev
```

```bash
npx feltkit build ios --compile
```

The last one needs a Mac with Xcode. Without `--compile` it generates and compiles the bundle only.

## Check it

```bash
npx feltkit test
```

```bash
npm run screenshots
```

```bash
npm run multiplayer
```

```bash
NODE_USE_ENV_PROXY=1 PRODIGI_API_KEY=… node --import tsx scripts/prodigi-sandbox.mts
```

In order:
1. Engine, play core, server and orders: 33 tests.
2. Real screens in browsers with touch: 24 checks, plus `docs/screenshots`.
3. Four independent clients with injected network faults: 14 checks.
4. The Prodigi sandbox (read-only by default). `--render` makes print files, and `--order --asset-base URL` places sandbox orders, then cancels them.

Contact sheets of each family: `node --import tsx scripts/contact.mts [--ops]` writes to `docs/samples`.

## Layout

| Path | What |
|---|---|
| `shared/engine` | Generators, recipes, warps, mirror, recolour, re-roll, hit testing (deterministic, no I/O) |
| `shared/play` | Gesture recogniser, incremental canvas model, painter cache, on-device PNG, session sync |
| `feltkit/` | Server: creations, sessions, challenges, explore, exports, orders (through the shared order service) |
| `native/` | The app's screens |
| `docs/` | [Architecture](docs/architecture.md), [report](docs/report.md), [device testing](docs/device-testing.md), evidence, screenshots, samples |

Ordering uses the shared physical-commerce service (`@feltdb/commerce`) and reaches Prodigi only through
`@appport/prodigi`. Pattern Lab supplies its products, prices and print renderer, nothing more.
