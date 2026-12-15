/**
 * Who is using the app. Playing needs nothing; keeping creations in an account, sharing, remixing and playing
 * together need a FeltKit account (auth.accounts in feltkit/app.ts). Someone who opened a session or challenge link
 * is a guest: they reach only that one session or challenge, never anyone's creations.
 */
import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { useSession } from "@feltdb/feltkit/native";
import { useNav } from "./nav";
import { C } from "./theme";
import { Header, Note, PrimaryButton, Screen, Section, describe } from "./ui";

export interface Me {
  ready: boolean;
  member: boolean;
  guest: { collection: string; id: string } | null;
  name: string | null;
}

export function useMe(): Me {
  const { session } = useSession();
  const p = session?.principal ?? null;
  return {
    ready: session !== undefined,
    member: !!p && p.roles.includes("member"),
    guest: p?.guest ? p.guest.resource : null,
    name: p ? (p.displayName ?? p.id) : null,
  };
}

/** Run `then` if signed in, otherwise open the sign-in screen first. */
export function useNeedsAccount() {
  const me = useMe();
  const nav = useNav();
  return (then: () => void) => (me.member ? then() : nav.push({ name: "account" }));
}

export function AccountScreen() {
  const { session, signInAsDevUser, signIn, signUp, signOut } = useSession();
  const me = useMe();
  const nav = useNav();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = (work: () => Promise<void>, done = true) => async () => {
    setBusy(true);
    setError(null);
    try {
      await work();
      if (done) nav.back();
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  };
  const needFields = (work: () => Promise<void>) => async () => {
    if (!email.trim() || !password) throw new Error("Enter your e-mail and a password first.");
    await work();
  };
  return (
    <View style={styles.fill}>
      <Header title={me.member ? "Your account" : "Sign in"} />
      <Screen>
        {me.member ? (
          <Section title="Signed in">
            <Text style={styles.body}>You are signed in as {me.name}.</Text>
            <PrimaryButton secondary label="Sign out" disabled={busy} onPress={attempt(signOut)} />
          </Section>
        ) : (
          <>
            <Text style={styles.lead}>Keep your patterns, share them, remix others' and play together.</Text>
            <Note>Playing never needs an account: everything you make is kept on this phone too.</Note>
            {(session?.devUsers ?? []).length ? (
              <Section title="Development users">
                {session!.devUsers.map((u) => (
                  <View key={u.id} style={{ marginBottom: 8 }}>
                    <PrimaryButton secondary label={`Continue as ${u.name}`} disabled={busy} onPress={attempt(() => signInAsDevUser(u.id))} />
                  </View>
                ))}
              </Section>
            ) : null}
            {session?.accounts ? (
              <Section title="Your account">
                <TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="E-mail" placeholderTextColor={C.muted} autoCapitalize="none" autoCorrect={false} autoComplete="email" keyboardType="email-address" accessibilityLabel="E-mail" />
                <TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="Password" placeholderTextColor={C.muted} secureTextEntry autoComplete="password" accessibilityLabel="Password" />
                <View style={styles.row}>
                  <PrimaryButton label="Sign in" disabled={busy} onPress={attempt(needFields(() => signIn({ email: email.trim(), password })))} />
                </View>
                {session.accounts.signUp ? (
                  <>
                    <TextInput style={[styles.input, { marginTop: 14 }]} value={name} onChangeText={setName} placeholder="Your name (shown to people you play with)" placeholderTextColor={C.muted} accessibilityLabel="Your name" />
                    <View style={styles.row}>
                      <PrimaryButton secondary label="Create an account" disabled={busy} onPress={attempt(needFields(() => signUp({ email: email.trim(), password, name: name.trim() || undefined })))} />
                    </View>
                  </>
                ) : null}
              </Section>
            ) : null}
          </>
        )}
        {error ? <Note tone="bad">{error}</Note> : null}
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  lead: { fontSize: 17, color: C.ink, lineHeight: 24, marginBottom: 6 },
  body: { fontSize: 15, color: C.ink, marginBottom: 12 },
  input: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: C.ink, marginBottom: 8 },
  row: { flexDirection: "row", marginTop: 4 },
});
