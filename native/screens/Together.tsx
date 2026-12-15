/**
 * Playing together: shared sessions (one pattern, turns, everyone's changes in one ordered log; shared/play/sync.ts)
 * and challenges (the same start for everyone, private entries, then a vote). People join with a link (a FeltKit
 * guest link: no account, admits them to that one session or challenge only, revocable).
 */
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { useFeltKit, useMutation, useQueryState, useSession } from "@feltdb/feltkit/native";
import { api } from "../../feltkit/_generated/api";
import type { Op, Recipe } from "../../shared/engine/types";
import { contributions } from "../../shared/session";
import type { Brush } from "../../shared/play/gestures";
import { BRUSHES } from "../../shared/play/gestures";
import { SessionSync } from "../../shared/play/sync";
import { useMe } from "../account";
import { Canvas } from "../Canvas";
import { useNav } from "../nav";
import { PatternThumb } from "../PatternView";
import { getDraft, newKey, replace } from "../state";
import { C } from "../theme";
import { Header, IconButton, Note, PrimaryButton, Screen, Section, describe } from "../ui";
import { ICONS, Tool } from "./Play";

/** What a pasted link or code opens: a guest link (session or challenge), or a shared creation's code. */
export function parseLink(text: string): { kind: "guest"; token: string } | { kind: "code"; code: string } | null {
  const t = text.trim();
  const guest = /[?&]guest=([^&#\s]+)/.exec(t);
  if (guest) return { kind: "guest", token: decodeURIComponent(guest[1]!) };
  const code = /(?:open\/)?([0-9a-f]{32})\b/.exec(t);
  return code ? { kind: "code", code: code[1]! } : null;
}

async function sendInvite(url: string, title: string, what: "session" | "challenge") {
  await Share.share({
    message: what === "session" ? `Make a pattern with me in Pattern Lab: “${title}”. Open this on your phone: ${url}` : `Pattern challenge: “${title}”. Everyone starts from the same pattern. Join: ${url}`,
  });
}

export function SharedTab() {
  const me = useMe();
  const nav = useNav();
  const sessions = useQueryState(api.sessions.mine, me.member ? {} : "skip");
  const challenges = useQueryState(api.challenges.mine, me.member ? {} : "skip");
  const startSession = useMutation(api.sessions.start);
  const startChallenge = useMutation(api.challenges.start);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const begin = (what: "session" | "challenge") => async () => {
    if (!me.member) return nav.push({ name: "account" });
    setBusy(true);
    setError(null);
    try {
      const d = getDraft();
      if (what === "session") {
        const r = await startSession({ title: d.title, recipe: JSON.stringify(d.recipe), ...(d.creationId ? { sourceCreationId: d.creationId } : {}) });
        nav.push({ name: "session", sessionId: r.sessionId });
        await sendInvite(r.link.url, d.title, "session");
      } else {
        const r = await startChallenge({ title: d.title, recipe: JSON.stringify(d.recipe) });
        nav.push({ name: "challenge", challengeId: r.challengeId });
        await sendInvite(r.link.url, d.title, "challenge");
      }
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  };
  const join = () => {
    const l = parseLink(text);
    if (!l) return setError("That isn't a Pattern Lab link or code.");
    setError(null);
    setText("");
    if (l.kind === "guest") nav.push({ name: "joinGuest", token: l.token });
    else nav.push({ name: "openShared", code: l.code });
  };

  return (
    <View style={styles.fill}>
      <Header title="Shared" />
      <Screen>
        {me.guest ? (
          <Section title="You're a guest">
            <Note>You joined through a link, so you can play in that one {me.guest.collection === "sessions" ? "session" : "challenge"}.</Note>
            <PrimaryButton label="Go back to it" onPress={() => nav.push(me.guest!.collection === "sessions" ? { name: "session", sessionId: me.guest!.id } : { name: "challenge", challengeId: me.guest!.id })} />
          </Section>
        ) : null}
        <Section title="Play together">
          <Text style={styles.body}>Make the pattern you're playing with together, taking turns. Friends join with a link: no account needed.</Text>
          <View style={styles.row}>
            <PrimaryButton label="Start a session" disabled={busy} onPress={() => void begin("session")()} />
          </View>
          {(sessions.data ?? []).map((s) => (
            <Pressable key={s.id} onPress={() => nav.push({ name: "session", sessionId: s.id })} style={styles.item} accessibilityRole="button" accessibilityLabel={s.title}>
              <PatternThumb recipe={s.base} width={52} height={52} radius={8} />
              <View style={{ flex: 1 }}>
                <Text style={styles.itemTitle}>{s.title}</Text>
                <Text style={styles.itemSub}>
                  {s.status === "ended" ? "Ended" : s.yourTurn ? "Your turn" : `${s.turnName}'s turn`} · {s.participants.filter((p) => !p.removed).length} people · {s.seq} changes
                </Text>
              </View>
            </Pressable>
          ))}
        </Section>
        <Section title="Challenges">
          <Text style={styles.body}>Everyone gets the same starting pattern and makes their own. Entries stay hidden until you open the vote.</Text>
          <View style={styles.row}>
            <PrimaryButton secondary label="Start a challenge" disabled={busy} onPress={() => void begin("challenge")()} />
          </View>
          {(challenges.data ?? []).map((c) => (
            <Pressable key={c.id} onPress={() => nav.push({ name: "challenge", challengeId: c.id })} style={styles.item} accessibilityRole="button" accessibilityLabel={c.title}>
              <PatternThumb recipe={c.start} width={52} height={52} radius={8} />
              <View style={{ flex: 1 }}>
                <Text style={styles.itemTitle}>{c.title}</Text>
                <Text style={styles.itemSub}>{c.status === "open" ? "Taking entries" : c.status === "voting" ? "Voting" : "Results"}</Text>
              </View>
            </Pressable>
          ))}
        </Section>
        <Section title="Open a link">
          <TextInput style={styles.input} value={text} onChangeText={setText} placeholder="Paste a link or a share code" placeholderTextColor={C.muted} autoCapitalize="none" autoCorrect={false} onSubmitEditing={join} accessibilityLabel="Link or code" />
          <View style={styles.row}>
            <PrimaryButton secondary label="Open" onPress={join} />
          </View>
        </Section>
        {!me.member ? <Note>Sign in (My Creations) to start sessions and challenges. Joining one with a link needs no account.</Note> : null}
        {error ? <Note tone="bad">{error}</Note> : null}
      </Screen>
    </View>
  );
}

/** Someone opened an invitation: ask their name, then join as a guest of that one session or challenge. */
export function JoinGuestScreen({ token }: { token: string }) {
  const client = useFeltKit();
  const me = useMe();
  const nav = useNav();
  const { refresh } = useSession();
  const [name, setName] = useState(client.savedGuest()?.displayName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (!name.trim()) return setError("Tell the others your name first.");
    setBusy(true);
    setError(null);
    try {
      const p = await client.redeemGuestLink(token, name.trim().slice(0, 60));
      refresh();
      const where = p.guest?.resource;
      if (!where) throw new Error("That link didn't open anything.");
      nav.open(where.collection === "sessions" ? { name: "session", sessionId: where.id } : { name: "challenge", challengeId: where.id });
    } catch (e) {
      setError(/expired|revoked|not found|invalid/i.test(describe(e)) ? "That invitation has expired or was withdrawn. Ask for a new link." : describe(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={styles.fill}>
      <Header title="You're invited" />
      <Screen>
        <Text style={styles.body}>Someone invited you to make a pattern with them. What should they call you?</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Your name" placeholderTextColor={C.muted} maxLength={60} autoFocus onSubmitEditing={() => void go()} accessibilityLabel="Your name" />
        <View style={styles.row}>
          <PrimaryButton label={busy ? "Joining…" : "Join"} disabled={busy} onPress={() => void go()} />
        </View>
        {me.member ? <Note tone="warn">Joining with a link uses this phone as a guest of that session: you will need to sign in again for your own creations afterwards.</Note> : null}
        <Note>The link lets you into this one session or challenge only. The host can remove you at any time.</Note>
        {error ? <Note tone="bad">{error}</Note> : null}
      </Screen>
    </View>
  );
}

export function SessionScreen({ sessionId }: { sessionId: string }) {
  const client = useFeltKit();
  const me = useMe();
  const view = useQueryState(api.sessions.get, { sessionId });
  const live = useQueryState(api.sessions.ops, { sessionId, after: 0 });
  const join = useMutation(api.sessions.join);
  const pass = useMutation(api.sessions.pass);
  const invite = useMutation(api.sessions.invite);
  const remove = useMutation(api.sessions.remove);
  const end = useMutation(api.sessions.end);
  const save = useMutation(api.creations.save);
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const [brush, setBrush] = useState<Brush>("push");
  const [message, setMessage] = useState<string | null>(null);
  const [showPeople, setShowPeople] = useState(false);
  const v = view.data;
  const syncRef = useRef<SessionSync | null>(null);
  if (!syncRef.current && v) {
    syncRef.current = new SessionSync(
      {
        apply: (a) => client.mutation(api.sessions.apply, { sessionId, ...a }),
        undo: (a) => client.mutation(api.sessions.undo, { sessionId, ...a }),
        ops: (after) => client.query(api.sessions.ops, { sessionId, after }),
      },
      JSON.parse(v.base) as Recipe,
      bump,
    );
  }
  const sync = syncRef.current;
  if (sync && v) sync.me = v.you;
  useEffect(() => () => syncRef.current?.stop(), []);
  useEffect(() => {
    if (sync && live.data) sync.receive(live.data);
  }, [sync, live.data]);
  // A guest arriving through their link is added to the session (once; joining again changes nothing).
  useEffect(() => {
    if (v && !v.youAreHost && !v.participants.some((p) => p.key === v.you)) void join({ sessionId }).catch((e) => setMessage(describe(e)));
  }, [v?.id, v?.you]);
  useEffect(() => {
    if (sync?.refused) {
      setMessage(sync.refused);
      sync.refused = null;
    }
  });

  const recipe = useMemo(() => sync?.recipe() ?? null, [sync, sync?.rows, sync?.pending.length, live.data]);
  if (view.error) return <Gone message={view.error.message} />;
  if (!v || !sync || !recipe) return <View style={styles.fill}><Header title="Together" /><ActivityIndicator style={{ marginTop: 40 }} /></View>;

  const open = v.status === "open";
  const canPlay = open && v.yourTurn;
  const people = contributions(sync.rows);
  const turnText = !open ? "This session has ended" : v.yourTurn ? "Your turn: change anything, then pass" : `${v.turnName}'s turn`;
  const run = (work: () => Promise<unknown>) => () => void work().catch((e) => setMessage(describe(e)));

  return (
    <View style={styles.fill}>
      <Header title={v.title} subtitle={turnText} right={<IconButton label="People" path="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 11a3 3 0 1 0 0-6M22 21a6 6 0 0 0-5-6" onPress={() => setShowPeople(!showPeople)} />} />
      {showPeople ? (
        <View style={styles.people}>
          {v.participants.map((p) => {
            const c = people.find((x) => x.id === p.key);
            return (
              <View key={p.key} style={styles.person}>
                <Text style={[styles.personName, p.removed && { textDecorationLine: "line-through", color: C.muted }]}>
                  {p.name}
                  {p.host ? " (host)" : ""}
                  {p.key === v.turn && open ? " · playing" : ""}
                </Text>
                <Text style={styles.itemSub}>{c ? `${c.changes} change${c.changes === 1 ? "" : "s"}` : "no changes yet"}</Text>
                {v.youAreHost && !p.host && !p.removed ? <Pressable onPress={run(() => remove({ sessionId, key: p.key }))} accessibilityRole="button" accessibilityLabel={`Remove ${p.name}`}><Text style={styles.remove}>Remove</Text></Pressable> : null}
                {v.youAreHost && open && !p.removed && p.key !== v.turn ? <Pressable onPress={run(() => pass({ sessionId, to: p.key }))} accessibilityRole="button" accessibilityLabel={`Give the turn to ${p.name}`}><Text style={styles.give}>Give turn</Text></Pressable> : null}
              </View>
            );
          })}
          {v.youAreHost && open ? (
            <View style={styles.row}>
              <PrimaryButton secondary label="Invite someone" onPress={run(async () => sendInvite((await invite({ sessionId, label: "invite" })).url, v.title, "session"))} />
              <PrimaryButton secondary label="End session" onPress={run(() => end({ sessionId }))} />
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={[styles.canvas, !canPlay && { opacity: 0.92 }]}>
        <Canvas recipe={recipe} brush={brush} enabled={canPlay} onOp={(op: Op) => sync.apply(op)} />
        {sync.state !== "idle" ? <Text style={styles.syncing}>{sync.state === "retrying" ? "Reconnecting…" : "Sending…"}</Text> : null}
      </View>
      {canPlay ? (
        <View style={styles.brushes}>
          {BRUSHES.map((b) => (
            <Tool key={b.id} label={b.label} icon={ICONS[b.id]} on={brush === b.id} onPress={() => setBrush(b.id)} />
          ))}
        </View>
      ) : null}
      <View style={styles.bottom}>
        {canPlay ? <IconButton label="Undo my last change" path={ICONS.undo} onPress={() => sync.undo()} filled /> : null}
        {canPlay ? <PrimaryButton label="Pass the turn" onPress={run(() => pass({ sessionId }))} /> : null}
        {!canPlay && open ? <Text style={styles.waiting}>Watching {v.turnName} play. It updates as they go.</Text> : null}
        {me.member ? (
          <PrimaryButton
            secondary
            label="Save a copy"
            onPress={run(async () => {
              const r = sync.recipe();
              const saved = await save({ clientId: newKey(), title: `${v.title} (together)`, recipe: JSON.stringify(r), note: `Made together with ${people.map((p) => p.name).join(", ")}`.slice(0, 120), contributors: people.map((p) => ({ id: p.id, name: p.name })) });
              setMessage(`Saved to My Creations (version ${saved.version}).`);
            })}
          />
        ) : null}
      </View>
      {message ? (
        <Pressable onPress={() => setMessage(null)} style={styles.message}>
          <Text style={styles.messageText}>{message}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Gone({ message }: { message: string }) {
  return (
    <View style={styles.fill}>
      <Header title="Together" />
      <Screen>
        <Note tone="bad">{/forbidden|removed|not found|no such|authenticat|sign in/i.test(message) ? "You can't open this session any more (it may have ended, or the host removed you)." : message}</Note>
      </Screen>
    </View>
  );
}

export function ChallengeScreen({ challengeId }: { challengeId: string }) {
  const { width } = useWindowDimensions();
  const nav = useNav();
  const view = useQueryState(api.challenges.get, { challengeId });
  const submit = useMutation(api.challenges.submit);
  const advance = useMutation(api.challenges.advance);
  const vote = useMutation(api.challenges.vote);
  const invite = useMutation(api.challenges.invite);
  const [entry, setEntry] = useState<Recipe | null>(null);
  const [brush, setBrush] = useState<Brush>("push");
  const [message, setMessage] = useState<string | null>(null);
  const v = view.data;
  useEffect(() => {
    if (v && !entry) {
      const mine = v.entries.find((e) => e.mine);
      setEntry(JSON.parse(mine?.recipe ?? v.start) as Recipe);
    }
  }, [v?.id]);
  if (view.error) return <Gone message={view.error.message} />;
  if (!v || !entry) return <View style={styles.fill}><Header title="Challenge" /><ActivityIndicator style={{ marginTop: 40 }} /></View>;
  const run = (work: () => Promise<unknown>) => () => void work().catch((e) => setMessage(describe(e)));
  const card = Math.floor((width - 16 * 2 - 12) / 2);
  const mine = v.entries.find((e) => e.mine);

  if (v.status === "open")
    return (
      <View style={styles.fill}>
        <Header title={v.title} subtitle={`${v.hostName}'s challenge · ${v.entryCount} entr${v.entryCount === 1 ? "y" : "ies"} so far`} />
        <View style={styles.canvas}>
          <Canvas recipe={entry} brush={brush} onOp={(op) => setEntry({ ...entry, ops: [...entry.ops, op] })} />
        </View>
        <View style={styles.brushes}>
          {BRUSHES.map((b) => (
            <Tool key={b.id} label={b.label} icon={ICONS[b.id]} on={brush === b.id} onPress={() => setBrush(b.id)} />
          ))}
        </View>
        <View style={styles.bottom}>
          <IconButton label="Undo" path={ICONS.undo} disabled={!entry.ops.length} onPress={() => setEntry({ ...entry, ops: entry.ops.slice(0, -1) })} filled />
          <PrimaryButton label={mine ? "Update my entry" : "Submit my entry"} onPress={run(async () => (await submit({ challengeId, recipe: JSON.stringify(entry) }), setMessage("Entry in. You can still change it until voting opens.")))} />
        </View>
        {v.youAreHost ? (
          <View style={[styles.bottom, { paddingTop: 0 }]}>
            <PrimaryButton secondary label="Invite" onPress={run(async () => sendInvite((await invite({ challengeId })).url, v.title, "challenge"))} />
            <PrimaryButton secondary label="Open voting" onPress={run(() => advance({ challengeId }))} />
          </View>
        ) : null}
        {message ? (
          <Pressable onPress={() => setMessage(null)} style={styles.message}>
            <Text style={styles.messageText}>{message}</Text>
          </Pressable>
        ) : null}
      </View>
    );

  return (
    <View style={styles.fill}>
      <Header title={v.title} subtitle={v.status === "voting" ? "Vote for your favourite (not your own)" : "Results"} />
      <Screen footer={v.youAreHost && v.status === "voting" ? <PrimaryButton label="Close and show results" onPress={run(() => advance({ challengeId }))} /> : undefined}>
        <View style={styles.grid}>
          {v.entries.map((e, i) => (
            <View key={e.id} style={{ width: card }}>
              <PatternThumb recipe={e.recipe} width={card} height={card * 1.2} />
              <Text style={styles.itemTitle} numberOfLines={1}>
                {v.status === "closed" ? `${i + 1}. ` : ""}
                {e.name}
                {e.mine ? " (you)" : ""}
              </Text>
              {v.status === "closed" ? <Text style={styles.itemSub}>{e.votes} vote{e.votes === 1 ? "" : "s"}</Text> : null}
              {v.status === "voting" && !e.mine ? (
                <Pressable onPress={run(() => vote({ challengeId, entryId: e.id }))} style={[styles.vote, v.yourVote === e.id && styles.voteOn]} accessibilityRole="button" accessibilityState={{ selected: v.yourVote === e.id }} accessibilityLabel={`Vote for ${e.name}`}>
                  <Text style={[styles.voteText, v.yourVote === e.id && { color: "#fff" }]}>{v.yourVote === e.id ? "Your vote" : "Vote"}</Text>
                </Pressable>
              ) : null}
              {v.status === "closed" ? (
                <Pressable onPress={() => (replace(JSON.parse(e.recipe) as Recipe, { title: `After ${e.name}`, origin: `${e.name}'s entry in “${v.title}”` }), nav.open({ name: "tabs" }))} accessibilityRole="button">
                  <Text style={styles.give}>Play with it</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
        {v.entries.length === 0 ? <Note>No entries.</Note> : null}
        {message ? <Note tone="bad">{message}</Note> : null}
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: C.paper },
  body: { fontSize: 15, color: C.ink, lineHeight: 21, marginBottom: 10 },
  row: { flexDirection: "row", gap: 10, marginBottom: 10 },
  item: { flexDirection: "row", gap: 12, alignItems: "center", backgroundColor: C.card, borderRadius: 12, padding: 8, marginBottom: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  itemTitle: { fontSize: 15, fontWeight: "700", color: C.ink, marginTop: 4 },
  itemSub: { fontSize: 12, color: C.muted, marginTop: 1 },
  input: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: C.ink, marginBottom: 8 },
  canvas: { flex: 1, marginHorizontal: 10, marginTop: 8, borderRadius: 18, overflow: "hidden", backgroundColor: "#ddd" },
  syncing: { position: "absolute", top: 8, right: 10, fontSize: 12, color: "#fff", backgroundColor: "rgba(24,22,28,0.7)", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, overflow: "hidden" },
  brushes: { flexDirection: "row", justifyContent: "space-around", paddingTop: 6 },
  bottom: { flexDirection: "row", gap: 10, alignItems: "center", paddingHorizontal: 12, paddingVertical: 10 },
  waiting: { flex: 1, color: C.muted, fontSize: 14 },
  people: { backgroundColor: C.card, marginHorizontal: 10, marginTop: 8, borderRadius: 14, padding: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  person: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6, flexWrap: "wrap" },
  personName: { fontSize: 15, fontWeight: "600", color: C.ink },
  remove: { color: C.bad, fontWeight: "700", fontSize: 13 },
  give: { color: C.accent, fontWeight: "700", fontSize: 13, marginTop: 4 },
  message: { position: "absolute", left: 16, right: 16, bottom: 90, backgroundColor: "rgba(24,22,28,0.9)", borderRadius: 14, padding: 12 },
  messageText: { color: "#fff", fontSize: 14, textAlign: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  vote: { marginTop: 6, paddingVertical: 8, borderRadius: 12, borderWidth: 1.5, borderColor: C.accent, alignItems: "center" },
  voteOn: { backgroundColor: C.accent },
  voteText: { color: C.accent, fontWeight: "700" },
});
