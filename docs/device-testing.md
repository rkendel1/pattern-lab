# Device testing: what has been done and what has not

**Nothing in Pattern Lab has run on an iPhone or the iOS Simulator yet.** This environment is a Linux container with no
Apple hardware. Everything below that says "browser" ran the app's real native screens through react-native-web in
Chromium, with real touch events (Chrome DevTools Protocol `Input.dispatchTouchEvent`, up to two fingers). That
exercises the real screens, gesture code, server and sync. It is not a phone: there is no Hermes, no native SVG
renderer, no real touch digitiser, and no iOS share sheet or file system.

## Done (evidence in the repo)

| What | How | Result |
|---|---|---|
| iOS project generates, typechecks, compiles to Hermes bytecode | `npx feltkit build ios` | ✓ 2.1 MB bundle. Not installable (no `--compile`), never launched |
| Native screens typecheck against the real native modules | `node scripts/typecheck-native.mjs` | ✓ |
| User journeys on the real screens | `npm run screenshots` (`scripts/screens/journeys.mts`) | 24/24 checks, 37 screenshots in `docs/screenshots/` |
| Gesture recognition, incremental canvas, painter, on-device PNG | `tests/play.test.ts` (Node) | 8/8 |
| Per-frame cost | Node on this container, 390 × 624 canvas | 1.3–12.6 ms per frame by family (`architecture.md`) |

## To do on a real iPhone (in this order)

1. **Install and launch.**
   - Run `npx feltkit build ios --compile` on a Mac with Xcode, then install on a device (an iPhone 12 or later, and one older phone if you can).
   - Point it at a dev server reachable from the phone.
2. **The hand-off test, unprompted.** Give the phone to someone who hasn't seen the app. Without help, can they:
   1. get a pattern?
   2. drag a swirl into it?
   3. make it look different?
   4. save it?
   5. show someone?

   Record the session. Note every hesitation.
3. **Frame rate.** For each family, open a busy pattern and push, swirl, pinch and twist for 10 s each, recording frame times with the React Native perf monitor (and Instruments, Core Animation FPS). Target: 60 fps (16.7 ms per frame) for push and swirl on geometry, flow, retro and linework.
   - Nature is the risk: 9–13 ms per frame on this container before SVG drawing, which is the expensive part on a phone. If it misses the target, the next steps are:
     - a coarser live preview while the finger moves (`maxSeg`), with full detail on release;
     - or drawing with Skia (`@shopify/react-native-skia`), if FeltKit's native host allows the module.
4. **Two fingers on glass.** Check that pinch and twist are told apart reliably (twist needs > 0.12 rad of turn and a turn larger than the scale change). Check a double tap against the 280 ms window with real thumbs. Check that the canvas never scrolls the page or zooms.
5. **Send a picture.** Check that the 1080 × 1350 picture is made on the phone (it took 53 ms in Node; expect more on Hermes) and opens the iOS share sheet with a PNG.
6. **Multiplayer on two phones over a real network.** Test:
   - invite by Messages;
   - a guest joins without an account;
   - pass the turn back and forth;
   - airplane mode on one phone mid-change, then back;
   - remove the guest;
   - a challenge with voting.
7. **Deep links.**
   - `patternlab://open/CODE` and a guest link must open the right screen from a cold start and from the background.
   - A member opening a guest link becomes that guest (FeltKit gap 2 in `architecture.md`). Confirm the wording makes that clear.
8. **Ordering in test mode.** Order a poster, then:
   - check that Stripe Checkout opens in Safari;
   - check that Apple Pay appears there on a device with a card;
   - check that the app shows the order and its status after returning.
