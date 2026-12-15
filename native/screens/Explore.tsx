/**
 * Explore: things to start playing with. The pattern of the day, featured picks, one starter per style and palettes
 * need no server (shared/explore.ts); community patterns are what people chose to make public (feltkit/explore.ts).
 * No likes, counts or rankings: Explore is for finding something to play with, not for keeping score.
 */
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useQueryState } from "@feltdb/feltkit/native";
import { api } from "../../feltkit/_generated/api";
import { daily, featured, starters, PALETTES } from "../../shared/explore";
import { GENERATORS } from "../../shared/engine/families/index";
import { freshSeed } from "../../shared/engine/rng";
import { surprise } from "../../shared/engine/surprise";
import { FAMILIES, type Family, type Recipe } from "../../shared/engine/types";
import { useMe } from "../account";
import { useNav } from "../nav";
import { PatternThumb } from "../PatternView";
import { replace } from "../state";
import { C } from "../theme";
import { Chip, Header, Note, Screen, Section } from "../ui";

export function ExploreTab({ onPlay }: { onPlay(): void }) {
  const { width } = useWindowDimensions();
  const me = useMe();
  const nav = useNav();
  const [family, setFamily] = useState<Family | null>(null);
  const today = useMemo(() => daily(new Date()), []);
  const picks = useMemo(() => featured(), []);
  const styles0 = useMemo(() => starters(), []);
  const community = useQueryState(api.explore.community, me.member ? (family ? { family } : {}) : "skip");
  const play = (recipe: Recipe, title: string, origin: string | null = null) => {
    replace(recipe, { title, origin });
    onPlay();
  };
  const card = Math.floor((width - 16 * 2 - 12) / 2);

  return (
    <View style={styles.fill}>
      <Header title="Explore" />
      <Screen>
        <Pressable onPress={() => play(today.recipe, today.title)} style={({ pressed }) => [styles.hero, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel="Play the pattern of the day">
          <PatternThumb recipe={today.recipe} width={width - 32} height={Math.round((width - 32) * 0.62)} radius={16} />
          <View style={styles.heroLabel}>
            <Text style={styles.heroTitle}>Pattern of the day</Text>
            <Text style={styles.heroSub}>The same for everyone today. Make it yours.</Text>
          </View>
        </Pressable>

        <Section title="Featured">
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {picks.map((p) => (
              <Pressable key={p.id} onPress={() => play(p.recipe, p.title)} style={styles.h} accessibilityRole="button" accessibilityLabel={`Play ${p.title}`}>
                <PatternThumb recipe={p.recipe} width={130} height={160} />
                <Text style={styles.caption} numberOfLines={1}>
                  {p.title}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </Section>

        <Section title="Styles">
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {styles0.map((p) => (
              <Pressable key={p.id} onPress={() => play(surprise(freshSeed(), { family: p.recipe.base.family }), p.title)} style={styles.h} accessibilityRole="button" accessibilityLabel={`A new ${p.title} pattern`}>
                <PatternThumb recipe={p.recipe} width={110} height={110} />
                <Text style={styles.caption}>{p.title}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </Section>

        <Section title="Palettes">
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {PALETTES.map((p) => (
              <Pressable key={p.name} onPress={() => play(surprise(freshSeed(), { palette: p }), p.name)} style={styles.palette} accessibilityRole="button" accessibilityLabel={`A new pattern in ${p.name}`}>
                <View style={[styles.paletteBg, { backgroundColor: p.bg }]}>
                  {p.inks.map((c, i) => (
                    <View key={i} style={{ flex: 1, backgroundColor: c, borderRadius: 4, margin: 2 }} />
                  ))}
                </View>
                <Text style={styles.caption}>{p.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </Section>

        <Section title="From the community">
          {!me.member ? (
            <Note>Sign in to see what people made public, and to open patterns friends share with you (Shared tab).</Note>
          ) : (
            <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
                <Chip label="All" selected={!family} onPress={() => setFamily(null)} />
                {FAMILIES.map((f) => (
                  <Chip key={f} label={GENERATORS[f].family} selected={family === f} onPress={() => setFamily(f)} />
                ))}
              </ScrollView>
              {community.data && community.data.length === 0 ? <Note>Nothing public here yet. Make something and share it as “Public in Explore”.</Note> : null}
              <View style={styles.grid}>
                {(community.data ?? []).map((c) => (
                  <Pressable key={c.code} onPress={() => nav.push({ name: "openShared", code: c.code })} style={{ width: card }} accessibilityRole="button" accessibilityLabel={`${c.title} by ${c.ownerName}`}>
                    <PatternThumb recipe={c.recipe} width={card} height={card} />
                    <Text style={styles.caption} numberOfLines={1}>
                      {c.title}
                    </Text>
                    <Text style={styles.by} numberOfLines={1}>
                      by {c.ownerName}
                      {c.remixOf ? ` · remix of ${c.remixOf.ownerName}'s ${c.remixOf.title}` : ""}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
        </Section>
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hero: { marginBottom: 20 },
  heroLabel: { position: "absolute", left: 12, bottom: 12, backgroundColor: "rgba(24,22,28,0.78)", borderRadius: 12, paddingVertical: 8, paddingHorizontal: 12 },
  heroTitle: { color: "#fff", fontWeight: "800", fontSize: 17 },
  heroSub: { color: "#ddd", fontSize: 12, marginTop: 2 },
  h: { marginRight: 12 },
  caption: { fontSize: 14, fontWeight: "600", color: C.ink, marginTop: 6 },
  by: { fontSize: 12, color: C.muted },
  palette: { marginRight: 12, width: 96 },
  paletteBg: { height: 56, borderRadius: 10, flexDirection: "row", padding: 4 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
});
