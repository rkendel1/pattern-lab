/**
 * The playground canvas: the pattern under the person's fingers.
 *
 * Touches go to the gesture rules (shared/play/gestures.ts), which say what the finger is doing as an op; the canvas
 * model (shared/play/canvas.ts) shows that op on top of the committed artwork, at most once per animation frame, and
 * the painter redraws only the paths it moved. When the finger lifts, the op is handed to `onOp` and becomes part of
 * the recipe (undoable, saved, replayable). Taps recolour the shape under the finger; a double tap re-rolls that area.
 */
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { PanResponder, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { elementAt } from "../shared/engine/hit";
import { freshSeed } from "../shared/engine/rng";
import { frameFor, type Frame, type Op, type Recipe } from "../shared/engine/types";
import { CanvasModel } from "../shared/play/canvas";
import { DEFAULT_GESTURES, Gestures, type Brush, type Touch } from "../shared/play/gestures";
import { Painter, type Run } from "../shared/play/painter";
import { Runs } from "./PatternView";

export interface CanvasProps {
  recipe: Recipe;
  brush: Brush;
  /** A finished change. */
  onOp(op: Op): void;
  /** Off: the pattern is shown but not touchable (someone else's turn). */
  enabled?: boolean;
  /** The next tap re-rolls where it lands instead of recolouring ("Randomize this area"). */
  rerollNextTap?: boolean;
  onFirstTouch?(): void;
}

export function Canvas({ recipe, brush, onOp, enabled = true, rerollNextTap, onFirstTouch }: CanvasProps) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [shown, setShown] = useState<{ runs: Run[]; bg: string } | null>(null);
  const model = useMemo(() => new CanvasModel(), []);
  const painter = useMemo(() => new Painter(), []);
  const box = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0 });
  const live = useRef<Op | null>(null);
  const frameReq = useRef<number | null>(null);
  const props = useRef({ onOp, rerollNextTap, onFirstTouch, enabled });
  props.current = { onOp, rerollNextTap, onFirstTouch, enabled };
  const frame: Frame | null = size ? frameFor(size.w / size.h) : null;
  const scale = size && frame ? Math.min(size.w / (2 * frame.hw), size.h / (2 * frame.hh)) : 1;

  const sizeRef = useRef(size);
  sizeRef.current = size;
  // Called from the gesture callbacks (made once), so everything it reads is a ref.
  const draw = useRef(() => {
    frameReq.current = null;
    const s = sizeRef.current;
    if (!s) return;
    const b = model.preview(live.current);
    if (!b) return;
    setShown({ runs: painter.paint(b.elements, b.palette, b.frame, s.w, s.h), bg: b.palette.bg });
  }).current;
  const drawSoon = useRef(() => {
    if (frameReq.current === null) frameReq.current = requestAnimationFrame(draw);
  }).current;
  useEffect(() => () => void (frameReq.current !== null && cancelAnimationFrame(frameReq.current)), []);

  // A new recipe (a committed change, undo, another pattern): extend or rebuild the committed artwork, then draw.
  useEffect(() => {
    if (!size || !frame) return;
    try {
      model.set(recipe, frame);
    } catch {
      return; // a recipe from a newer app version: shown as nothing rather than crashing
    }
    live.current = null;
    draw();
  }, [recipe, size?.w, size?.h]);

  const gestures = useMemo(
    () =>
      new Gestures(
        {
          live: (op) => {
            live.current = op;
            drawSoon();
          },
          commit: (op) => props.current.onOp(op),
          tap: (x, y) => {
            if (props.current.rerollNextTap) return props.current.onOp({ k: "reseed", x: r3(x), y: r3(y), r: 0.35, seed: freshSeed() });
            const b = model.built;
            if (!b) return;
            const hit = elementAt(b.elements, x, y, 8 / scaleRef.current);
            if (hit) props.current.onOp({ k: "recolor", id: hit.id, ink: (Math.max(0, hit.ink) + 1) % b.palette.inks.length });
          },
          doubleTap: (x, y) => props.current.onOp({ k: "reseed", x: r3(x), y: r3(y), r: 0.35, seed: freshSeed() }),
        },
        brush,
      ),
    [],
  );
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  gestures.brush = brush;
  // The brush is about a fingertip and a half wide, whatever the screen.
  gestures.opts = { ...DEFAULT_GESTURES, size: Math.max(0.08, 34 / scale), slop: 6 / scale, doubleTapReach: 30 / scale };

  const toWorld = (e: GestureResponderEvent): Touch[] => {
    const s = sizeRef.current;
    if (!s) return [];
    const k = scaleRef.current;
    return e.nativeEvent.touches.map((t) => ({ id: t.identifier, x: (t.pageX - origin.current.x - s.w / 2) / k, y: (t.pageY - origin.current.y - s.h / 2) / k }));
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => props.current.enabled,
        onMoveShouldSetPanResponder: () => props.current.enabled,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          props.current.onFirstTouch?.();
          // Where the canvas is on screen now (it may have scrolled or moved since layout).
          const touches = toWorld(e);
          box.current?.measureInWindow((x: number, y: number) => {
            origin.current = { x, y };
          });
          gestures.update(touches, Date.now());
        },
        onPanResponderMove: (e) => gestures.update(toWorld(e), Date.now()),
        onPanResponderRelease: (e) => gestures.update(toWorld(e).filter((t) => t.id !== e.nativeEvent.identifier), Date.now()),
        onPanResponderTerminate: () => gestures.cancel(),
      }),
    [],
  );

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    box.current?.measureInWindow((x: number, y: number) => (origin.current = { x, y }));
    if (width > 0 && height > 0 && (width !== size?.w || height !== size?.h)) setSize({ w: Math.round(width), h: Math.round(height) });
  };

  return (
    <View ref={box} style={styles.fill} onLayout={onLayout} {...responder.panHandlers} accessibilityLabel="Pattern canvas: drag to push the pattern, two fingers to twist or pinch, tap to change a colour">
      {size && shown ? <Runs runs={shown.runs} bg={shown.bg} width={size.w} height={size.h} /> : null}
    </View>
  );
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

const styles = StyleSheet.create({ fill: { flex: 1, overflow: "hidden" } });
