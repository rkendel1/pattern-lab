// Bundles scripts/screens/entry.tsx (the real native screens, native/App.tsx) for the browser with react-native-web.
// Needs react-native-web and react-dom in .feltkit/screens (run.mts installs them) and the generated native project
// (.feltkit/native, from `npx feltkit build ios`) for the native app's own dependencies (react-native-svg, safe area).
import { build } from "esbuild";
import { join } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const SHIMS = join(ROOT, "scripts/screens/shims");
const WEB = join(ROOT, ".feltkit/screens/node_modules");
const NATIVE = join(ROOT, ".feltkit/native/node_modules");

export async function bundle(outfile: string): Promise<void> {
  await build({
    entryPoints: [join(ROOT, "scripts/screens/entry.tsx")],
    outfile,
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    sourcemap: false,
    logLevel: "warning",
    resolveExtensions: [".web.tsx", ".web.ts", ".web.js", ".tsx", ".ts", ".js", ".jsx", ".mjs", ".json"],
    mainFields: ["browser", "module", "main"],
    conditions: ["browser", "import", "default"],
    nodePaths: [WEB, NATIVE, join(ROOT, "node_modules")],
    loader: { ".js": "jsx" },
    define: { "process.env.NODE_ENV": '"production"', __DEV__: "false", "process.env.EXPO_OS": '"web"', global: "globalThis" },
    alias: {
      "react-native": join(SHIMS, "react-native.ts"),
      "react-native-web": join(WEB, "react-native-web"),
      react: join(NATIVE, "react"),
      "react-dom": join(WEB, "react-dom"),
      "expo-file-system": join(SHIMS, "expo-file-system.ts"),
      "expo-sharing": join(SHIMS, "expo-sharing.ts"),
      "expo/fetch": join(SHIMS, "expo-fetch.ts"),
      "@react-native/assets-registry/registry": join(SHIMS, "assets-registry.ts"),
    },
  });
}

if (import.meta.url === `file://${process.argv[1]}`) await bundle(process.argv[2] ?? join(ROOT, ".feltkit/screens/app.js"));
