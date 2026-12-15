/**
 * Drawing a pattern on screen: the painter's runs (shared/play/painter.ts) as react-native-svg paths. Each run is its
 * own memoised <Path>, and the painter hands back the same run object for every run a gesture did not reach, so a
 * frame re-renders only the paths that changed.
 *
 * <PatternThumb> draws a recipe once at a small size (lists, variations, explore).
 */
import { memo, useMemo } from "react";
import { View } from "react-native";
// @ts-ignore FeltKit's build typecheck cannot see native.json modules; `npm run typecheck:native` checks them.
import Svg, { Path, Rect } from "react-native-svg";
import { build, type Built } from "../shared/engine/recipe";
import { frameFor, type Recipe } from "../shared/engine/types";
import { Painter, type Run } from "../shared/play/painter";

const RunPath = memo(function RunPath({ run }: { run: Run }) {
  return run.fill ? (
    <Path d={run.d} fill={run.color} fillRule="nonzero" />
  ) : (
    <Path d={run.d} stroke={run.color} strokeWidth={run.width} fill="none" strokeLinecap="round" strokeLinejoin="round" />
  );
});

export function Runs({ runs, bg, width, height }: { runs: Run[]; bg: string; width: number; height: number }) {
  return (
    <Svg width={width} height={height}>
      <Rect x={0} y={0} width={width} height={height} fill={bg} />
      {runs.map((r) => (
        <RunPath key={r.key} run={r} />
      ))}
    </Svg>
  );
}

/** A recipe drawn once (no gestures). Thumbnails use coarser curves: invisible at this size, and much cheaper. */
export const PatternThumb = memo(function PatternThumb({ recipe, width, height, radius = 10, scale = 1 }: { recipe: Recipe | string; width: number; height: number; radius?: number; scale?: number }) {
  const shown = useMemo(() => {
    try {
      const r = typeof recipe === "string" ? (JSON.parse(recipe) as Recipe) : recipe;
      // `scale` as on prints (feltkit/render/pattern.ts): more of the pattern on the same page, never stretched.
      const f = frameFor(width / height);
      const b: Built = build(r, { hw: f.hw * scale, hh: f.hh * scale }, { maxSeg: 0.05 * scale });
      return { runs: new Painter(0.4).paint(b.elements, b.palette, b.frame, width, height), bg: b.palette.bg };
    } catch {
      return null;
    }
  }, [typeof recipe === "string" ? recipe : JSON.stringify(recipe), width, height, scale]);
  return (
    <View style={{ width, height, borderRadius: radius, overflow: "hidden", backgroundColor: "#ddd" }} accessibilityRole="image" accessibilityLabel="Pattern">
      {shown ? <Runs runs={shown.runs} bg={shown.bg} width={width} height={height} /> : null}
    </View>
  );
});
