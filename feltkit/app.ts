/**
 * Pattern Lab's server: saved creations and their history, playing together (shared sessions and challenges, reached
 * by FeltKit guest links), discovery, exports, and print orders (the shared commerce service, feltkit/orders.ts).
 *
 * The creative engine (shared/engine) runs on the phone: playing needs no server and no account. The server is the
 * authority for what is shared: who owns a creation, who may join a session, the order of everyone's changes.
 */
import { feltkit, s } from "@feltdb/feltkit";

const DAY = 24 * 3_600_000;
const MB = 1024 * 1024;

export const app = feltkit({
  name: "pattern-lab",
  description: "Pattern Lab: play with generative patterns by touch, make them together, and print them.",
  roles: {
    // People with an account keep creations, start sessions and challenges, publish, remix, export and order.
    member: ["creations.*", "sessions.*", "challenges.*", "explore.*", "exports.*", "files.read", "files.write", "notifications.*"],
    // Someone who opened a session or challenge link: no account; reaches only that one session or challenge
    // (resource-bound functions in sessions.ts and challenges.ts).
    guest: ["sessions.play", "challenges.play", "notifications.send"],
    admin: ["configuration.*", "feltkit.operations.*", "orders.*", "explore.*"],
  },
  auth: {
    accounts: { roles: ["member"] },
    session: { cookie: process.env.ALLOW_HTTP_SIGN_IN === "1" ? "insecure" : "auto" },
    guests: { roles: ["guest"], ttlMs: 30 * DAY },
  },
  dev: {
    users: [
      { id: "ada", name: "Ada Lovelace", roles: ["member", "admin"] },
      { id: "sam", name: "Sam Rivera", roles: ["member"] },
      { id: "kim", name: "Kim Park", roles: ["member"] },
    ],
  },
  services: {
    // Exports: up to a 7200 px square PNG (~60 MB worst case for intricate linework).
    files: { maxBytes: 120 * MB },
    notifications: { types: ["session.joined", "session.your-turn", "challenge.entry", "challenge.results"] },
    configuration: true,
  },
});

const Recipe = s.string({ maxLength: 512 * 1024 });

/**
 * A creation: a recipe (shared/engine/types.ts) owned by one person. Its history is in `versions` (a tree: each
 * version names the one it came from, so going back and changing something starts a branch).
 */
export const creations = app.collection(
  "creations",
  {
    owner: s.string(),
    ownerName: s.string(),
    /** The app's own id for it (a retry of the same save is the same creation). */
    clientId: s.string({ minLength: 1, maxLength: 64 }),
    title: s.string({ maxLength: 120 }),
    family: s.string(),
    /** The version shown (the current tip). */
    head: s.integer({ minimum: 1 }),
    versions: s.integer({ minimum: 1 }),
    /** private: only the owner; link: anyone with the share code; public: also listed in Explore. */
    visibility: s.enum(["private", "link", "public"]),
    allowRemix: s.boolean(),
    shareCode: s.optional(s.string()),
    /** Remix lineage: the creation (and version) this one was made from, and its creator, kept even if that is deleted. */
    remixOf: s.optional(s.object({ creationId: s.string(), version: s.integer(), title: s.string(), ownerName: s.string() })),
    /** Made in a shared session: who played. */
    contributors: s.optional(s.array(s.object({ id: s.string(), name: s.string() }))),
    createdAt: s.number(),
    updatedAt: s.number(),
  },
  { unique: [["owner", "clientId"]], indexes: [{ fields: ["owner"] }, { fields: ["visibility"] }, { fields: ["shareCode"] }] },
);

export const versions = app.collection(
  "versions",
  {
    creationId: s.string(),
    n: s.integer({ minimum: 1 }),
    /** The version this one was made from (0 for the first): versions form a tree. */
    parent: s.integer({ minimum: 0 }),
    recipe: Recipe,
    note: s.string({ maxLength: 120 }),
    createdAt: s.number(),
  },
  { unique: [["creationId", "n"]], indexes: [{ fields: ["creationId"] }] },
);

/**
 * A shared session: one composition, changed by several people in turns. Every change is an op in `sessionOps`,
 * numbered by the server (seq), so everyone rebuilds the same artwork from the same ordered list.
 */
export const sessions = app.collection(
  "sessions",
  {
    hostId: s.string(),
    hostName: s.string(),
    title: s.string({ maxLength: 120 }),
    /** The starting recipe; the artwork is this plus every op not undone. */
    base: Recipe,
    seq: s.integer({ minimum: 0 }),
    /** Whose turn it is (a participant key: the host's id, or a guest's principal id). */
    turn: s.string(),
    status: s.enum(["open", "ended"]),
    participants: s.array(s.object({ key: s.string(), name: s.string(), linkId: s.optional(s.string()), removed: s.boolean(), joinedAt: s.number() })),
    sourceCreationId: s.optional(s.string()),
    createdAt: s.number(),
    updatedAt: s.number(),
  },
  { indexes: [{ fields: ["hostId"] }] },
);

export const sessionOps = app.collection(
  "sessionOps",
  {
    sessionId: s.string(),
    seq: s.integer({ minimum: 1 }),
    /** The op JSON, or an undo of an earlier seq. */
    op: s.string({ maxLength: 64 * 1024 }),
    undoes: s.optional(s.integer()),
    by: s.string(),
    byName: s.string(),
    /** The client's id for this change: sending it again (a lost response) returns the same seq. */
    clientOpId: s.string({ minLength: 1, maxLength: 64 }),
    at: s.number(),
  },
  { unique: [["sessionId", "seq"], ["sessionId", "clientOpId"]], indexes: [{ fields: ["sessionId"] }] },
);

/** A challenge: everyone starts from the same pattern and makes their own; then the group votes. */
export const challenges = app.collection(
  "challenges",
  {
    hostId: s.string(),
    hostName: s.string(),
    title: s.string({ maxLength: 120 }),
    start: Recipe,
    status: s.enum(["open", "voting", "closed"]),
    createdAt: s.number(),
    updatedAt: s.number(),
  },
  { indexes: [{ fields: ["hostId"] }] },
);

export const entries = app.collection(
  "entries",
  { challengeId: s.string(), participant: s.string(), name: s.string(), recipe: Recipe, updatedAt: s.number() },
  { unique: [["challengeId", "participant"]], indexes: [{ fields: ["challengeId"] }] },
);

export const votes = app.collection("votes", { challengeId: s.string(), voter: s.string(), entryId: s.string(), at: s.number() }, { unique: [["challengeId", "voter"]], indexes: [{ fields: ["challengeId"] }] });

/** Export renders (the bytes are in the files service). */
export const exportsLog = app.collection(
  "exports",
  { owner: s.string(), kind: s.string(), fileId: s.string(), widthPx: s.integer(), heightPx: s.integer(), bytes: s.integer(), sha256: s.string(), createdAt: s.number() },
  { indexes: [{ fields: ["owner"] }] },
);
