/**
 * The person's orders, as this device knows them: order id, its access token and a label, in a file in the
 * documents folder. The server (the shared order service) is the authority for each order's state; this list is only
 * how the app finds them again without an account. Nothing is uploaded until the person taps to pay.
 */
import { useSyncExternalStore } from "react";
import { File, Paths } from "expo-file-system";
import type { OrderArtwork } from "../../shared/orderArtwork";

export interface LocalOrder {
  orderId: string;
  token: string;
  label: string;
  createdAt: string;
}

const file = () => new File(Paths.document, "orders.json");
const listeners = new Set<() => void>();
let cache: LocalOrder[] | null = null;

export function localOrders(): LocalOrder[] {
  if (cache) return cache;
  try {
    const f = file();
    cache = f.exists ? (JSON.parse(f.textSync()) as LocalOrder[]) : [];
  } catch {
    cache = [];
  }
  return cache;
}

/** Written before the upload and payment, so a crash can't lose the token of an order that may be paid. */
export async function rememberOrder(order: LocalOrder): Promise<void> {
  const next = [order, ...localOrders().filter((o) => o.orderId !== order.orderId)];
  cache = next;
  for (const l of listeners) l();
  const tmp = new File(Paths.document, "orders.json.tmp");
  if (tmp.exists) tmp.delete();
  tmp.create();
  await tmp.write(JSON.stringify(next));
  const target = file();
  if (target.exists) target.delete();
  await tmp.move(target);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useLocalOrders = (): LocalOrder[] => useSyncExternalStore(subscribe, localOrders);

/** A key for "start this order": a retry of the same tap is the same order. Not a secret. */
export function newClientKey(): string {
  const bytes = globalThis.crypto?.getRandomValues?.(new Uint8Array(16));
  const hex = bytes ? [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("") : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `ck_${Date.now().toString(36)}_${hex}`;
}

/** Uploads the order artwork (the recipe, orientation and scale) to the one-time URL the server gave. */
export async function uploadArtwork(a: OrderArtwork, url: string, headers: Record<string, string>): Promise<void> {
  const res = await fetch(url, { method: "PUT", headers, body: JSON.stringify(a) });
  if (res.status !== 200) throw new Error(`Upload failed (${res.status}). Try again.`);
}
