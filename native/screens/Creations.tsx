/**
 * My Creations: what is saved to the account (with versions, sharing, remix lineage) and what is kept on this phone
 * (every pattern moved on from: nothing good is lost). Plus a creation's own page, and opening one someone shared.
 */
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useMutation, useQueryState } from "@feltdb/feltkit/native";
import { api } from "../../feltkit/_generated/api";
import { GENERATORS } from "../../shared/engine/families/index";
import type { Family } from "../../shared/engine/types";
import { useMe } from "../account";
import { useNav } from "../nav";
import { PatternThumb } from "../PatternView";
import { newKey, openSaved, reopenDiscovery, useDiscoveries } from "../state";
import { C } from "../theme";
import { Header, Note, PrimaryButton, Screen, Section, describe } from "../ui";

export function CreationsTab({ onPlay }: { onPlay(): void }) {
  const me = useMe();
  const nav = useNav();
  const { width } = useWindowDimensions();
  const list = useQueryState(api.creations.list, me.member ? {} : "skip");
  const discoveries = useDiscoveries();
  const card = Math.floor((width - 16 * 2 - 12 * 2) / 3);
  return (
    <View style={styles.fill}>
      <Header title="My Creations" right={<Pressable onPress={() => nav.push({ name: "account" })} style={styles.account} accessibilityRole="button"><Text style={styles.accountText}>{me.member ? "Account" : "Sign in"}</Text></Pressable>} />
      <Screen>
        <Section title="Saved">
          {!me.member ? (
            <>
              <Note>Sign in to save creations with their versions, share links and remixes, and to play together.</Note>
              <View style={{ marginTop: 8, flexDirection: "row" }}>
                <PrimaryButton secondary label="Sign in" onPress={() => nav.push({ name: "account" })} />
              </View>
            </>
          ) : list.data === undefined ? (
            <ActivityIndicator />
          ) : list.data.length === 0 ? (
            <Note>Nothing saved yet. Tap the save button on Play.</Note>
          ) : (
            list.data.map((c) => (
              <Pressable key={c.id} onPress={() => nav.push({ name: "creation", id: c.id })} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={c.title}>
                <PatternThumb recipe={c.recipe} width={72} height={72} radius={10} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.title} numberOfLines={1}>
                    {c.title}
                  </Text>
                  <Text style={styles.sub} numberOfLines={2}>
                    {GENERATORS[c.family as Family]?.family ?? c.family} · {c.versions} version{c.versions === 1 ? "" : "s"} · {c.visibility === "private" ? "private" : c.visibility === "link" ? "shared by link" : "public"}
                    {c.remixOf ? ` · remix of ${c.remixOf.ownerName}'s ${c.remixOf.title}` : ""}
                    {c.contributors.length ? ` · with ${c.contributors.map((x) => x.name).join(", ")}` : ""}
                  </Text>
                </View>
              </Pressable>
            ))
          )}
        </Section>
        <Section title="On this phone">
          {discoveries.length === 0 ? <Note>Every pattern you move on from (Surprise me, Another…) is kept here, so a good one is never lost.</Note> : null}
          <View style={styles.grid}>
            {discoveries.map((x) => (
              <Pressable key={x.key} onPress={() => (reopenDiscovery(x.key), onPlay())} accessibilityRole="button" accessibilityLabel={`Play ${x.title}`}>
                <PatternThumb recipe={x.recipe} width={card} height={card} radius={10} />
                <Text style={styles.small} numberOfLines={1}>
                  {x.title}
                </Text>
              </Pressable>
            ))}
          </View>
        </Section>
      </Screen>
    </View>
  );
}

export function CreationScreen({ id, onPlay }: { id: string; onPlay(): void }) {
  const nav = useNav();
  const { width } = useWindowDimensions();
  const c = useQueryState(api.creations.get, { id });
  const duplicate = useMutation(api.creations.duplicate);
  const remove = useMutation(api.creations.remove);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const s = c.data;
  if (!s) return <View style={styles.fill}><Header title="Creation" />{c.error ? <Note tone="bad">{c.error.message}</Note> : <ActivityIndicator style={{ marginTop: 40 }} />}</View>;
  const open = () => (openSaved({ id: s.id, clientId: s.clientId, title: s.title, recipe: s.recipe, version: s.head }, s.remixOf ? `Remix of ${s.remixOf.ownerName}'s ${s.remixOf.title}` : null), onPlay());
  return (
    <View style={styles.fill}>
      <Header title={s.title} subtitle={`Version ${s.head} of ${s.versions}`} />
      <Screen footer={<PrimaryButton label="Play with it" onPress={open} />}>
        <View style={{ alignItems: "center", marginBottom: 14 }}>
          <PatternThumb recipe={s.recipe} width={width - 64} height={(width - 64) * 1.25} radius={16} />
        </View>
        {s.remixOf ? <Note>Remix of {s.remixOf.ownerName}'s “{s.remixOf.title}” (their version {s.remixOf.version}).</Note> : null}
        {s.contributors.length ? <Note>Made together with {s.contributors.map((x) => x.name).join(", ")}.</Note> : null}
        <View style={styles.actions}>
          <PrimaryButton secondary label="History" onPress={() => (open(), nav.push({ name: "history" }))} />
          <PrimaryButton secondary label="Share" onPress={() => (open(), nav.push({ name: "share" }))} />
        </View>
        <View style={styles.actions}>
          <PrimaryButton secondary label="Duplicate" onPress={() => void duplicate({ id: s.id, clientId: newKey() }).then((r) => nav.push({ name: "creation", id: r.id })).catch((e) => setError(describe(e)))} />
          <PrimaryButton secondary label={confirm ? "Tap again to delete" : "Delete"} onPress={() => (confirm ? void remove({ id: s.id }).then(() => nav.back()).catch((e) => setError(describe(e))) : setConfirm(true))} />
        </View>
        {error ? <Note tone="bad">{error}</Note> : null}
      </Screen>
    </View>
  );
}

/** A pattern someone shared (by its code): look at it, and remix it into your own creations if they allow it. */
export function OpenSharedScreen({ code }: { code: string }) {
  const me = useMe();
  const nav = useNav();
  const { width } = useWindowDimensions();
  const shared = useQueryState(api.creations.open, me.member ? { code } : "skip");
  const remix = useMutation(api.creations.remix);
  const [error, setError] = useState<string | null>(null);
  const s = shared.data;
  return (
    <View style={styles.fill}>
      <Header title={s ? s.title : "Shared pattern"} subtitle={s ? `by ${s.ownerName}` : undefined} />
      <Screen>
        {!me.member ? (
          <>
            <Note>Sign in to open patterns people share with you.</Note>
            <View style={{ marginTop: 8, flexDirection: "row" }}>
              <PrimaryButton label="Sign in" onPress={() => nav.push({ name: "account" })} />
            </View>
          </>
        ) : shared.error ? (
          <Note tone="bad">{shared.error.message}</Note>
        ) : !s ? (
          <ActivityIndicator />
        ) : (
          <>
            <View style={{ alignItems: "center", marginBottom: 14 }}>
              <PatternThumb recipe={s.recipe} width={width - 64} height={(width - 64) * 1.25} radius={16} />
            </View>
            {s.remixOf ? <Note>A remix of {s.remixOf.ownerName}'s “{s.remixOf.title}”.</Note> : null}
            {s.allowRemix ? (
              <PrimaryButton
                label="Remix it"
                onPress={() =>
                  void remix({ code, clientId: newKey() })
                    .then((r) => nav.push({ name: "creation", id: r.id }))
                    .catch((e) => setError(describe(e)))
                }
              />
            ) : (
              <Note>{s.ownerName} shared this to look at, not to remix.</Note>
            )}
            {error ? <Note tone="bad">{error}</Note> : null}
          </>
        )}
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  account: { paddingHorizontal: 10, height: 44, justifyContent: "center" },
  accountText: { color: C.accent, fontWeight: "700", fontSize: 15 },
  row: { flexDirection: "row", gap: 12, alignItems: "center", backgroundColor: C.card, borderRadius: 14, padding: 8, marginBottom: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  title: { fontSize: 16, fontWeight: "700", color: C.ink },
  sub: { fontSize: 12, color: C.muted, marginTop: 2 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  small: { fontSize: 12, color: C.ink, marginTop: 4, maxWidth: 110 },
  actions: { flexDirection: "row", gap: 10, marginTop: 10 },
});

