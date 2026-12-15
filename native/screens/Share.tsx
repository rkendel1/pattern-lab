/**
 * Showing and sharing a pattern.
 *
 *  - A picture, made on the phone (shared/play/picture.ts): works with no account and no connection.
 *  - A link to it: a saved creation made reachable by its share code (feltkit/creations.ts share). Private until the
 *    owner chooses; "Public" also lists it in Explore; remixing is a separate permission. Making it private again
 *    retires the code, so old links stop working.
 *  - Exports at exact sizes (wallpapers, posts, high resolution, a seamless tile when it truly repeats), rendered by
 *    the server (feltkit/exports.ts).
 */
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Share as RNShare, StyleSheet, Text, TextInput, View } from "react-native";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useAction, useFeltKit, useMutation, useQueryState } from "@feltdb/feltkit/native";
import { api } from "../../feltkit/_generated/api";
import { tileable } from "../../shared/engine/recipe";
import { EXPORTS } from "../../shared/exports";
import { picture } from "../../shared/play/picture";
import { useMe } from "../account";
import { useNav } from "../nav";
import { PatternThumb } from "../PatternView";
import { isDirty, rename, useDraft } from "../state";
import { C } from "../theme";
import { Chip, Header, Note, PrimaryButton, Screen, Section, describe } from "../ui";

export const linkFor = (code: string) => `patternlab://open/${code}`;

async function shareBytes(bytes: Uint8Array, name: string) {
  const f = new File(Paths.cache, name);
  if (f.exists) f.delete();
  f.create();
  await f.write(bytes);
  await Sharing.shareAsync(f.uri, { mimeType: "image/png", dialogTitle: "Share your pattern", UTI: "public.png" });
}

const fileName = (title: string, what: string) => `${title.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "pattern"}-${what}.png`;

export function ShareScreen() {
  const d = useDraft();
  const me = useMe();
  const nav = useNav();
  const [title, setTitle] = useState(d.title);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const summary = useQueryState(api.creations.get, d.creationId && me.member ? { id: d.creationId } : "skip");
  const setShare = useMutation(api.creations.share);
  const render = useAction(api.exports.render);
  const client = useFeltKit();
  const canTile = useMemo(() => {
    try {
      return !!tileable(d.recipe);
    } catch {
      return false;
    }
  }, [d.recipe]);
  const s = summary.data;

  const run = (label: string, work: () => Promise<void>) => async () => {
    setBusy(label);
    setMessage(null);
    try {
      await work();
    } catch (e) {
      setMessage(describe(e));
    } finally {
      setBusy(null);
    }
  };

  const sendPicture = run("Drawing your picture…", async () => {
    // Give the spinner a frame to appear: drawing takes a moment on a phone.
    await new Promise((r) => setTimeout(r, 30));
    await shareBytes(picture(d.recipe, 1080, 1350), fileName(d.title, "1080x1350"));
  });

  const visibility = (v: "private" | "link" | "public", allowRemix: boolean) =>
    run("Updating…", async () => {
      await setShare({ id: d.creationId!, visibility: v, allowRemix });
    })();

  const sendLink = run("Opening…", async () => {
    if (!s?.shareCode) return;
    await RNShare.share({ message: `“${s.title}”, a pattern I made in Pattern Lab: ${linkFor(s.shareCode)}\n(or open Pattern Lab → Shared → Open a shared pattern, and enter ${s.shareCode})` });
  });

  const exportAs = (kind: (typeof EXPORTS)[number]) =>
    run(`Rendering ${kind.label.toLowerCase()}…`, async () => {
      const r = await render.run({ recipe: JSON.stringify(d.recipe), kind: kind.id, title: d.title });
      // A file link from the instance may be a path on it.
      const res = await fetch(/^https?:/.test(r.url) ? r.url : `${client.url.replace(/\/$/, "")}${r.url}`);
      if (!res.ok) throw new Error(`The download failed (${res.status}). Try again.`);
      await shareBytes(new Uint8Array(await res.arrayBuffer()), fileName(d.title, `${kind.id}-${r.widthPx}x${r.heightPx}`));
    })();

  return (
    <View style={styles.fill}>
      <Header title="Share" subtitle={d.title} />
      <Screen>
        <View style={styles.head}>
          <PatternThumb recipe={d.recipe} width={96} height={120} />
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Name</Text>
            <TextInput style={styles.input} value={title} onChangeText={setTitle} onBlur={() => rename(title)} onSubmitEditing={() => rename(title)} returnKeyType="done" accessibilityLabel="Name" maxLength={120} />
          </View>
        </View>

        <Section title="Show someone">
          <PrimaryButton label="Send a picture" disabled={!!busy} onPress={() => void sendPicture()} />
          <Note>A 1080 × 1350 picture, made on this phone. No account needed.</Note>
        </Section>

        <Section title="Share a link">
          {!me.member ? (
            <>
              <Note>Sign in and save it to share a link others can open and remix.</Note>
              <PrimaryButton secondary label="Sign in" onPress={() => nav.push({ name: "account" })} />
            </>
          ) : !d.creationId ? (
            <Note>Save it first (the save button on Play), then come back to share a link.</Note>
          ) : s ? (
            <>
              <View style={styles.chips}>
                <Chip label="Private" selected={s.visibility === "private"} onPress={() => void visibility("private", false)} />
                <Chip label="Anyone with the link" selected={s.visibility === "link"} onPress={() => void visibility("link", s.allowRemix)} />
                <Chip label="Public in Explore" selected={s.visibility === "public"} onPress={() => void visibility("public", s.allowRemix)} />
              </View>
              {s.visibility !== "private" ? (
                <>
                  <Pressable onPress={() => void visibility(s.visibility, !s.allowRemix)} style={styles.toggle} accessibilityRole="switch" accessibilityState={{ checked: s.allowRemix }}>
                    <View style={[styles.box, s.allowRemix && styles.boxOn]} />
                    <Text style={styles.toggleText}>Let people remix it (they get their own copy; yours never changes)</Text>
                  </Pressable>
                  <PrimaryButton label="Send the link" disabled={!!busy || !s.shareCode} onPress={() => void sendLink()} />
                  {s.shareCode ? <Text style={styles.code} selectable>Code: {s.shareCode}</Text> : null}
                  <Note>People with the link see this pattern only: never your other creations or your account. {isDirty(d) ? "They see the last saved version." : ""}</Note>
                </>
              ) : (
                <Note>Only you can see it.</Note>
              )}
            </>
          ) : (
            <ActivityIndicator />
          )}
        </Section>

        <Section title="Download">
          {me.member ? (
            EXPORTS.filter((e) => e.id !== "tile" || canTile).map((e) => (
              <Pressable key={e.id} onPress={() => exportAs(e)} disabled={!!busy} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]} accessibilityRole="button" accessibilityLabel={`Download ${e.label}`}>
                <Text style={styles.rowTitle}>{e.label}</Text>
                <Text style={styles.rowSub}>{e.detail}</Text>
              </Pressable>
            ))
          ) : (
            <Note>Sign in for high-resolution files, wallpapers and seamless tiles.</Note>
          )}
          {me.member && !canTile ? <Note>A seamless tile is offered only for patterns that truly repeat (and aren't mirrored).</Note> : null}
        </Section>
        {busy ? (
          <View style={styles.busy}>
            <ActivityIndicator color={C.accent} />
            <Text style={styles.rowSub}>{busy}</Text>
          </View>
        ) : null}
        {message ? <Note tone="bad">{message}</Note> : null}
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { flexDirection: "row", gap: 14, marginBottom: 18, alignItems: "center" },
  label: { fontSize: 12, color: C.muted, fontWeight: "700", marginBottom: 4 },
  input: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, color: C.ink },
  chips: { flexDirection: "row", flexWrap: "wrap" },
  toggle: { flexDirection: "row", gap: 10, alignItems: "center", marginBottom: 12 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: C.accent },
  boxOn: { backgroundColor: C.accent },
  toggleText: { flex: 1, color: C.ink, fontSize: 14 },
  code: { fontSize: 12, color: C.muted, marginTop: 8, fontFamily: "Menlo" },
  row: { backgroundColor: C.card, borderRadius: 12, padding: 12, marginBottom: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  rowTitle: { fontSize: 16, fontWeight: "600", color: C.ink },
  rowSub: { fontSize: 13, color: C.muted, marginTop: 2 },
  busy: { flexDirection: "row", gap: 10, alignItems: "center", marginTop: 8 },
});
