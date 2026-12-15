// Browser host for the real native screens (native/App.tsx), for screenshots and the multi-client journeys only. It
// mirrors the generated .feltkit/native/host.tsx (the same createNativeClient, the same App props); only the host
// differs: react-native-web instead of iOS. Each browser context is its own "phone" (its own session and files).
// A page opened with ?guest=<token> is a phone opened by an invitation link (the host passes it as `link`).
import { AppRegistry, AppState } from "react-native";
import { createNativeClient, FeltKitProvider } from "@feltdb/feltkit/native";
import App from "../../native/App";
import { getDraft } from "../../native/state";
import { api } from "../../feltkit/_generated/api";

const memory = new Map<string, string>();
const secureStore = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), deleteItemAsync: async (k: string) => void memory.delete(k) };
const client = createNativeClient({ url: location.origin, secureStore, fetch: globalThis.fetch.bind(globalThis), appState: AppState });
await client.session();
const connection = { state: "online" as const, retry() {} };
const guest = new URLSearchParams(location.search).get("guest");
const opened = new URLSearchParams(location.search).get("open");
(window as unknown as { __client: unknown; __draft: unknown }).__client = client;
// Harness only: the journeys read what the app holds (to check a gesture changed the recipe, and to keep the artwork).
(window as unknown as { __draft: unknown; __api: unknown }).__draft = getDraft;
(window as unknown as { __api: unknown }).__api = api;
const LINK = guest ? { kind: "guest" as const, token: guest } : null;

function Root() {
  return (
    <FeltKitProvider client={client}>
      <App link={LINK} onLinkHandled={() => {}} url={opened} onUrlHandled={() => {}} connection={connection} />
    </FeltKitProvider>
  );
}
AppRegistry.registerComponent("app", () => Root);
AppRegistry.runApplication("app", { rootTag: document.getElementById("root") });
(window as unknown as { __ready: boolean }).__ready = true;
