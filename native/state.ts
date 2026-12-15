/**
 * What the person is playing with right now (the draft), and every pattern they moved on from (discoveries), kept on
 * the phone so nothing good is ever lost: "Surprise me" puts the current pattern into discoveries before replacing it,
 * and the draft is written to the documents folder after every change. No account is needed for any of this; saving
 * to the account (feltkit/creations.ts) is what makes history, sharing, remixing and ordering possible.
 *
 * Undo and redo are the recipe's own op list: undo moves the last op to the redo stack. Nothing is a bitmap.
 */
import { useSyncExternalStore } from "react";
import { File, Paths } from "expo-file-system";
import { invalidRecipe } from "../shared/engine/recipe";
import { surprise } from "../shared/engine/surprise";
import { freshSeed } from "../shared/engine/rng";
import type { Op, Recipe } from "../shared/engine/types";

export interface Draft {
  /** The id saves use (feltkit/creations.ts `clientId`): the same draft saves into the same creation. */
  key: string;
  title: string;
  recipe: Recipe;
  redo: Op[];
  /** Once saved: the creation, and the version this draft continues from (a save makes the next version from it). */
  creationId: string | null;
  parent: number | null;
  /** The recipe as last saved (unsaved changes = different). */
  savedJson: string | null;
  /** Where it came from, in words ("Remix of Tide by Sam"). */
  origin: string | null;
  updatedAt: number;
}

export interface Discovery {
  key: string;
  title: string;
  recipe: Recipe;
  at: number;
  /** Saved as a creation (then it is also in My Creations). */
  creationId: string | null;
}

const MAX_DISCOVERIES = 60;

export function newKey(): string {
  const b = globalThis.crypto?.getRandomValues?.(new Uint8Array(12));
  const hex = b ? [...b].map((x) => x.toString(16).padStart(2, "0")).join("") : Math.random().toString(16).slice(2, 26);
  return `pl_${hex}`;
}

function fresh(recipe: Recipe, title = "Untitled"): Draft {
  return { key: newKey(), title, recipe, redo: [], creationId: null, parent: null, savedJson: null, origin: null, updatedAt: Date.now() };
}

// ------------------------------------------------------------------ the files
const draftFile = () => new File(Paths.document, "draft.json");
const discoveriesFile = () => new File(Paths.document, "discoveries.json");

function readJson<T>(f: File): T | null {
  try {
    return f.exists ? (JSON.parse(f.textSync()) as T) : null;
  } catch {
    return null;
  }
}

async function writeAtomic(target: File, text: string) {
  const tmp = new File(Paths.document, `${target.name}.tmp`);
  if (tmp.exists) tmp.delete();
  tmp.create();
  await tmp.write(text);
  if (target.exists) target.delete();
  await tmp.move(target);
}

let draft: Draft | null = null;
let discoveries: Discovery[] | null = null;
const listeners = new Set<() => void>();
let writing: Promise<void> = Promise.resolve();

function load() {
  if (draft) return;
  const d = readJson<Draft>(draftFile());
  draft = d && !invalidRecipe(d.recipe) ? d : fresh(surprise(freshSeed()), "My first pattern");
  const list = readJson<Discovery[]>(discoveriesFile()) ?? [];
  discoveries = list.filter((x) => !invalidRecipe(x.recipe));
}

function changed(saveDiscoveries = false) {
  for (const l of listeners) l();
  const d = draft!, list = discoveries!;
  // Writes are queued, so the last state always wins on disk.
  writing = writing
    .then(async () => {
      await writeAtomic(draftFile(), JSON.stringify(d));
      if (saveDiscoveries) await writeAtomic(discoveriesFile(), JSON.stringify(list));
    })
    .catch(() => {});
}

export function getDraft(): Draft {
  load();
  return draft!;
}
export function getDiscoveries(): Discovery[] {
  load();
  return discoveries!;
}

const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const useDraft = (): Draft => useSyncExternalStore(subscribe, getDraft);
export const useDiscoveries = (): Discovery[] => useSyncExternalStore(subscribe, getDiscoveries);

export const isDirty = (d: Draft) => d.savedJson !== JSON.stringify(d.recipe);

// ------------------------------------------------------------------ changes
export function applyOp(op: Op): void {
  const d = getDraft();
  draft = { ...d, recipe: { ...d.recipe, ops: [...d.recipe.ops, op] }, redo: [], updatedAt: Date.now() };
  changed();
}

export function undo(): void {
  const d = getDraft();
  const last = d.recipe.ops.at(-1);
  if (!last) return;
  draft = { ...d, recipe: { ...d.recipe, ops: d.recipe.ops.slice(0, -1) }, redo: [last, ...d.redo], updatedAt: Date.now() };
  changed();
}

export function redo(): void {
  const d = getDraft();
  const [next, ...rest] = d.redo;
  if (!next) return;
  draft = { ...d, recipe: { ...d.recipe, ops: [...d.recipe.ops, next] }, redo: rest, updatedAt: Date.now() };
  changed();
}

/** Go back to step `n` of this draft (0 = as generated). The later steps stay on the redo stack. */
export function goToStep(n: number): void {
  const d = getDraft();
  const all = [...d.recipe.ops, ...d.redo];
  draft = { ...d, recipe: { ...d.recipe, ops: all.slice(0, n) }, redo: all.slice(n), updatedAt: Date.now() };
  changed();
}

export function rename(title: string): void {
  draft = { ...getDraft(), title: title.slice(0, 120) || "Untitled", updatedAt: Date.now() };
  changed();
}

/** Keep the current pattern among the discoveries (unless it is already there unchanged). */
function remember(d: Draft) {
  const list = getDiscoveries();
  const json = JSON.stringify(d.recipe);
  const rest = list.filter((x) => !(x.key === d.key || JSON.stringify(x.recipe) === json));
  discoveries = [{ key: d.key, title: d.title, recipe: d.recipe, at: Date.now(), creationId: d.creationId }, ...rest].slice(0, MAX_DISCOVERIES);
}

/** "Save" without an account: kept among the discoveries on this phone (and still the current pattern). */
export function keepOnPhone(): void {
  remember(getDraft());
  changed(true);
}

/** Start playing with another pattern. The one being replaced goes into discoveries first: never lost. */
export function replace(recipe: Recipe, opts: { title?: string; origin?: string | null } = {}): void {
  remember(getDraft());
  draft = { ...fresh(recipe, opts.title ?? "Untitled"), origin: opts.origin ?? null };
  changed(true);
}

/** Go back to the pattern before this one (the newest discovery); the current one is kept too. */
export function previous(): boolean {
  const list = getDiscoveries();
  const d = getDraft();
  const prev = list.find((x) => x.key !== d.key);
  if (!prev) return false;
  remember(d);
  discoveries = getDiscoveries().filter((x) => x.key !== prev.key);
  draft = { ...fresh(prev.recipe, prev.title), key: prev.key, creationId: prev.creationId };
  changed(true);
  return true;
}

export function reopenDiscovery(key: string): void {
  const x = getDiscoveries().find((v) => v.key === key);
  if (!x) return;
  remember(getDraft());
  discoveries = getDiscoveries().filter((v) => v.key !== key);
  draft = { ...fresh(x.recipe, x.title), key: x.key, creationId: x.creationId };
  changed(true);
}

/** Open a saved creation (or one of its versions) to keep playing: saving continues from that version. */
export function openSaved(c: { id: string; clientId: string; title: string; recipe: string; version: number }, origin: string | null = null): void {
  remember(getDraft());
  draft = { key: c.clientId, title: c.title, recipe: JSON.parse(c.recipe) as Recipe, redo: [], creationId: c.id, parent: c.version, savedJson: c.recipe, origin, updatedAt: Date.now() };
  changed(true);
}

export function markSaved(saved: { key: string; json: string; id: string; version: number }): void {
  const d = getDraft();
  if (d.key !== saved.key) return;
  draft = { ...d, creationId: saved.id, parent: saved.version, savedJson: saved.json };
  changed();
}

/** Harness and tests only: wait for pending writes. */
export const flushWrites = () => writing;
