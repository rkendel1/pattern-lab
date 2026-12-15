/**
 * Play: the pattern, full width, under the fingers. Everything else is one tap away and stays out of the way:
 * brushes under the canvas, "Surprise me" and friends at the bottom, Magic (named actions) and Tune (sliders and
 * colours) in a panel that slides over the controls, not the art.
 */
import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
// @ts-ignore FeltKit's build typecheck cannot see native.json modules; `npm run typecheck:native` checks them.
import Svg, { Path } from "react-native-svg";
import { useMutation } from "@feltdb/feltkit/native";
import { api } from "../../feltkit/_generated/api";
import { PALETTES } from "../../shared/engine/palettes";
import { effectiveBase } from "../../shared/engine/recipe";
import { freshSeed } from "../../shared/engine/rng";
import { ACTIONS, actionOp, another, randomColors, randomStructure, surprise } from "../../shared/engine/surprise";
import { FAMILIES, type Op, type ParamKey } from "../../shared/engine/types";
import { GENERATORS } from "../../shared/engine/families/index";
import { BRUSHES, type Brush } from "../../shared/play/gestures";
import { useMe } from "../account";
import { Canvas } from "../Canvas";
import { useNav } from "../nav";
import { applyOp, isDirty, keepOnPhone, markSaved, previous, redo, replace, undo, useDiscoveries, useDraft } from "../state";
import { C } from "../theme";
import { IconButton, Slider, describe, useToast } from "../ui";

export const ICONS = {
  undo: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  redo: "m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13",
  save: "M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6",
  share: "M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13",
  history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3",
  push: "M5 12h12M13 7l5 5-5 5",
  swirl: "M12 12a2 2 0 1 1 2-2 4 4 0 1 1-4-4 6 6 0 1 1-6 6",
  ripple: "M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 12m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0M12 12m-10 0a10 10 0 1 0 20 0a10 10 0 1 0-20 0",
  draw: "M4 20c4-1 5-6 8-8s6 0 8-6",
  magic: "M5 19 15 9M14 4v2M19 9h2M17.5 5.5l-1.4 1.4M12 3l.5 1.5M19.5 12l1.5.5",
  tune: "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4",
  back: "M15 5l-7 7 7 7",
  dice: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8.5 8.5h0M15.5 15.5h0M15.5 8.5h0M8.5 15.5h0M12 12h0",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
} as const;

const PARAM_LABELS: Array<{ key: ParamKey; label: string; left: string; right: string }> = [
  { key: "density", label: "Density", left: "Open", right: "Packed" },
  { key: "complexity", label: "Detail", left: "Simple", right: "Intricate" },
  { key: "variation", label: "Wildness", left: "Orderly", right: "Wild" },
  { key: "weight", label: "Weight", left: "Fine", right: "Bold" },
];

export function PlayTab() {
  const d = useDraft();
  const discoveries = useDiscoveries();
  const nav = useNav();
  const me = useMe();
  const save = useMutation(api.creations.save);
  const [brush, setBrush] = useState<Brush>("push");
  const [panel, setPanel] = useState<null | "magic" | "tune">(null);
  const [reroll, setReroll] = useState(false);
  const [played, setPlayed] = useState(d.recipe.ops.length > 0 || discoveries.length > 0);
  const [saving, setSaving] = useState(false);
  const [toast, show] = useToast();
  const eff = useMemo(() => effectiveBase(d.recipe.base, d.recipe.ops), [d.recipe]);
  const family = GENERATORS[d.recipe.base.family].family;

  const onOp = useCallback((op: Op) => {
    applyOp(op);
    setReroll(false);
  }, []);
  const doSave = async () => {
    if (!me.member) {
      // No account: kept on the phone (My Creations → On this phone); an account keeps versions and allows sharing.
      keepOnPhone();
      show("Kept on this phone");
      return;
    }
    {
      setSaving(true);
      try {
        const json = JSON.stringify(d.recipe);
        const r = await save({ clientId: d.key, title: d.title, recipe: json, ...(d.parent ? { parent: d.parent } : {}) });
        markSaved({ key: d.key, json, id: r.id, version: r.version });
        show(`Saved · version ${r.version}`);
      } catch (e) {
        show(describe(e));
      } finally {
        setSaving(false);
      }
    }
  };
  const fresh = (kind: "surprise" | "another" | "structure") => {
    const seed = freshSeed();
    if (kind === "surprise") replace(surprise(seed));
    else if (kind === "another") replace(another(d.recipe, seed), { origin: `Another like ${d.title}` });
    else replace(randomStructure(d.recipe, seed), { title: d.title, origin: `New structure of ${d.title}` });
    setPanel(null);
  };

  return (
    <View style={styles.fill}>
      <View style={styles.top}>
        <IconButton label="Undo" path={ICONS.undo} disabled={!d.recipe.ops.length} onPress={undo} />
        <IconButton label="Redo" path={ICONS.redo} disabled={!d.redo.length} onPress={redo} />
        <Pressable style={styles.titleBox} onPress={() => nav.push({ name: "history" })} accessibilityRole="button" accessibilityLabel={`${d.title}, history`}>
          <Text style={styles.title} numberOfLines={1}>
            {d.title}
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            {family} · {eff.palette.name}
            {d.recipe.ops.length ? ` · ${d.recipe.ops.length} change${d.recipe.ops.length === 1 ? "" : "s"}` : ""}
            {d.creationId ? (isDirty(d) ? " · not saved" : " · saved") : ""}
          </Text>
        </Pressable>
        <IconButton label={saving ? "Saving" : "Save"} path={ICONS.save} disabled={saving || (!!d.creationId && !isDirty(d))} onPress={() => void doSave()} />
        <IconButton label="Share" path={ICONS.share} onPress={() => nav.push({ name: "share" })} />
      </View>

      <View style={styles.canvasWrap}>
        <Canvas recipe={d.recipe} brush={brush} onOp={onOp} rerollNextTap={reroll} onFirstTouch={() => (setPlayed(true), setPanel(null))} />
        {!played ? (
          <View pointerEvents="none" style={styles.hint}>
            <Text style={styles.hintText}>Drag across the pattern</Text>
            <Text style={styles.hintSub}>Two fingers to twist · tap to recolour</Text>
          </View>
        ) : null}
        {reroll ? (
          <View pointerEvents="none" style={styles.hint}>
            <Text style={styles.hintText}>Tap the area to re-roll</Text>
          </View>
        ) : null}
        {toast}
      </View>

      <View style={styles.brushes} accessibilityRole="radiogroup">
        {BRUSHES.map((b) => (
          <Tool key={b.id} label={b.label} icon={ICONS[b.id]} on={brush === b.id} onPress={() => (setBrush(b.id), setPanel(null))} />
        ))}
        <View style={styles.divider} />
        <Tool label="Magic" icon={ICONS.magic} on={panel === "magic"} onPress={() => setPanel(panel === "magic" ? null : "magic")} />
        <Tool label="Tune" icon={ICONS.tune} on={panel === "tune"} onPress={() => setPanel(panel === "tune" ? null : "tune")} />
      </View>

      {panel ? (
        <View style={styles.panel}>
          <ScrollView contentContainerStyle={{ padding: 14 }}>
            {panel === "magic" ? (
              <>
                <View style={styles.wrap}>
                  {ACTIONS.map((a) => (
                    <Action key={a.id} label={a.label} onPress={() => onOp(actionOp(a.id, d.recipe, freshSeed()))} />
                  ))}
                  <Action label="Randomize this area" onPress={() => (setReroll(true), setPanel(null))} />
                </View>
                <Text style={styles.panelHead}>Keep part of it</Text>
                <View style={styles.wrap}>
                  <Action label="New colours, same pattern" onPress={() => onOp(randomColors(d.recipe, freshSeed()))} />
                  <Action label="Same colours, new pattern" onPress={() => fresh("another")} />
                  <Action label="New structure, keep changes" onPress={() => fresh("structure")} />
                </View>
              </>
            ) : (
              <>
                {PARAM_LABELS.map((p) => (
                  <Slider key={p.key} label={p.label} left={p.left} right={p.right} value={eff.params[p.key]} onChange={(v) => onOp({ k: "param", key: p.key, value: v })} />
                ))}
                <Text style={styles.panelHead}>Colours</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  {PALETTES.map((p) => (
                    <Pressable key={p.name} onPress={() => onOp({ k: "palette", palette: p })} style={[styles.swatch, eff.palette.name === p.name && styles.swatchOn]} accessibilityRole="button" accessibilityLabel={`Colours: ${p.name}`}>
                      <View style={[styles.swatchBg, { backgroundColor: p.bg }]}>
                        {p.inks.slice(0, 4).map((c, i) => (
                          <View key={i} style={{ flex: 1, backgroundColor: c, margin: 2, borderRadius: 3 }} />
                        ))}
                      </View>
                      <Text style={styles.swatchName} numberOfLines={1}>
                        {p.name}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
                <Text style={styles.panelHead}>Style</Text>
                <View style={styles.wrap}>
                  {FAMILIES.map((f) => (
                    <Action key={f} label={GENERATORS[f].family} on={d.recipe.base.family === f} onPress={() => (replace(surprise(freshSeed(), { family: f, palette: eff.palette })), setPanel(null))} />
                  ))}
                </View>
              </>
            )}
          </ScrollView>
        </View>
      ) : null}

      <View style={styles.bottom}>
        <IconButton label="Previous pattern" path={ICONS.back} disabled={!discoveries.length} onPress={() => (previous(), setPanel(null))} filled />
        <Pressable style={({ pressed }) => [styles.surprise, pressed && { opacity: 0.8 }]} onPress={() => fresh("surprise")} accessibilityRole="button" accessibilityLabel="Surprise me">
          <Svg width={22} height={22} viewBox="0 0 24 24">
            <Path d={ICONS.dice} stroke="#fff" strokeWidth={2.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
          <Text style={styles.surpriseText}>Surprise me</Text>
        </Pressable>
        <Pressable style={({ pressed }) => [styles.another, pressed && { opacity: 0.7 }]} onPress={() => fresh("another")} accessibilityRole="button" accessibilityLabel="Another">
          <Text style={styles.anotherText}>Another</Text>
        </Pressable>
        <IconButton label="Variations" path={ICONS.grid} onPress={() => nav.push({ name: "variations" })} filled />
      </View>
    </View>
  );
}

export function Tool({ label, icon, on, onPress }: { label: string; icon: string; on: boolean; onPress(): void }) {
  return (
    <Pressable onPress={onPress} style={[styles.tool, on && styles.toolOn]} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }}>
      <Svg width={22} height={22} viewBox="0 0 24 24">
        <Path d={icon} stroke={on ? C.accent : C.ink} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
      <Text style={[styles.toolText, on && { color: C.accent, fontWeight: "700" }]}>{label}</Text>
    </Pressable>
  );
}

function Action({ label, onPress, on }: { label: string; onPress(): void; on?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.action, on && styles.actionOn, pressed && { opacity: 0.6 }]} accessibilityRole="button">
      <Text style={[styles.actionText, on && { color: C.accentInk }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: C.paper },
  top: { flexDirection: "row", alignItems: "center", paddingHorizontal: 6, paddingTop: 4, gap: 2 },
  titleBox: { flex: 1, alignItems: "center", paddingHorizontal: 4 },
  title: { fontSize: 17, fontWeight: "700", color: C.ink },
  sub: { fontSize: 12, color: C.muted, marginTop: 1 },
  canvasWrap: { flex: 1, marginHorizontal: 10, marginTop: 6, borderRadius: 18, overflow: "hidden", backgroundColor: "#ddd" },
  hint: { position: "absolute", left: 24, right: 24, bottom: 24, backgroundColor: "rgba(24,22,28,0.78)", borderRadius: 16, paddingVertical: 12, paddingHorizontal: 16, alignItems: "center" },
  hintText: { color: "#fff", fontSize: 17, fontWeight: "700" },
  hintSub: { color: "#ddd", fontSize: 13, marginTop: 3 },
  brushes: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 8, paddingTop: 8 },
  divider: { width: StyleSheet.hairlineWidth, height: 32, backgroundColor: C.line },
  tool: { alignItems: "center", paddingVertical: 6, paddingHorizontal: 6, borderRadius: 12, minWidth: 52 },
  toolOn: { backgroundColor: C.soft },
  toolText: { fontSize: 11, color: C.ink, marginTop: 2 },
  panel: { maxHeight: 300, marginHorizontal: 10, marginTop: 8, backgroundColor: C.card, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  panelHead: { fontSize: 12, letterSpacing: 1, color: C.muted, fontWeight: "700", textTransform: "uppercase", marginTop: 10, marginBottom: 8 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  action: { paddingVertical: 9, paddingHorizontal: 13, borderRadius: 18, backgroundColor: C.soft },
  actionOn: { backgroundColor: C.accent },
  actionText: { fontSize: 14, color: C.ink, fontWeight: "600" },
  swatch: { width: 72, marginRight: 8, padding: 3, borderRadius: 10, borderWidth: 2, borderColor: "transparent" },
  swatchOn: { borderColor: C.accent },
  swatchBg: { height: 34, borderRadius: 7, flexDirection: "row", padding: 3 },
  swatchName: { fontSize: 11, color: C.ink, marginTop: 3, textAlign: "center" },
  bottom: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
  surprise: { flex: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", backgroundColor: C.accent, borderRadius: 16, paddingVertical: 14 },
  surpriseText: { color: "#fff", fontSize: 17, fontWeight: "800" },
  another: { backgroundColor: C.card, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 14, borderWidth: 1, borderColor: C.line },
  anotherText: { color: C.ink, fontSize: 15, fontWeight: "700" },
});
