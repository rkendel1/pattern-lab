/**
 * One participant's side of a shared session: the server's ordered rows, plus this person's changes on their way.
 * Used by the phone (native/screens/Session.tsx) and, unchanged, by the multi-client tests against a real server.
 *
 * The server is the authority for order (feltkit/sessions.ts). Here:
 *  - a change is shown at once (optimistically, after the server's rows) and sent in order, one at a time;
 *  - each change has its own id, kept across retries, so a change whose response was lost is sent again safely
 *    (the server answers with the seq it already got: never applied twice);
 *  - CONFLICT (someone else's change landed first) means: fetch what was missed, then send the change again on top;
 *  - a lost connection keeps the change and retries with backoff; a refusal (not your turn, session ended, removed)
 *    drops the change and says why;
 *  - rows from any source (live query, a fetch after reconnecting, a retry) are merged by seq, so duplicates and
 *    out-of-order arrivals change nothing.
 */
import { mergeRows, sessionRecipe, type OpRow } from "../session.js";
import type { Op, Recipe } from "../engine/types.js";

export interface SyncTransport {
  apply(a: { seq: number; clientOpId: string; op: string }): Promise<{ seq: number; duplicate: boolean }>;
  undo(a: { seq: number; clientOpId: string }): Promise<{ seq: number; duplicate: boolean; undid: number }>;
  ops(after: number): Promise<OpRow[]>;
}

interface Pending {
  clientOpId: string;
  kind: "apply" | "undo";
  op?: Op;
  tries: number;
}

export type SyncState = "idle" | "sending" | "retrying";

const code = (e: unknown): string | undefined => (e as { code?: string })?.code;
/** Errors that may have happened before or after the server applied the change: send again with the same id. */
const transient = (e: unknown) => {
  const c = code(e);
  return !c || c === "UNAVAILABLE" || c === "INTERNAL" || c === "DEADLINE_EXCEEDED" || (e as { retryable?: boolean })?.retryable === true;
};

export class SessionSync {
  rows: OpRow[] = [];
  pending: Pending[] = [];
  state: SyncState = "idle";
  /** The last change refused, in words (shown once, then cleared by the caller). */
  refused: string | null = null;
  private pumping = false;
  private stopped = false;

  constructor(
    private readonly t: SyncTransport,
    private base: Recipe,
    private readonly onChange: () => void = () => {},
    private readonly opts: { newId(): string; sleep(ms: number): Promise<void>; maxTries: number } = {
      newId: () => `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      maxTries: 8,
    },
  ) {}

  get seq(): number {
    return this.rows.length ? this.rows[this.rows.length - 1]!.seq : 0;
  }

  /** The artwork everyone will see, with my changes still on their way shown on top. */
  recipe(): Recipe {
    const r = sessionRecipe(this.base, this.rows);
    const ops = [...r.ops];
    for (const p of this.pending) {
      if (p.kind === "apply" && p.op) ops.push(p.op);
      // An undo on its way: hide the change it will cancel (my latest still standing).
      else if (p.kind === "undo") {
        for (let i = ops.length - 1; i >= this.base.ops.length; i--) {
          const by = ops[i]!.by;
          if (!by || by.id === this.me) {
            ops.splice(i, 1);
            break;
          }
        }
      }
    }
    return { ...r, ops };
  }

  /** Who I am (my participant key), so an optimistic undo hides the right change. */
  me: string | null = null;

  receive(rows: readonly OpRow[]): void {
    const before = this.rows.length;
    this.rows = mergeRows(this.rows, rows);
    if (this.rows.length !== before) this.onChange();
  }

  /** Catch up from the server (after reconnecting, or a CONFLICT). */
  async refresh(): Promise<void> {
    this.receive(await this.t.ops(this.seq));
  }

  apply(op: Op): void {
    const { by: _by, ...clean } = op as Op & { by?: unknown };
    this.pending.push({ clientOpId: this.opts.newId(), kind: "apply", op: clean as Op, tries: 0 });
    this.onChange();
    void this.pump();
  }

  undo(): void {
    this.pending.push({ clientOpId: this.opts.newId(), kind: "undo", tries: 0 });
    this.onChange();
    void this.pump();
  }

  stop(): void {
    this.stopped = true;
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.pending.length && !this.stopped) {
        const p = this.pending[0]!;
        this.state = p.tries ? "retrying" : "sending";
        try {
          const seq = this.seq + 1;
          if (p.kind === "apply") await this.t.apply({ seq, clientOpId: p.clientOpId, op: JSON.stringify(p.op) });
          else await this.t.undo({ seq, clientOpId: p.clientOpId });
          // Pick up the row the server made (and anything before it) before dropping the optimistic copy, so the
          // change never blinks out of view.
          const rows = await this.t.ops(this.seq).catch(() => null);
          this.pending.shift();
          if (rows) this.receive(rows);
          this.onChange();
        } catch (e) {
          p.tries++;
          if (code(e) === "CONFLICT") {
            await this.refresh().catch(() => {});
            if (p.tries > this.opts.maxTries) this.drop(p, "The pattern kept changing; your change wasn't added.");
            continue;
          }
          if (transient(e) && p.tries <= this.opts.maxTries) {
            await this.opts.sleep(Math.min(8000, 250 * 2 ** (p.tries - 1)));
            continue;
          }
          this.drop(p, (e as Error)?.message ?? String(e));
        }
      }
    } finally {
      this.state = "idle";
      this.pumping = false;
      this.onChange();
    }
  }

  private drop(p: Pending, why: string) {
    this.pending = this.pending.filter((x) => x !== p);
    this.refused = why;
    this.onChange();
  }
}
