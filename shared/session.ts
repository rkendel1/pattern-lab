/**
 * A shared session's artwork, as everyone rebuilds it: the base recipe plus the server-ordered ops, minus the ones a
 * later "undo" row cancels. Pure and deterministic, so every participant (and the server) sees the same artwork from
 * the same rows, whatever order they arrived in or however often they reconnected.
 */
import type { Op, Recipe } from "./engine/types.js";

export interface OpRow {
  seq: number;
  op: string;
  undoes?: number | null;
  by: string;
  byName: string;
  at: number;
}

export function sessionRecipe(base: Recipe, rows: readonly OpRow[]): Recipe {
  const sorted = [...rows].sort((a, b) => a.seq - b.seq);
  const undone = new Set(sorted.filter((r) => r.undoes).map((r) => r.undoes!));
  const ops: Op[] = [];
  for (const r of sorted) {
    if (r.undoes || undone.has(r.seq)) continue;
    ops.push({ ...(JSON.parse(r.op) as Op), by: { id: r.by, name: r.byName } });
  }
  return { ...base, ops: [...base.ops, ...ops] };
}

/** Who did what, for the contribution list: counts per person, in order of first contribution. */
export function contributions(rows: readonly OpRow[]): Array<{ id: string; name: string; changes: number }> {
  const undone = new Set(rows.filter((r) => r.undoes).map((r) => r.undoes!));
  const out = new Map<string, { id: string; name: string; changes: number }>();
  for (const r of [...rows].sort((a, b) => a.seq - b.seq)) {
    if (r.undoes || undone.has(r.seq)) continue;
    const c = out.get(r.by) ?? { id: r.by, name: r.byName, changes: 0 };
    c.changes++;
    out.set(r.by, c);
  }
  return [...out.values()];
}

/** Merges rows fetched in pieces (after a reconnect, a retry) into one list without duplicates, by seq. */
export function mergeRows(have: readonly OpRow[], incoming: readonly OpRow[]): OpRow[] {
  const bySeq = new Map(have.map((r) => [r.seq, r]));
  for (const r of incoming) bySeq.set(r.seq, r);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}
