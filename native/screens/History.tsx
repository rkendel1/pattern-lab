/**
 * Exploring around a pattern: variations of it, every step taken (go back to any of them; later steps are kept for
 * redo), the saved versions as a tree (open one to branch from it), and comparing two side by side.
 */
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useQueryState } from "@feltdb/feltkit/native";
import { api } from "../../feltkit/_generated/api";
import { freshSeed } from "../../shared/engine/rng";
import { variations } from "../../shared/engine/surprise";
import type { Recipe } from "../../shared/engine/types";
import { describeOp } from "../../shared/play/describe";
import { useMe } from "../account";
import { useNav } from "../nav";
import { PatternThumb } from "../PatternView";
import { goToStep, openSaved, replace, useDraft } from "../state";
import { C } from "../theme";
import { Header, Note, PrimaryButton, Screen, Section } from "../ui";

export function VariationsScreen() {
  const d = useDraft();
  const nav = useNav();
  const { width } = useWindowDimensions();
  const [seed, setSeed] = useState(() => freshSeed());
  const list = useMemo(() => variations(d.recipe, seed, 6), [d.recipe, seed]);
  const side = Math.floor((width - 16 * 2 - 12) / 2);
  return (
    <View style={styles.fill}>
      <Header title="Variations" subtitle={`Of ${d.title}`} />
      <Screen footer={<PrimaryButton label="Show me more" onPress={() => setSeed(freshSeed())} />}>
        <Note>Tap one to keep playing with it. The pattern you have now stays in your discoveries.</Note>
        <View style={styles.grid}>
          {list.map((r, i) => (
            <Pressable key={`${seed}-${i}`} onPress={() => (replace(r, { title: `${d.title} · variation`, origin: `Variation of ${d.title}` }), nav.back())} accessibilityRole="button" accessibilityLabel={`Variation ${i + 1}`} style={({ pressed }) => pressed && { opacity: 0.7 }}>
              <PatternThumb recipe={r} width={side} height={side} />
            </Pressable>
          ))}
        </View>
      </Screen>
    </View>
  );
}

export function HistoryScreen() {
  const d = useDraft();
  const me = useMe();
  const nav = useNav();
  const steps = [...d.recipe.ops, ...d.redo];
  const at = d.recipe.ops.length;
  const versions = useQueryState(api.creations.history, d.creationId && me.member ? { id: d.creationId } : "skip");
  const tree = useMemo(() => orderTree(versions.data ?? []), [versions.data]);
  const base: Recipe = { ...d.recipe, ops: [] };
  return (
    <View style={styles.fill}>
      <Header title="History" subtitle={d.title} />
      <Screen>
        {d.origin ? <Note>{d.origin}</Note> : null}
        <Section title="Steps">
          <Step label="As generated" on={at === 0} recipe={base} onPress={() => goToStep(0)} />
          {steps.map((op, i) => (
            <Step key={i} label={describeOp(op)} on={at === i + 1} later={i + 1 > at} recipe={{ ...d.recipe, ops: steps.slice(0, i + 1) }} onPress={() => goToStep(i + 1)} />
          ))}
          <Note>Tap a step to go back to it. Steps after it stay, greyed, until you change something.</Note>
        </Section>
        {d.creationId && me.member ? (
          <Section title="Saved versions">
            {tree.map(({ v, depth }) => (
              <View key={v.n} style={[styles.version, { marginLeft: depth * 18 }, v.n === d.parent && styles.versionOn]}>
                <PatternThumb recipe={v.recipe} width={64} height={64} radius={8} />
                <View style={styles.versionText}>
                  <Text style={styles.versionTitle}>
                    Version {v.n}
                    {v.parent ? <Text style={styles.muted}> · from {v.parent}</Text> : null}
                  </Text>
                  {v.note ? <Text style={styles.muted}>{v.note}</Text> : null}
                  <Text style={styles.muted}>{new Date(v.createdAt).toLocaleString()}</Text>
                  <View style={styles.row}>
                    <Small label="Open" onPress={() => (openSaved({ id: d.creationId!, clientId: d.key, title: d.title, recipe: v.recipe, version: v.n }), nav.back())} />
                    <Small label="Compare" onPress={() => nav.push({ name: "compare", title: `Version ${v.n}`, recipe: v.recipe })} />
                  </View>
                </View>
              </View>
            ))}
            <Note>Opening an earlier version and saving makes a new branch from it. Nothing is overwritten.</Note>
          </Section>
        ) : (
          <Note>Save to keep versions you can go back to, compare and branch from.</Note>
        )}
      </Screen>
    </View>
  );
}

function Step({ label, on, later, recipe, onPress }: { label: string; on: boolean; later?: boolean; recipe: Recipe; onPress(): void }) {
  return (
    <Pressable onPress={onPress} style={[styles.step, on && styles.stepOn, later && { opacity: 0.45 }]} accessibilityRole="button" accessibilityState={{ selected: on }}>
      <PatternThumb recipe={recipe} width={44} height={44} radius={6} />
      <Text style={[styles.stepText, on && { fontWeight: "700", color: C.accent }]}>{label}</Text>
    </Pressable>
  );
}

function Small({ label, onPress }: { label: string; onPress(): void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.small, pressed && { opacity: 0.6 }]} accessibilityRole="button">
      <Text style={styles.smallText}>{label}</Text>
    </Pressable>
  );
}

/** Versions in tree order (each followed by its branches), with their depth. */
function orderTree<T extends { n: number; parent: number }>(vs: readonly T[]): Array<{ v: T; depth: number }> {
  const kids = new Map<number, T[]>();
  for (const v of vs) kids.set(v.parent, [...(kids.get(v.parent) ?? []), v]);
  const out: Array<{ v: T; depth: number }> = [];
  const walk = (parent: number, depth: number) => {
    for (const v of kids.get(parent) ?? []) {
      out.push({ v, depth: Math.min(depth, 5) });
      walk(v.n, depth + 1);
    }
  };
  walk(0, 0);
  return out;
}

export function CompareScreen({ title, recipe }: { title: string; recipe: string }) {
  const d = useDraft();
  const { width } = useWindowDimensions();
  const side = Math.floor((width - 16 * 2 - 10) / 2);
  return (
    <View style={styles.fill}>
      <Header title="Compare" subtitle={`${title} and now`} />
      <Screen>
        <View style={styles.compare}>
          <View>
            <PatternThumb recipe={recipe} width={side} height={side * 1.4} />
            <Text style={styles.caption}>{title}</Text>
          </View>
          <View>
            <PatternThumb recipe={d.recipe} width={side} height={side * 1.4} />
            <Text style={styles.caption}>Now</Text>
          </View>
        </View>
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 12 },
  step: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 6, paddingHorizontal: 6, borderRadius: 10 },
  stepOn: { backgroundColor: C.soft },
  stepText: { fontSize: 15, color: C.ink, flex: 1 },
  version: { flexDirection: "row", gap: 12, padding: 8, borderRadius: 12, backgroundColor: C.card, marginBottom: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  versionOn: { borderColor: C.accent, borderWidth: 2 },
  versionText: { flex: 1 },
  versionTitle: { fontSize: 15, fontWeight: "700", color: C.ink },
  muted: { fontSize: 12, color: C.muted, fontWeight: "400", marginTop: 1 },
  row: { flexDirection: "row", gap: 8, marginTop: 6 },
  small: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 14, backgroundColor: C.soft },
  smallText: { fontSize: 13, fontWeight: "700", color: C.accent },
  compare: { flexDirection: "row", gap: 10 },
  caption: { textAlign: "center", marginTop: 6, color: C.ink, fontWeight: "600" },
});
