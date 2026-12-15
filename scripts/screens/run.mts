// The real native screens (native/App.tsx, rendered with react-native-web in Chromium at an iPhone's size) against
// Pattern Lab's real FeltKit server (a development instance of feltkit/), driven like a person would: real touch
// events (Chrome DevTools Protocol multi-touch), taps, typing. Several browser contexts are several phones.
//
// Run: npm run screenshots   Writes docs/screenshots/*.png and docs/screenshots/screens.json.
// Needs the generated native project (`npx feltkit build ios --prepare` and its npm install); installs
// react-native-web into .feltkit/screens on first run. Uses the container's preinstalled Playwright.
//
// What this is not: an iOS device. It proves the screens, gestures and journeys work as code against a real server;
// how they feel and perform on a phone is measured on a device (docs/device-testing.md).
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import { startDev } from "@feltdb/feltkit/server";
import { bundle } from "./bundle.mts";
import { harnessCommerce } from "./commerce.mts";

type Box = { x: number; y: number; width: number; height: number };
interface Locator { all(): Promise<Locator[]>; boundingBox(): Promise<Box | null>; first(): Locator; locator(s: string): Locator; click(): Promise<void>; fill(v: string): Promise<void>; count(): Promise<number>; waitFor(o: { state?: string; timeout?: number }): Promise<void>; innerText(): Promise<string> }
export interface Page {
  on(e: "pageerror", f: (e: Error) => void): void;
  on(e: "console", f: (m: { type(): string; text(): string }) => void): void;
  goto(u: string): Promise<unknown>;
  waitForFunction(f: () => boolean, a: undefined, o: { timeout: number }): Promise<unknown>;
  screenshot(o: { path: string }): Promise<unknown>;
  getByText(t: string | RegExp, o?: { exact?: boolean }): Locator;
  getByLabel(t: string | RegExp, o?: { exact?: boolean }): Locator;
  getByRole(r: string, o: { name: string | RegExp; exact?: boolean }): Locator;
  getByPlaceholder(t: string): Locator;
  evaluate<T, A = undefined>(f: (a: A) => T, a?: A): Promise<T>;
  mouse: { wheel(x: number, y: number): Promise<void>; click(x: number, y: number): Promise<void>; move(x: number, y: number, o?: { steps?: number }): Promise<void>; down(): Promise<void>; up(): Promise<void> };
  context(): Context;
}
interface CDP { send(m: string, p?: object): Promise<unknown> }
interface Route { request(): { method(): string }; fetch(): Promise<{ status(): number; headers(): Record<string, string>; body(): Promise<Buffer> }>; fulfill(o: { status: number; headers: Record<string, string>; body?: Buffer | string }): Promise<void> }
interface Context { route(url: RegExp, handler: (route: Route) => Promise<void>): Promise<void>; newPage(): Promise<Page>; newCDPSession(p: Page): Promise<CDP>; close(): Promise<void> }
const { chromium } = createRequire(import.meta.url)("playwright") as { chromium: { launch(): Promise<{ newContext(o: object): Promise<Context>; close(): Promise<void> }> } };

const ROOT = new URL("../../", import.meta.url).pathname;
const WORK = join(ROOT, ".feltkit/screens");
const OUT = join(ROOT, "docs/screenshots");
const DEV_PORT = Number(process.env.PORT ?? 4388);
const HARNESS_PORT = DEV_PORT + 2;
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

if (!existsSync(join(ROOT, ".feltkit/native/node_modules"))) throw new Error("No generated native project: run `npx feltkit build ios --prepare` and npm install in .feltkit/native first.");
if (!existsSync(join(WORK, "node_modules/react-native-web"))) {
  mkdirSync(WORK, { recursive: true });
  writeFileSync(join(WORK, "package.json"), '{"name":"pattern-lab-screens","private":true}\n');
  execSync("npm install --no-audit --no-fund --legacy-peer-deps react-native-web@0.21 react-dom@19.3.0", { cwd: WORK, stdio: "inherit" });
}
await bundle(join(WORK, "app.js"));

// Ordering in TEST MODE (the shared order service against the Prodigi simulator and Stripe/storage stand-ins).
const commerce = await harnessCommerce();
rmSync(join(ROOT, ".feltkit/development"), { recursive: true, force: true });
const dev = await startDev({ projectDir: ROOT, port: DEV_PORT, logger: { info() {}, warn() {}, error: (...a: unknown[]) => console.error(...a), debug() {} } as never });
const BASE = `http://localhost:${DEV_PORT}`;
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(`${BASE}/`)).status < 500) break;
  } catch {}
  await sleep(300);
}

const HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><title>Pattern Lab (native screens, browser harness)</title>
<style>html,body,#root{height:100%;margin:0}body{touch-action:none;background:#f5f2ec;font-family:-apple-system,system-ui,sans-serif;overscroll-behavior:none}#root{display:flex}</style></head>
<body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`;
const harness = createServer(async (req, res) => {
  const url = new URL(req.url!, `http://localhost:${HARNESS_PORT}`);
  if (url.pathname === "/" && !url.searchParams.has("feltkit")) return res.writeHead(200, { "content-type": "text/html" }).end(HTML);
  if (url.pathname === "/app.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(await readFile(join(WORK, "app.js")));
  const upstream = await fetch(`${BASE}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: req.method === "GET" || req.method === "HEAD" ? undefined : (req as unknown as BodyInit), duplex: "half" } as RequestInit);
  res.writeHead(upstream.status, Object.fromEntries([...upstream.headers].filter(([k]) => !["content-encoding", "content-length", "transfer-encoding"].includes(k))));
  if (!upstream.body) return res.end();
  for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
  res.end();
});
await new Promise<void>((r) => harness.listen(HARNESS_PORT, "127.0.0.1", r));
export const HARNESS = `http://localhost:${HARNESS_PORT}`;

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const errors: string[] = [];
const steps: Array<{ file: string; caption: string; phone: string }> = [];
const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

/** A phone: its own browser context (own session, own storage), iPhone-sized, touch-capable. */
export async function phone(name: string, query = "") {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  // The phone uploads straight to the storage bucket's presigned URL. A browser (this harness only) also needs CORS
  // headers from the bucket, which a real bucket is configured to send; the local storage stand-in is given them here.
  const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,PUT,DELETE", "access-control-allow-headers": "content-type" };
  await context.route(new RegExp(`^${commerce.storage.config.endpoint.replace(/[.]/g, "\\.")}/`), async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const res = await route.fetch();
    await route.fulfill({ status: res.status(), headers: { ...res.headers(), ...CORS }, body: await res.body() });
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message} @ ${(e.stack ?? "").split("\n").slice(1, 4).join(" | ")}`));
  const cdp = await context.newCDPSession(page);
  await page.goto(`${HARNESS}/${query}`);
  await page.waitForFunction(() => (window as unknown as { __ready?: boolean }).__ready === true, undefined, { timeout: 30_000 });
  await sleep(700);
  const onScreen = async (role: string, label: string | RegExp) => {
    for (const el of await page.getByRole(role, { name: label, exact: typeof label === "string" }).all()) {
      const b = await el.boundingBox();
      if (b && b.x >= 0 && b.x + b.width <= 391 && b.y >= 0 && b.y < 844) return b;
    }
    return null;
  };
  const p = {
    name,
    page,
    async shot(file: string, caption: string) {
      await sleep(450);
      const f = `${String(steps.length + 1).padStart(2, "0")}-${file}.png`;
      await page.screenshot({ path: join(OUT, f) });
      steps.push({ file: f, caption, phone: name });
      console.log(`${f}  [${name}] ${caption}`);
    },
    /** Press a control that is on screen now (pushed screens stay mounted beside the visible one). */
    async press(role: "button" | "tab" | "radio" | "switch" | "link", label: string | RegExp) {
      let b: Box | null = null;
      for (let i = 0; i < 40 && !(b = await onScreen(role, label)); i++) await sleep(250);
      if (!b) throw new Error(`[${name}] ${role} “${label}” is not on screen`);
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      await sleep(450);
    },
    async visible(role: string, label: string | RegExp) {
      return (await onScreen(role, label)) !== null;
    },
    async text(t: string | RegExp, timeout = 20_000) {
      try {
        await page.getByText(t).locator("visible=true").first().waitFor({ timeout });
      } catch (e) {
        const shown = await page.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 600)).catch(() => "");
        await page.screenshot({ path: join(OUT, `failure-${name.replace(/\W+/g, "-")}.png`) }).catch(() => {});
        throw new Error(`[${name}] “${t}” did not appear. Screen shows: ${shown}`);
      }
    },
    async type(placeholder: string, value: string) {
      await page.getByPlaceholder(placeholder).locator("visible=true").first().fill(value);
    },
    /** The canvas's box on screen. */
    async canvas(): Promise<Box> {
      const b = await onScreen("none", /Pattern canvas/).catch(() => null);
      if (b) return b;
      for (const el of await page.getByLabel(/Pattern canvas/).all()) {
        const bb = await el.boundingBox();
        if (bb && bb.x >= 0 && bb.x < 390) return bb;
      }
      throw new Error(`[${name}] no canvas on screen`);
    },
    /** Real touch events: each finger a list of points (fractions of the canvas), moved together over `steps`. */
    async touch(fingers: Array<Array<[number, number]>>, ms = 600) {
      const c = await p.canvas();
      const n = Math.max(...fingers.map((f) => f.length));
      const at = (f: Array<[number, number]>, i: number, id: number) => {
        const [fx, fy] = f[Math.min(i, f.length - 1)]!;
        return { x: c.x + fx * c.width, y: c.y + fy * c.height, id, radiusX: 4, radiusY: 4, force: 1 };
      };
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers.map((f, k) => at(f, 0, k + 1)) });
      for (let i = 1; i < n; i++) {
        await sleep(ms / n);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers.map((f, k) => at(f, i, k + 1)) });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await sleep(350);
    },
    async tapCanvas(fx: number, fy: number) {
      await p.touch([[[fx, fy]]], 40);
    },
    /** Two quick taps (≈80 ms apart), the way a finger double-taps. */
    async doubleTap(fx: number, fy: number) {
      const c = await p.canvas();
      const pt = { x: c.x + fx * c.width, y: c.y + fy * c.height, id: 1, radiusX: 4, radiusY: 4, force: 1 };
      for (let i = 0; i < 2; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt] });
        await sleep(30);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        if (i === 0) await sleep(80);
      }
      await sleep(400);
    },
    async close() {
      await context.close();
    },
  };
  return p;
}
export type Phone = Awaited<ReturnType<typeof phone>>;

export function check(name: string, ok: boolean, detail = "") {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? `: ${detail}` : ""}`);
}

const circle = (cx: number, cy: number, r: number, turns: number, n = 30): Array<[number, number]> => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / (n - 1)) * turns * 2 * Math.PI), cy + r * Math.sin((i / (n - 1)) * turns * 2 * Math.PI)]);
const line = (x0: number, y0: number, x1: number, y1: number, n = 20): Array<[number, number]> => Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / (n - 1), y0 + ((y1 - y0) * i) / (n - 1)]);
export const strokes = { circle, line };

let failure: string | null = null;
try {
  const { journeys } = await import("./journeys.mts");
  await journeys({ phone, check, sleep, commerce, strokes });
} catch (e) {
  failure = e instanceof Error ? `${e.message}\n${e.stack}` : String(e);
} finally {
  writeFileSync(join(OUT, "screens.json"), JSON.stringify({ at: new Date().toISOString(), ok: !failure && checks.every((c) => c.ok), failure, steps, checks, errors }, null, 2) + "\n");
  console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "no page errors");
  if (failure) console.log(`FAILED: ${failure}`);
  await browser.close();
  harness.close();
  await commerce.close();
  await dev.close();
  process.exit(failure || checks.some((c) => !c.ok) ? 1 : 0);
}
