"use client";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { absorbsBubble, contentMotion, leadJoin, type MotionMode, retargetPress, retargetShape } from "./choreography";
import type { IslandClock } from "./clock";
import { bubblePose, createShapeAnimation, followingClip, type FrameGeometry, frameAt, shapeAtRest, type ShapeAnimation } from "./frame";
import { bubbleTrailing, type ContentMeasure, emptyMeasure, expandedWidth as expandedWidthFor, islandScreenWidth, shapeTarget, shapeTransition, type ShapeTarget, splitLayout } from "./geometry";
import { IslandLayer, type SlotName } from "./layer";
import { continuousRectPath } from "./path";
import { writeBlur } from "./platform";
import { Skirts, skirtBlur, skirtDim, skirtWeight } from "./skirt";
import type { IslandMetrics } from "./metrics";
import type { ContentMotion, DelayedSpring, ExpandedRegion, IslandMotion, RegionLag } from "./motion";
import { AnimatedValue, type SpringConfig, type Transition } from "./spring";
import type { PressTarget } from "./store";
import type { IslandPresentation, PresentationKind } from "./types";

export interface SurfaceInteraction {
  pillLabel: string | null; bubbleLabel: string | null; expanded: boolean;
  onPressStart(target: PressTarget, event: PointerEvent<HTMLButtonElement>): void;
  onPressEnd(event: PointerEvent<HTMLButtonElement>): void; onPressCancel(): void; onActivate(target: PressTarget): void;
}
export interface SurfaceChange { id: number; at: number; instant: boolean; }
export interface IslandSurfaceProps {
  presentation: IslandPresentation; contentKey: string; change: SurfaceChange | null; pressed: PressTarget | null; joining?: number | null;
  pressStyle: "swell" | "squish"; activityId: string | null; alerting: boolean; handingOff?: boolean; placement: "container" | "viewport";
  regionLabel: string; liveLabel: string; clock: IslandClock; metrics: IslandMetrics; motion: IslandMotion; reduced: boolean; keyline: number;
  interaction: SurfaceInteraction | null; className?: string; style?: CSSProperties; rootRef?: (element: HTMLDivElement | null) => void;
}
interface Layer { key: string; presentation: IslandPresentation; }
type SlotMap = Partial<Record<SlotName, HTMLElement>>;
interface LayerSize { leading: number; trailing: number; attached: number; detached: number; split: ContentMeasure["split"]; useSplit: boolean; regions: Record<ExpandedRegion, { x: number; y: number } | null>; }
const noRegions: LayerSize["regions"] = { leading: null, center: null, trailing: null, bottom: null };
const regionSlots = [["expandedLeading", "leading"], ["expandedCenter", "center"], ["expandedTrailing", "trailing"], ["expandedBottom", "bottom"]] as const satisfies readonly (readonly [SlotName, ExpandedRegion])[];
const emptySize: LayerSize = { leading: 0, trailing: 0, attached: 0, detached: 0, split: null, useSplit: false, regions: noRegions };
type LayerLook = Pick<ContentMotion, "blur" | "enterBlur" | "scale" | "fade" | "exitFade" | "bubbleDelay" | "trailingDelay" | "trailingExitPower" | "anchor" | "sharpen" | "leadingFade" | "bubbleScale" | "bubbleSpread" | "bubbleBlur" | "bubbleSharpen" | "centerDelay"> & {
  bubbleStretch: number; bubbleStretchPower: number; skirt: number; bubbleBlurMax: number | null; bubbleLead: number; bubbleLeadRamp: number; bubbleLeadPower: number;
  bubbleExitSlide: number; bubbleExitSlidePower: number; bubbleOrigin: number | null; bubbleHold: number; bubbleResolve: number | null; bubbleFade: number | null;
  exitScale: number | null; exitTravel: number | null; exitLeadingFade: number; enterScale: number | null; enterSqueeze: number; enterSqueezeOrigin: number; enterNarrow: number;
  trailingSlide: number; trailingSlidePower: number; enterClear: number; trailingEnterClear: number; clipFollow: number; exitBlur: number | null; bubbleExitBlur: number | null;
  exitSharpen: number; rowAnchor: number; bubbleCap: number; bubbleTrailingFade: number; bubbleTrailingSlide: { by: number; power: number } | null;
  bubbleTrailingBlur: { by: number; power: number } | null; bubbleSettle: number; trailingEnterBlur: number | null; trailingScale: number | null; enterGlow: number;
  bottomAnchor: number; trailingRide: { by: number; max: number } | null; trailingExitAnchor: number | null; follow: number | null;
  partStep: { at: number; by: number; spring: SpringConfig } | null; bubbleExitAccent: boolean;
  regions: Partial<Record<ExpandedRegion, RegionLag>>; regionExitFade: Partial<Record<ExpandedRegion, number>>; regionBottomAnchor: Partial<Record<ExpandedRegion, number>>;
};
const defaultLook = (m: IslandMetrics): LayerLook => ({
  blur: m.content.blur, enterBlur: m.content.blur, scale: m.content.scale, fade: 1, exitFade: 1, bubbleDelay: 0, trailingDelay: 0, trailingExitPower: 1, anchor: 0,
  sharpen: 1, leadingFade: 1, bubbleScale: m.content.scale, bubbleSpread: 0, bubbleStretch: 0, bubbleStretchPower: 1, skirt: 1, bubbleBlurMax: null, bubbleLead: 0,
  bubbleLeadRamp: 0, bubbleLeadPower: 2, bubbleExitSlide: 0, bubbleExitSlidePower: 1, bubbleOrigin: null, bubbleHold: 0, bubbleResolve: null, bubbleFade: null,
  exitScale: null, exitTravel: null, exitLeadingFade: 1, enterScale: null, enterSqueeze: 0, enterSqueezeOrigin: 0, enterNarrow: 0, trailingSlide: 0, trailingSlidePower: 1,
  enterClear: 0, trailingEnterClear: 0, clipFollow: 0, exitBlur: null, bubbleExitBlur: null, rowAnchor: 0, bubbleCap: 0, bubbleTrailingFade: 0, bubbleTrailingSlide: null,
  bubbleTrailingBlur: null, bubbleSettle: 0, trailingEnterBlur: null, trailingScale: null, enterGlow: 0, bottomAnchor: 0, trailingRide: null, trailingExitAnchor: null,
  follow: null, partStep: null, bubbleExitAccent: false, exitSharpen: 1, bubbleBlur: m.content.blur, bubbleSharpen: 1, centerDelay: 0, regions: {}, regionExitFade: {}, regionBottomAnchor: {},
});
const definedProps = (o: object) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
interface SlotDraw { opacity: number; blur: number; x: number; y: number; sx: number; sy: number; lift: number; follow: number; bandTop: number; bandBottom: number; cap: number; skirt: number; }
const slotDrawFields = ["opacity", "blur", "x", "y", "sx", "sy", "lift", "follow", "bandTop", "bandBottom", "cap", "skirt"] as const satisfies readonly (keyof SlotDraw)[];
const carryFloor: Record<keyof SlotDraw, number> = { opacity: 5e-4, blur: 5e-3, x: 5e-3, y: 5e-3, sx: 1e-5, sy: 1e-5, lift: 5e-3, follow: 1e-4, bandTop: 5e-3, bandBottom: 5e-3, cap: 5e-3, skirt: 5e-4 };
const zeroDraw = (): SlotDraw => ({ opacity: 0, blur: 0, x: 0, y: 0, sx: 0, sy: 0, lift: 0, follow: 0, bandTop: 0, bandBottom: 0, cap: 0, skirt: 0 });
interface SlotCarry { delta: SlotDraw; speed: SlotDraw | null; ratio: number | null; }
interface Carry { weight: AnimatedValue; at: number; omega: number; slots: Map<SlotName, SlotCarry>; }
interface LayerDraw { shown: boolean; slots: Map<SlotName, SlotDraw>; capTravel: number | null; }
interface DrawSink { carried: boolean; layers: Map<string, LayerDraw>; }
const carryLag = (c: Carry, t: number) => { const tau = t - c.at; return tau > 0 ? tau * Math.exp(-c.omega * tau) : 0; };
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const addCarry = (base: SlotDraw, { delta, speed, ratio }: SlotCarry, weight: number, lag: number): SlotDraw => {
  const at = (f: keyof SlotDraw) => base[f] + delta[f] * weight + (speed ? speed[f] * lag : 0);
  return {
    opacity: clamp01(ratio === null ? at("opacity") : base.opacity * Math.max(0, 1 + (ratio - 1) * weight + (speed ? speed.opacity * lag : 0))),
    blur: Math.max(0, at("blur")), x: at("x"), y: at("y"), sx: at("sx"), sy: at("sy"), lift: at("lift"), follow: at("follow"),
    bandTop: at("bandTop"), bandBottom: at("bandBottom"), cap: base.cap === 0 ? 0 : at("cap"), skirt: clamp01(at("skirt")),
  };
};
const carryOf = (was: SlotDraw, now: SlotDraw): SlotDraw | null => {
  const delta = zeroDraw();
  let moved = false;
  for (const f of slotDrawFields) {
    const v = f === "cap" && (was.cap === 0 || now.cap === 0) ? 0 : was[f] - now[f];
    delta[f] = v;
    if (Math.abs(v) > carryFloor[f]) moved = true;
  }
  return moved ? delta : null;
};
const speedStep = 1e-3;
const speedOf = (a: SlotDraw, b: SlotDraw, c: SlotDraw, sign: 1 | -1): SlotDraw => {
  const out = zeroDraw();
  for (const f of slotDrawFields) {
    const near = (sign * (a[f] - b[f])) / speedStep, far = (sign * (b[f] - c[f])) / speedStep;
    out[f] = Math.abs(near - far) <= 0.2 * Math.max(Math.abs(near), Math.abs(far)) + carryFloor[f] / speedStep ? 1.5 * near - 0.5 * far : 0;
  }
  return out;
};
const lagOf = (l: LayerLook | undefined) => l ? Math.max(0, l.bubbleDelay, l.trailingDelay, l.centerDelay, ...Object.values(l.regions).flatMap((r) => (r ? [r.fade, r.blur] : []))) : 0;
const settled = 1e-3, full = (v: number) => (Math.abs(1 - v) < settled ? 1 : v);
const lagged = (layer: AnimatedValue | undefined, t: number, delay: number, rejoined: boolean) => {
  if (!layer) return undefined;
  const behind = layer.valueAt(t - delay);
  return rejoined ? Math.min(behind, layer.valueAt(t)) : behind;
};
const enteringTrailing = (layer: AnimatedValue | undefined, own: AnimatedValue | undefined, delay: number, t: number, rejoined: boolean) =>
  own ? full(clamp01(own.valueAt(t))) : full(clamp01((delay > 0 ? lagged(layer, t, delay, rejoined) : layer?.valueAt(t)) ?? 1));
const blurLeft = (pres: number, clear: number) => { const p = clamp01(pres); return clear <= 0 ? 1 - p : clear >= 1 ? 0 : Math.max(0, 1 - p - clear) / (1 - clear); };
const layerHint = (still: boolean) => (still ? "auto" : "transform, opacity, filter");
const regionCentre = (el: HTMLElement | undefined) => (el ? { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2 } : null);
const shadowBox: CSSProperties = { position: "absolute", top: 0, left: 0, display: "none", pointerEvents: "none" };
const srOnly: CSSProperties = { position: "absolute", width: 1, height: 1, margin: -1, padding: 0, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0 };
const surfaceCss = `
[data-islandcn-hit]{position:absolute;top:0;left:0;margin:0;padding:0;border:0;background:transparent;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation;user-select:none;-webkit-user-select:none}
[data-islandcn-hit]:focus{outline:none}
[data-islandcn-hit]:focus-visible{outline:2px solid var(--app-focus-ring,#0a84ff);outline-offset:3px}
[data-islandcn-fit]{overflow-x:clip}
[data-islandcn-fit]>*{min-width:0;flex-shrink:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;
const sameTarget = (a: ShapeTarget | null, b: ShapeTarget) =>
  a !== null && a.left === b.left && a.right === b.right && a.top === b.top && a.height === b.height && a.radius === b.radius && a.bubbleLeft === b.bubbleLeft && a.bubbleRight === b.bubbleRight && a.bubbleHeight === b.bubbleHeight;
const contentWidth = (el: HTMLElement | undefined) => {
  if (!el || el.childNodes.length === 0) return 0;
  const tf = getComputedStyle(el).transform;
  const scale = tf && tf !== "none" && typeof DOMMatrixReadOnly !== "undefined" ? new DOMMatrixReadOnly(tf).a : 1;
  return el.getBoundingClientRect().width / (scale > 0.01 ? scale : 1);
};
const usedHeight = (el: HTMLElement | undefined) => (el ? Number.parseFloat(getComputedStyle(el).height) || 0 : 0);
const reducedOpacity = (p: number) => Math.min(1, Math.max(0, p * 2 - 1));
const fitAttr = "data-islandcn-fit";
const naturalWidth = (el: HTMLElement | undefined) => {
  if (!el?.hasAttribute(fitAttr)) return contentWidth(el);
  const cap = el.style.maxWidth; el.removeAttribute(fitAttr); el.style.maxWidth = "";
  const w = contentWidth(el); el.setAttribute(fitAttr, ""); el.style.maxWidth = cap;
  return w;
};
const fitSlot = (el: HTMLElement | undefined, natural: number, room: number) => {
  if (!el) return;
  if (natural > room + 0.25) { el.style.maxWidth = `${room}px`; el.setAttribute(fitAttr, ""); }
  else if (el.hasAttribute(fitAttr)) { el.style.maxWidth = ""; el.removeAttribute(fitAttr); }
};
const bubbleCut = (exit: DelayedSpring): Transition => exit.response <= 0 ? { kind: "tween", duration: 1e-4, delay: exit.delay } : { kind: "spring", spring: exit, delay: exit.delay };
const unionShapePath = (paths: Pick<FrameGeometry["paths"], "pill" | "bridge" | "bubble">) =>
  [paths.pill, paths.bridge, paths.bubble].filter(Boolean).join(" ");
const placeShadow = (
  el: HTMLDivElement | null,
  box: { x: number; y: number; width: number; height: number; radius: number; lead?: number },
  css: string | null,
  opacity = 1,
) => {
  if (!el) return;
  const show = css !== null && opacity > 0.002 && box.width > 2 && box.height > 2;
  el.style.display = show ? "block" : "none";
  if (!show) return;
  const r = Math.max(0, box.radius - 0.5), lead = box.lead === undefined || box.lead === box.radius ? r : Math.max(0, box.lead - 0.5);
  Object.assign(el.style, {
    transform: `translate(${box.x + 0.5}px, ${box.y + 0.5}px)`,
    width: `${box.width - 1}px`,
    height: `${box.height - 1}px`,
    borderRadius: lead === r ? `${r}px` : `${lead}px ${r}px ${r}px ${lead}px`,
    boxShadow: css,
    opacity: opacity.toFixed(3),
  });
};

export const IslandSurface = (props: IslandSurfaceProps) => {
  const { presentation, contentKey, metrics, interaction } = props;
  const [containerWidth, setContainerWidth] = useState(0);
  const stageWidth = islandScreenWidth(containerWidth, metrics), stageHeight = Math.ceil(metrics.top + metrics.expanded.maxHeight * 1.3), expandedWidth = expandedWidthFor(stageWidth, metrics);
  const [shown, setShown] = useState<Layer>({ key: contentKey, presentation });
  const [leaving, setLeaving] = useState<readonly Layer[]>([]);
  if (shown.key !== contentKey) {
    const prev = shown;
    setLeaving((l) => [...l.filter((x) => x.key !== contentKey && x.key !== prev.key), prev]);
    setShown({ key: contentKey, presentation });
  } else if (shown.presentation !== presentation) setShown({ key: contentKey, presentation });
  const visibleLeaving = leaving.filter((l) => l.key !== contentKey);
  const live = useRef(props); live.current = props;
  const stageWidthRef = useRef(containerWidth); stageWidthRef.current = containerWidth;
  const shape = useRef<ShapeAnimation | null>(null);
  shape.current ??= createShapeAnimation(shapeTarget(presentation.kind, emptyMeasure, metrics.screen.width, metrics), metrics);
  const presence = useRef(new Map<string, AnimatedValue>()), bubbleExits = useRef(new Map<string, AnimatedValue>());
  const bubbleEnters = useRef(new Map<string, AnimatedValue>()), trailingEnters = useRef(new Map<string, AnimatedValue>());
  const bubbleSettles = useRef(new Map<string, AnimatedValue>()), partSteps = useRef(new Map<string, AnimatedValue>());
  const leavingSlides = useRef(new Map<string, AnimatedValue>()), carries = useRef(new Map<string, Carry>());
  const rejoins = useRef(new Set<string>()), cutting = useRef(new Set<string>()), capHolds = useRef(new Map<string, number | null>());
  const looks = useRef(new Map<string, LayerLook>()), slots = useRef(new Map<string, SlotMap>()), skirts = useRef(new Skirts());
  const widths = useRef(new Map<string, LayerSize>()), rests = useRef(new Map<string, ShapeTarget>());
  const layerKinds = useRef(new Map<string, PresentationKind>()), leavingKeys = useRef<readonly string[]>([]);
  leavingKeys.current = visibleLeaving.map((l) => l.key);
  layerKinds.current.set(contentKey, presentation.kind);
  for (const l of visibleLeaving) layerKinds.current.set(l.key, l.presentation.kind);
  const uid = useId().replace(/[^\w-]/g, "");
  const sheenId = `islandcn-sheen-${uid}`, rimId = `islandcn-rim-${uid}`, outerMaskId = `islandcn-outer-${uid}`, innerClipId = `islandcn-inner-${uid}`;
  const glass = useRef<HTMLDivElement>(null);
  const shadowPillRest = useRef<HTMLDivElement>(null), shadowPillExp = useRef<HTMLDivElement>(null);
  const shadowBubbleRest = useRef<HTMLDivElement>(null), shadowBubbleExp = useRef<HTMLDivElement>(null);
  const svgPill = useRef<SVGPathElement>(null), svgBubble = useRef<SVGPathElement>(null), svgBridge = useRef<SVGPathElement>(null);
  const omPill = useRef<SVGPathElement>(null), omBubble = useRef<SVGPathElement>(null), omBridge = useRef<SVGPathElement>(null);
  const icPill = useRef<SVGPathElement>(null), icBubble = useRef<SVGPathElement>(null);
  const irPill = useRef<SVGPathElement>(null), irBubble = useRef<SVGPathElement>(null);
  const kPill = useRef<SVGPathElement>(null), kBubble = useRef<SVGPathElement>(null), kBridge = useRef<SVGPathElement>(null);
  const content = useRef<HTMLDivElement>(null), pillHit = useRef<HTMLButtonElement>(null), bubbleHit = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement | null>(null), unsubscribe = useRef<(() => void) | null>(null), removing = useRef(new Set<string>());
  const last = useRef<{ key: string | null; kind: PresentationKind; changeId: number | null; width: number; target: ShapeTarget | null; pressed: PressTarget | null; joining: number | null; activityId: string | null; alerting: boolean; handingOff: boolean }>(
    { key: null, kind: presentation.kind, changeId: null, width: 0, target: null, pressed: null, joining: null, activityId: null, alerting: false, handingOff: false },
  );
  const register = useCallback((key: string, slot: SlotName, el: HTMLElement | null) => {
    const map = slots.current.get(key) ?? {};
    if (el) map[slot] = el; else delete map[slot];
    slots.current.set(key, map);
  }, []);
  const drawShape = useCallback((frame: FrameGeometry) => {
    const { reduced } = live.current, { pill, bubble, paths } = frame;
    const union = unionShapePath(paths);
    if (glass.current) glass.current.style.clipPath = union ? `path("${union}")` : "none";
    for (const p of [svgPill.current, omPill.current, icPill.current, irPill.current, kPill.current]) p?.setAttribute("d", paths.pill);
    for (const p of [svgBubble.current, omBubble.current, icBubble.current, irBubble.current, kBubble.current]) p?.setAttribute("d", paths.bubble);
    for (const p of [svgBridge.current, omBridge.current, kBridge.current]) p?.setAttribute("d", paths.bridge);
    if (content.current) content.current.style.clipPath = paths.pill ? `path("${paths.outline}")` : "none";
    if (pillHit.current) Object.assign(pillHit.current.style, { transform: `translate(${pill.x}px, ${pill.y}px)`, width: `${pill.width}px`, height: `${pill.height}px`, borderRadius: `${pill.radius}px` });
    if (bubbleHit.current) Object.assign(bubbleHit.current.style, { display: bubble.height >= 1 ? "block" : "none", transform: `translate(${bubble.x}px, ${bubble.y}px)`, width: `${bubble.width}px`, height: `${bubble.height}px`, borderRadius: `${bubble.height / 2}px` });
    const expAlpha = reduced ? (frame.expansion >= 1 ? 1 : 0) : clamp01(frame.shadow);
    const bubbleBox = { ...bubble, radius: bubble.height / 2 };
    placeShadow(shadowPillRest.current, frame.drawn, "var(--la-island-shadow-rest, 0 8px 22px -6px rgba(15, 23, 42, 0.13))", 1 - expAlpha * 0.6);
    placeShadow(shadowPillExp.current, frame.drawn, "var(--la-island-shadow-expanded, 0 22px 48px -10px rgba(15, 23, 42, 0.18))", expAlpha);
    placeShadow(shadowBubbleRest.current, bubbleBox, "var(--la-island-shadow-rest, 0 8px 22px -6px rgba(15, 23, 42, 0.13))", 1 - expAlpha * 0.6);
    placeShadow(shadowBubbleExp.current, bubbleBox, "var(--la-island-shadow-expanded, 0 22px 48px -10px rgba(15, 23, 42, 0.18))", expAlpha);
  }, []);
  const drawLayers = useCallback((frame: FrameGeometry, t: number, width: number, clipPath: string, still: boolean, sink: DrawSink | null) => {
    const { metrics: m, reduced } = live.current;
    if (reduced && carries.current.size > 0) carries.current.clear();
    const { pill, bubble, paths } = frame, box = { x: pill.x, y: pill.y, w: pill.width, h: pill.height };
    const skirt = reduced ? undefined : live.current.motion.blurSkirt, echoes = skirts.current, dim = skirtDim(skirt);
    if (!sink) echoes.begin();
    const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
    const toGrid = (v: number) => Math.round(v * dpr) / dpr - v;
    const settle = (v: number) => { if (!still) return v; const on = Math.round(v * dpr); return Math.abs(v * dpr - on) < 0.05 ? on / dpr : v; };
    for (const [key, map] of slots.current) {
      const kind = layerKinds.current.get(key);
      if (!kind || !map.root) continue;
      const look = looks.current.get(key) ?? defaultLook(m), value = presence.current.get(key);
      if (sink && !value) continue;
      const p = full(clamp01(value?.valueAt(t) ?? 1)), entering = (value?.target ?? 1) === 1, rejoined = rejoins.current.has(key);
      const fade = entering ? look.fade : look.exitFade;
      const pBubbleLayer = entering && look.bubbleDelay !== 0 ? full(clamp01(lagged(value, t, look.bubbleDelay, rejoined) ?? 1)) : p;
      const bubbleOut = bubbleExits.current.get(key), cut = (pres: number) => (bubbleOut ? Math.min(pres, clamp01(bubbleOut.valueAt(t))) : pres);
      const ownBubble = entering ? bubbleEnters.current.get(key) : undefined;
      const pBubbleText = look.bubbleExitAccent ? pBubbleLayer : cut(pBubbleLayer), pBubble = ownBubble ? cut(full(clamp01(ownBubble.valueAt(t)))) : cut(pBubbleLayer);
      const pTrailing = entering ? enteringTrailing(value, trailingEnters.current.get(key), look.trailingDelay, t, rejoined) : p ** look.trailingExitPower;
      const carry = (sink && !sink.carried) || reduced ? undefined : carries.current.get(key);
      const cw = carry ? clamp01(carry.weight.valueAt(t)) : 0, cs = carry ? carryLag(carry, t) : 0;
      let carriedOp = 0;
      if (carry && cw > 0) for (const { delta, speed, ratio } of carry.slots.values()) carriedOp = Math.max(carriedOp, Math.abs(delta.opacity * cw + (speed && ratio === null ? speed.opacity * cs : 0)));
      const presenceGone = p <= 0.001 && Math.max(pBubble, pBubbleText) <= 0.001 && carriedOp <= 0.001;
      let drawnMax = 0;
      const drawn: LayerDraw | null = sink ? { shown: true, slots: new Map(), capTravel: null } : null;
      if (sink && drawn) sink.layers.set(key, drawn);
      const blend = (name: SlotName, base: SlotDraw): SlotDraw | null => {
        const c0 = cw > 0 ? carry?.slots.get(name) : undefined, out = c0 ? addCarry(base, c0, cw, cs) : base;
        if (name !== "root" && name !== "expandedClip") drawnMax = Math.max(drawnMax, out.opacity);
        if (!drawn) return out;
        drawn.slots.set(name, out);
        return null;
      };
      if (!sink && kind !== "expanded") { map.root.style.clipPath = clipPath; writeBlur(map.root, 0); }
      const size = widths.current.get(key) ?? emptySize, rest = rests.current.get(key);
      const restBox = rest ? { x: width / 2 + rest.left, y: rest.top, w: rest.right - rest.left, h: rest.height } : box;
      const sx = restBox.w > 0.5 ? box.w / restBox.w : 1, sy = restBox.h > 0.5 ? box.h / restBox.h : 1, c = m.content;
      const k = reduced ? 1 : full(Math.min(c.followMax, Math.max(c.followMin, (sx * sy) ** ((look.follow ?? c.follow) / 2))));
      const leadFade = entering ? fade * look.leadingFade : fade * look.exitLeadingFade, peakBlur = entering ? look.enterBlur : look.blur, sharpen = entering ? look.sharpen : 1;
      const rem = (pres: number, clear: number) => blurLeft(pres, entering ? clear : 0);
      const layerBlur = (pres: number) => rem(pres, look.enterClear) ** sharpen * peakBlur;
      const accentBlur = entering ? layerBlur : (pres: number) => (1 - pres) ** look.exitSharpen * (look.exitBlur ?? look.blur);
      const accentFrom = entering ? (look.enterScale ?? look.scale) : (look.exitScale ?? look.scale), accentScale = (pres: number) => accentFrom + (1 - accentFrom) * pres;
      const bubbleBlur = (pres: number) => entering ? Math.min(look.bubbleBlurMax ?? peakBlur, (1 - pres) ** look.bubbleSharpen * look.bubbleBlur) : layerBlur(pres);
      const bubbleAccentBlur = (pres: number) => (!entering && look.bubbleExitBlur !== null ? (1 - pres) * look.bubbleExitBlur : bubbleBlur(pres));
      const trailingBlur = (pres: number) => rem(pres, look.trailingEnterClear) ** sharpen * (entering && look.trailingEnterBlur !== null ? look.trailingEnterBlur : peakBlur);
      const put = (
        name: SlotName, cx: number, cy: number, w: number, h: number, pres: number, follow: number, power = fade,
        scaleAt: (pres: number) => number = (pr) => look.scale + (1 - look.scale) * pr, blurAt = layerBlur, stretch = 1,
        band: { top: number; bottom: number; cap?: number } | null = null, glow = 0, blurStretch = 1,
      ) => {
        const el = map[name]; if (!el) return;
        const s = follow * (reduced ? 1 : scaleAt(pres)), blur = reduced ? 0 : blurAt(pres) / Math.max(s * blurStretch, 0.05);
        const parent = el.parentElement, copies = skirt !== undefined && parent !== null && Skirts.canCopy(el);
        const base: SlotDraw = {
          opacity: reduced ? reducedOpacity(pres) : Math.max(pres ** power, glow * p), blur, x: settle(cx - w / 2), y: settle(cy - h / 2), sx: s * stretch, sy: s,
          lift: 0, follow: 0, bandTop: band?.top ?? 0, bandBottom: band?.bottom ?? 0, cap: band?.cap ?? 0, skirt: copies ? skirtWeight(skirt, reduced ? 0 : blurAt(pres), !entering) * look.skirt : 0,
        };
        const d = blend(name, base); if (!d) return;
        const wide = copies ? d.skirt : 0;
        el.style.opacity = `${wide > 0 ? d.opacity * (1 - wide * dim) : d.opacity}`;
        el.style.filter = d.blur > 0.01 ? `blur(${d.blur.toFixed(2)}px)` : "none";
        el.style.transform = `translate(${d.x}px, ${d.y}px) scale(${d.sx}, ${d.sy})`;
        el.style.willChange = layerHint(d === base && pres >= 1 && s === 1 && stretch === 1 && blur <= 0.01);
        const echo = skirt && parent && wide > 0 ? echoes.echo(el, parent, false, []) : null;
        if (skirt && echo) Object.assign(echo.node.style, { opacity: `${d.opacity * wide}`, filter: `blur(${skirtBlur(skirt, d.sy).toFixed(2)}px)`, transform: el.style.transform });
        if (band) {
          const midX = d === base ? cx : cx + (d.x - base.x), midY = d === base ? cy : cy + (d.y - base.y), sy0 = Math.max(d.sy, 0.05);
          const top = h / 2 + (d.bandTop - midY) / sy0, bottom = h / 2 + (d.bandBottom - midY) / sy0, reach = (400 / sy0).toFixed(1), right = (w + 400 / sy0).toFixed(1);
          if (band.cap === undefined) el.style.clipPath = `polygon(-${reach}px ${top.toFixed(2)}px, ${right}px ${top.toFixed(2)}px, ${right}px ${bottom.toFixed(2)}px, -${reach}px ${bottom.toFixed(2)}px)`;
          else {
            const sx0 = Math.max(d.sx, 0.05), capX = (w / 2 + (d.cap - midX) / sx0).toFixed(2), rx = ((d.bandBottom - d.bandTop) / 2 / sx0).toFixed(2), ry = ((bottom - top) / 2).toFixed(2);
            el.style.clipPath = `path("M -${reach} ${top.toFixed(2)} L ${capX} ${top.toFixed(2)} A ${rx} ${ry} 0 0 1 ${capX} ${bottom.toFixed(2)} L -${reach} ${bottom.toFixed(2)} Z")`;
          }
        }
        if (echo) echo.node.style.clipPath = el.style.clipPath;
      };
      const at = (fx: number, fy: number) => ({ x: box.x + fx * sx, y: box.y + fy * sy });
      const squeezeOf = (leading: boolean) => !entering || !leading || reduced ? 1 : (look.enterSqueeze > 0 && sx < 1 ? sx ** look.enterSqueeze : 1) * (look.enterNarrow > 0 ? Math.max(0.1, p ** look.enterNarrow) : 1);
      const inward = (w: number, pres: number, sq: number) => (sq < 1 ? (w / 2) * k * accentScale(pres) * (1 - sq) * (1 - 2 * look.enterSqueezeOrigin) : 0);
      const kept = entering ? 0 : (leavingSlides.current.get(key)?.valueAt(t) ?? 0);
      const slide = (toward: number, pres: number) => reduced ? 0 : entering ? (look.trailingSlide !== 0 ? toward * look.trailingSlide * (1 - pres) ** look.trailingSlidePower : 0) : kept !== 0 ? toward * kept : 0;
      const onGrid = (now: { x: number; y: number }, rc: { x: number; y: number }, w: number, h: number) => rest ? { x: now.x + toGrid(rc.x - w / 2), y: now.y + toGrid(rc.y - h / 2) } : now;
      const restAt = (fx: number, fy: number) => ({ x: restBox.x + fx, y: restBox.y + fy });
      const slotAt = (fx: number, fy: number, pres: number, leading: boolean, w = 0, sq = 1, from = look.scale) => {
        const share = at(fx, fy);
        const ride = look.trailingRide && !leading && !reduced ? Math.max(-look.trailingRide.max, Math.min(look.trailingRide.max, look.trailingRide.by * (box.x + box.w - (restBox.w - fx) - share.x))) : 0;
        const prop = { x: share.x + ride, y: share.y }, anchor = leading ? look.anchor : !entering && look.trailingExitAnchor !== null ? look.trailingExitAnchor : Math.max(0, look.anchor);
        if (anchor === 0 || reduced) return { x: prop.x + inward(w, pres, sq), y: prop.y };
        const x = prop.x + (box.x + box.w / 2 + (fx - restBox.w / 2) * k * (from + (1 - from) * pres) - prop.x) * anchor;
        const clamped = !leading || !entering || anchor >= 0 || w <= 0 ? x : Math.min(x, restBox.x + fx + (w / 2) * (1 - k * accentScale(pres)));
        return { x: clamped + inward(w, pres, sq), y: prop.y };
      };
      if (kind === "compact") {
        const pad = m.compact.edgePadding, h = m.compact.height, lx = pad + size.leading / 2, tx = restBox.w - pad - size.trailing / 2, sq = squeezeOf(true);
        const lead = onGrid(slotAt(lx, restBox.h / 2, p, true, size.leading, sq, entering ? look.scale : (look.exitTravel ?? look.scale)), restAt(lx, restBox.h / 2), size.leading, h);
        const trailFrom = entering && look.trailingScale !== null ? look.trailingScale : look.scale;
        const trailAt = onGrid(slotAt(tx, restBox.h / 2, pTrailing, false, 0, 1, trailFrom), restAt(tx, restBox.h / 2), size.trailing, h), glow = entering ? look.enterGlow : 0;
        put("leading", lead.x, lead.y, size.leading, h, p, k, leadFade, accentScale, accentBlur, sq, null, glow, Math.sqrt(sq));
        put("trailing", trailAt.x + slide(-1, pTrailing), trailAt.y, size.trailing, h, pTrailing, k, fade, (pr) => trailFrom + (1 - trailFrom) * pr, trailingBlur, 1, null, glow);
      } else if (kind === "minimal") {
        const slotH = m.minimal.height, split = size.useSplit ? size.split : null;
        const show = (el: HTMLElement | undefined, vis: boolean) => { if (el && !sink) el.style.visibility = vis ? "inherit" : "hidden"; };
        show(map.attached, split === null); show(map.detached, split === null);
        for (const n of ["splitAttachedLeading", "splitAttachedTrailing", "splitDetachedLeading", "splitDetachedTrailing"] as const) show(map[n], split !== null);
        const bMid = bubble.y + bubble.height / 2, boxMid = box.y + box.h / 2, row = bubble.height > 0 ? bubble.height : (rest?.bubbleHeight ?? 0), room = Math.max(0, box.h - row) / 2;
        const by = reduced ? (bubble.height > 0 ? bMid : boxMid) : row > 0 ? bMid + Math.max(-room, Math.min(room, boxMid - bMid)) : boxMid;
        const bw = bubble.span, bubbleFrom = entering ? look.bubbleScale : look.scale, spread = entering && !reduced && rest ? look.bubbleSpread : 0;
        const restBX = rest ? width / 2 + rest.bubbleLeft : bubble.x, restBW = rest ? rest.bubbleRight - rest.bubbleLeft : bw, gb = bubble.height > 0 ? bubble.scale : 1;
        const bandMid = rest ? rest.top + rest.height / 2 : 0, band = rest && !reduced ? { top: bandMid - (rest.height / 2) * gb, bottom: bandMid + (rest.height / 2) * gb } : null;
        for (const el of [map.detached, map.splitDetachedLeading, map.splitDetachedTrailing]) if (el && !band && !sink) el.style.clipPath = "none";
        const origin = entering && band && look.bubbleOrigin !== null ? band.top + look.bubbleOrigin * (band.bottom - band.top) : null;
        const lobe = origin !== null ? clamp01(((1 - pBubble) / Math.max(1 - look.bubbleHold, 0.01)) ** (look.bubbleResolve ?? look.bubbleSharpen)) : null;
        const closing = lobe ?? (1 - pBubble) ** look.sharpen, bubbleScaleAt = (pr: number) => (lobe !== null ? 1 + (bubbleFrom - 1) * lobe : bubbleFrom + (1 - bubbleFrom) * pr);
        const settling = entering && !reduced ? bubbleSettles.current.get(key) : undefined, shortfall = settling ? look.bubbleSettle * (1 - clamp01(settling.valueAt(t))) : 0;
        const accentScaleAt = (pr: number) => bubbleScaleAt(pr) * (1 - (shortfall < settled ? 0 : shortfall));
        const bubbleFade = entering ? (look.bubbleFade ?? fade) : fade, bubbleY = origin === null ? by : origin + (bandMid - origin) * bubbleScaleAt(pBubble);
        const stretch = entering && !reduced && rest ? 1 + look.bubbleStretch * closing : 1, accentStretch = entering && !reduced && rest ? 1 + look.bubbleStretch * closing ** look.bubbleStretchPower : 1;
        const anim = shape.current, leadShare = look.bubbleLeadRamp > 0 ? clamp01((bubble.x + row - (restBox.x + restBox.w)) / look.bubbleLeadRamp) ** look.bubbleLeadPower : 1;
        const lead = !reduced && look.bubbleLead !== 0 && anim ? look.bubbleLead * bubblePose(anim, t).left.velocity * leadShare : 0;
        const exitSlide = !entering && !reduced && look.bubbleExitSlide !== 0 ? -look.bubbleExitSlide * (1 - p) ** look.bubbleExitSlidePower : 0;
        const bubbleSlot = (dx: number, dxR: number) => spread <= 0 ? bubble.x + lead + dx * gb : restBX + restBW / 2 + (restBX + dxR - (restBX + restBW / 2)) * (1 + spread * (1 - pBubble) ** look.sharpen);
        const pillEnd = restBox.x + restBox.w, held = capHolds.current.get(key);
        const capTravel = held !== undefined && (!entering || pBubble < 0.995) ? held : !entering || look.bubbleCap <= 0 || pBubble >= 0.995 ? null : 1 - (1 - pBubble) ** look.bubbleCap;
        if (drawn && band) drawn.capTravel = capTravel;
        const capped = (b: typeof band, s0: { rest: number; now: number; w: number }) => {
          if (!b || capTravel === null) return b;
          const r = (b.bottom - b.top) / 2;
          return { ...b, cap: Math.max(pillEnd + (s0.rest + r - pillEnd) * capTravel, s0.now + (s0.w / 2) * gb) - r };
        };
        const toRow = entering && band && !reduced ? look.rowAnchor : 0, onRow = (s0: { x: number; y: number }) => (toRow > 0 ? { x: s0.x, y: s0.y + (bandMid - s0.y) * toRow } : s0);
        if (split) {
          const s = m.split, noSensor = m.sensor.opacity <= 0, lw = split.attached.leading, tw = split.attached.trailing;
          const lx = s.attached.outerPadding + lw / 2;
          const packedTx = s.attached.outerPadding + lw + (lw > 0 ? s.attached.gap : 0) + tw / 2;
          const tx = noSensor ? Math.max(packedTx, restBox.w - s.attached.outerPadding - tw / 2) : packedTx;
          const stepV = entering && !reduced && look.partStep ? partSteps.current.get(key) : undefined, stepRaw = stepV && look.partStep ? look.partStep.by * stepV.valueAt(t) : 0;
          const step = Math.abs(stepRaw) < 0.005 ? 0 : stepRaw, stepped = (s0: { x: number; y: number }) => (step === 0 ? s0 : { x: s0.x + step, y: s0.y });
          const ld = onGrid(stepped(onRow(slotAt(lx, restBox.h / 2, p, true, lw))), restAt(lx, restBox.h / 2), lw, slotH);
          const tr = onGrid(stepped(onRow(slotAt(tx, restBox.h / 2, pTrailing, false))), restAt(tx, restBox.h / 2), tw, slotH);
          put("splitAttachedLeading", ld.x, ld.y, lw, slotH, p, k, leadFade, accentScale, accentBlur);
          put("splitAttachedTrailing", tr.x + slide(noSensor ? -1 : 1, pTrailing), tr.y, tw, slotH, pTrailing, k, fade, undefined, trailingBlur);
          const dl = split.detached.leading, dlx = s.detached.outerPadding + dl / 2;
          const dl0 = onGrid({ x: bubbleSlot(dlx, dlx), y: bubbleY }, { x: restBX + dlx, y: bandMid }, dl, slotH), dlCx = dl0.x + exitSlide;
          put("splitDetachedLeading", dlCx, dl0.y, dl, slotH, pBubble, gb, bubbleFade, accentScaleAt, bubbleAccentBlur, accentStretch, capped(band, { rest: restBX + dlx, now: dlCx, w: dl }));
          const trailing = bubbleTrailing(split.detached, restBW, m), dtx = trailing.fromRight;
          const textSlide = entering && !reduced && rest && look.bubbleTrailingSlide ? look.bubbleTrailingSlide.by * (1 - pBubbleText) ** look.bubbleTrailingSlide.power : 0;
          const tb = look.bubbleTrailingBlur, bTextBlur = entering && tb ? (pr: number) => Math.min(look.bubbleBlurMax ?? peakBlur, tb.by * (1 - pr) ** tb.power) : bubbleBlur;
          const dt0 = onGrid({ x: bubbleSlot(bw / gb - dtx, restBW - dtx) + textSlide, y: bubbleY }, { x: restBX + restBW - dtx, y: bandMid }, trailing.width, slotH);
          put("splitDetachedTrailing", dt0.x, dt0.y, trailing.width, slotH, pBubbleText, gb, entering && look.bubbleTrailingFade > 0 ? look.bubbleTrailingFade : bubbleFade, bubbleScaleAt, bTextBlur, stretch, band);
        } else {
          const ax = m.sensor.opacity <= 0 ? restBox.w / 2 : m.minimal.attached.outerPadding + size.attached / 2;
          const ld = onGrid(onRow(slotAt(ax, restBox.h / 2, p, true, size.attached)), restAt(ax, restBox.h / 2), size.attached, slotH);
          put("attached", ld.x, ld.y, size.attached, slotH, p, k, fade, accentScale, accentBlur);
          const d0 = onGrid({ x: bubbleSlot(bw / gb / 2, restBW / 2), y: bubbleY }, { x: restBX + restBW / 2, y: bandMid }, size.detached, slotH), dCx = d0.x + exitSlide;
          put("detached", dCx, d0.y, size.detached, slotH, pBubble, gb, bubbleFade, accentScaleAt, bubbleAccentBlur, accentStretch, capped(band, { rest: restBX + restBW / 2, now: dCx, w: size.detached }));
        }
      } else if (kind === "expanded") {
        if (map.expanded && !sink) {
          map.expanded.style.transform = `translate(${settle(rest ? box.x + toGrid(restBox.x) : box.x)}px, ${settle(rest ? box.y + toGrid(restBox.y) : box.y)}px)`;
          map.expanded.style.willChange = layerHint(p >= 1 && k === 1);
        }
        const peakOf = (rg: ExpandedRegion) => (entering ? (look.regions[rg]?.peak ?? peakBlur) : peakBlur);
        const sharedPeak = regionSlots.reduce((low, [sl, rg]) => (map[sl] && size.regions[rg] ? Math.min(low, peakOf(rg)) : low), peakBlur);
        const unused = { opacity: 1, x: 0, y: 0, sx: 1, sy: 1, lift: 0, bandTop: 0, bandBottom: 0, cap: 0, skirt: 0 };
        const sharedBase: SlotDraw = { ...unused, blur: reduced ? 0 : rem(p, look.enterClear) ** sharpen * sharedPeak, follow: 0 }, shared = sharedBase.blur;
        const rootDrawn = blend("root", sharedBase);
        if (rootDrawn) { map.root.style.clipPath = "none"; writeBlur(map.root, rootDrawn.blur); }
        const follows = !reduced && rest && paths.pill ? look.clipFollow : 0;
        const resting = Math.abs(sx - 1) < 1e-9 && Math.abs(sy - 1) < 1e-9 && Math.abs(pill.radius - (rest?.radius ?? pill.radius)) < 1e-9;
        const followBase: SlotDraw = { ...unused, blur: 0, follow: resting ? 0 : follows };
        const followDrawn = map.expandedClip ? blend("expandedClip", followBase) : null;
        if (map.expandedClip && followDrawn) {
          const cf = followDrawn === followBase ? follows : rest && paths.pill ? clamp01(followDrawn.follow) : 0;
          map.expandedClip.style.clipPath = cf > 0 ? `path("${followingClip(box, pill.radius, restBox, rest?.radius ?? pill.radius, m.contentClip.radius, cf)} ${paths.bubbleClip}")` : clipPath;
        }
        const skirted: { element: HTMLElement; opacity: number }[] = [];
        for (const [slot, region] of regionSlots) {
          const el = map[slot], centre = size.regions[region];
          if (!el || !centre) continue;
          const dropY = reduced ? 0 : (look.regionBottomAnchor[region] ?? look.bottomAnchor) * (box.h - restBox.h - centre.y * (sy - 1));
          const lag = entering && !reduced ? (look.regions[region] ?? (region === "center" && look.centerDelay > 0 ? { fade: look.centerDelay, blur: look.centerDelay } : null)) : null;
          const behind = (delay: number) => (delay !== 0 ? full(clamp01(lagged(value, t, delay, rejoined) ?? 1)) : p);
          const pr = lag ? behind(lag.fade) : p, pb = lag ? behind(lag.blur) : p, from = lag?.scale ?? look.scale;
          const scale = k * (reduced ? 1 : from + (1 - from) * pb), own = rem(pb, look.enterClear) ** sharpen * peakOf(region) * Math.max(0, 1 + (lag?.soften ?? 0) * (1 - pb));
          const lagOp = pr ** (entering ? (lag?.power ?? fade) : (look.regionExitFade[region] ?? fade)), lead = lag?.lead ?? 0;
          const d = blend(slot, {
            ...unused, opacity: reduced ? reducedOpacity(pr) : lead > 0 ? Math.max(lagOp, Math.min(lead, p ** fade)) : lagOp,
            blur: reduced ? 0 : Math.sqrt(Math.max(0, own * own - shared * shared)) / Math.max(scale, 0.05),
            x: settle(centre.x * (sx - 1)), y: settle(centre.y * (sy - 1) + dropY), sx: scale, sy: scale, lift: reduced ? 0 : (lag?.lift ?? 0) * (1 - pb), follow: 0,
            skirt: skirt && !reduced && Skirts.canCopy(el) ? skirtWeight(skirt, own, !entering) * look.skirt : 0,
          });
          if (!d) continue;
          const wide = d.skirt, shift = `translate(${d.x}px, ${d.y}px)`;
          el.style.opacity = `${wide > 0 ? d.opacity * (1 - wide * dim) : d.opacity}`;
          writeBlur(el, d.blur);
          el.style.transform = d.lift > 0.005 ? `${shift} translate(0px, ${(-d.lift).toFixed(2)}px) scale(${d.sy})` : `${shift} scale(${d.sy})`;
          if (wide > 0) skirted.push({ element: el, opacity: d.opacity * wide });
        }
        const clipSlot = map.expandedClip, view = map.expanded;
        const echo = skirt && clipSlot && view && skirted.length > 0 ? echoes.echo(clipSlot, map.root, true, [view, ...regionSlots.flatMap(([s]) => map[s] ?? [])]) : null;
        if (skirt && echo && clipSlot && view) {
          echo.node.style.filter = `blur(${Math.sqrt(Math.max(0, skirt.width ** 2 - (rootDrawn?.blur ?? 0) ** 2)).toFixed(2)}px)`;
          const clipCopy = echo.parts.get(clipSlot), viewCopy = echo.parts.get(view);
          if (clipCopy) clipCopy.style.clipPath = clipSlot.style.clipPath;
          if (viewCopy) viewCopy.style.transform = view.style.transform;
          for (const [slot] of regionSlots) {
            const el = map[slot], copy = el ? echo.parts.get(el) : undefined;
            if (!el || !copy) continue;
            Object.assign(copy.style, { opacity: `${skirted.find((e) => e.element === el)?.opacity ?? 0}`, filter: "none", transform: el.style.transform });
          }
        }
      }
      const hidden = presenceGone && (!entering || drawnMax <= 0.001);
      if (drawn) drawn.shown = !hidden; else map.root.style.visibility = hidden ? "hidden" : "visible";
    }
    if (!sink) echoes.end();
  }, []);
  const draw = useCallback((nowMs: number, still = false, sink: DrawSink | null = null) => {
    const anim = shape.current; if (!anim) return;
    const { metrics: m } = live.current, width = islandScreenWidth(stageWidthRef.current, m), t = nowMs / 1000;
    const frame = frameAt(anim, t, width, m), clipPath = frame.paths.pill ? `path("${frame.paths.clip}")` : "none";
    if (!sink) drawShape(frame);
    drawLayers(frame, t, width, clipPath, still, sink);
  }, [drawShape, drawLayers]);
  const tick = useCallback((nowMs: number) => {
    draw(nowMs);
    const t = nowMs / 1000;
    let rest = shape.current ? shapeAtRest(shape.current, t) : true;
    for (const [key, value] of presence.current) {
      const settled0 = value.isAtRest(value.target === 1 && !live.current.reduced ? t - lagOf(looks.current.get(key)) : t);
      rest = rest && settled0;
      const carry = carries.current.get(key);
      if (carry?.weight.isAtRest(t)) carries.current.delete(key); else if (carry) rest = false;
      if (settled0 && !carries.current.has(key) && value.target === 0 && leavingKeys.current.includes(key) && !removing.current.has(key)) {
        removing.current.add(key);
        setLeaving((l) => l.filter((x) => x.key !== key));
      }
    }
    for (const map of [bubbleSettles, bubbleEnters, trailingEnters, bubbleExits, partSteps, leavingSlides]) for (const v of map.current.values()) rest = v.isAtRest(t) && rest;
    if (rest) { draw(nowMs, true); unsubscribe.current?.(); unsubscribe.current = null; }
  }, [draw]);
  const run = useCallback(() => { if (!unsubscribe.current) unsubscribe.current = live.current.clock.onFrame(tick); }, [tick]);
  const sample = useCallback((nowMs: number, carried: boolean) => { const sink: DrawSink = { carried, layers: new Map() }; draw(nowMs, false, sink); return sink.layers; }, [draw]);
  const carryOver = useCallback((before: readonly [Map<string, LayerDraw>, Map<string, LayerDraw>, Map<string, LayerDraw>] | null, changedAt: number, mode: MotionMode, timing: ContentMotion, minResp: number) => {
    if (mode !== "spring") { carries.current.clear(); capHolds.current.clear(); return; }
    if (!before) return;
    const [shownAt, shownEarlier, shownEarliest] = before, cur = live.current.contentKey;
    for (const [k, was] of shownAt) {
      if (!was.shown) capHolds.current.delete(k);
      else if (k === cur || was.capTravel !== null) capHolds.current.set(k, was.capTravel);
      else capHolds.current.delete(k);
    }
    const after = sample(changedAt, false), later = sample(changedAt + speedStep * 1000, false), latest = sample(changedAt + 2 * speedStep * 1000, false);
    for (const [key, now] of after) {
      const was = shownAt.get(key), resp = key === cur ? timing.enter.response : timing.exit.response, slotCarries = new Map<SlotName, SlotCarry>();
      if (was?.shown && resp > 0) {
        for (const [name, dNow] of now.slots) {
          const dBefore = was.slots.get(name);
          if (!dBefore || (dBefore.opacity <= 0.001 && dNow.opacity <= 0.001)) continue;
          const delta = carryOf(dBefore, dNow); if (!delta) continue;
          const b1 = shownEarlier.get(key)?.slots.get(name), b2 = shownEarliest.get(key)?.slots.get(name), a1 = later.get(key)?.slots.get(name), a2 = latest.get(key)?.slots.get(name);
          const ratio = key !== cur && dBefore.opacity > 0.001 && dBefore.opacity < dNow.opacity ? dBefore.opacity / dNow.opacity : null;
          let speed: SlotDraw | null = null;
          if (b1 && b2 && a1 && a2) {
            const came = speedOf(dBefore, b1, b2, 1), goes = speedOf(dNow, a1, a2, -1);
            speed = { ...came };
            for (const f of slotDrawFields) speed[f] = f === "cap" && (dBefore.cap === 0 || dNow.cap === 0) ? 0 : came[f] - goes[f];
            if (ratio !== null) speed.opacity = (came.opacity - goes.opacity * ratio) / dNow.opacity;
          }
          slotCarries.set(name, { delta, speed, ratio });
        }
      } else if (was && !was.shown && now.shown && resp > 0) {
        for (const [name, dNow] of now.slots) {
          if (dNow.opacity <= 0.001) continue;
          const delta = carryOf({ ...dNow, opacity: 0 }, dNow);
          if (delta) slotCarries.set(name, { delta, speed: null, ratio: null });
        }
      }
      if (slotCarries.size === 0) { carries.current.delete(key); continue; }
      const resolve = Math.max(resp, minResp), weight = new AnimatedValue(1, 1e-4);
      weight.set(0, changedAt / 1000, { kind: "spring", spring: { response: resolve, dampingFraction: 1 } });
      carries.current.set(key, { weight, at: changedAt / 1000, omega: (2 * Math.PI) / resolve, slots: slotCarries });
    }
  }, [sample]);
  const retarget = useCallback(() => {
    const anim = shape.current; if (!anim) return;
    const p = live.current, m = p.metrics, changedAt = p.clock.now();
    const shownBefore = last.current.key !== null && last.current.key !== p.contentKey
      ? ([sample(changedAt, true), sample(changedAt - speedStep * 1000, true), sample(changedAt - 2 * speedStep * 1000, true)] as const) : null;
    const map = slots.current.get(p.contentKey) ?? {}, before = widths.current.get(p.contentKey);
    const stable = (n: number, prev: number | undefined) => (prev !== undefined && Math.abs(n - prev) < 0.05 ? prev : n);
    const measure: ContentMeasure = {
      leading: stable(contentWidth(map.leading), before?.leading), trailing: stable(contentWidth(map.trailing), before?.trailing),
      attached: stable(contentWidth(map.attached), before?.attached), detached: stable(contentWidth(map.detached), before?.detached),
      split: map.splitAttachedLeading !== undefined ? {
        attached: { leading: stable(contentWidth(map.splitAttachedLeading), before?.split?.attached.leading), trailing: stable(contentWidth(map.splitAttachedTrailing), before?.split?.attached.trailing) },
        detached: { leading: stable(contentWidth(map.splitDetachedLeading), before?.split?.detached.leading), trailing: stable(naturalWidth(map.splitDetachedTrailing), before?.split?.detached.trailing) },
      } : null,
      expandedHeight: usedHeight(map.expandedInner),
    };
    const splitShape = splitLayout(measure, m);
    if (splitShape && measure.split) fitSlot(map.splitDetachedTrailing, measure.split.detached.trailing, bubbleTrailing(measure.split.detached, splitShape.bubbleRight - splitShape.bubbleLeft, m).room);
    widths.current.set(p.contentKey, {
      ...measure, useSplit: splitShape !== null,
      regions: p.presentation.kind === "expanded" ? { leading: regionCentre(map.expandedLeading), center: regionCentre(map.expandedCenter), trailing: regionCentre(map.expandedTrailing), bottom: regionCentre(map.expandedBottom) } : noRegions,
    });
    const width = islandScreenWidth(stageWidthRef.current, m), target = shapeTarget(p.presentation.kind, measure, width, m), prev = last.current;
    const keyChanged = prev.key !== p.contentKey, change = p.change, changeStamped = change !== null && change.id !== prev.changeId;
    const instant = prev.key === null || (changeStamped && change.instant) || prev.width !== width;
    const startMs = (keyChanged || changeStamped) && change !== null ? change.at : p.clock.now(), pressChanged = prev.pressed !== p.pressed, joining = p.joining ?? null;
    if (joining !== prev.joining) {
      last.current = { ...prev, joining };
      if (joining !== null || !keyChanged) leadJoin(anim, { joinAt: joining === null ? null : joining / 1000, t: p.clock.now() / 1000, idleRight: shapeTarget("idle", emptyMeasure, width, m).right, restLeft: prev.target?.bubbleLeft ?? anim.bubbleLeft.target, motion: p.motion, mode: instant ? "instant" : p.reduced ? "reduced" : "spring" });
      if (!keyChanged) {
        const join = contentMotion(p.motion, shapeTransition("minimal", "expanded", { swap: true, swelling: true, alert: false })).bubbleExit;
        if (joining !== null && join && join.delay < 0 && !p.reduced && !instant) { const out = new AnimatedValue(1, 0.001); out.set(0, joining / 1000, bubbleCut(join)); bubbleExits.current.set(p.contentKey, out); }
        else bubbleExits.current.delete(p.contentKey);
      }
    }
    const handingOff = p.handingOff ?? false;
    if (handingOff !== last.current.handingOff) last.current = { ...last.current, handingOff };
    if (p.alerting !== last.current.alerting) last.current = { ...last.current, alerting: p.alerting };
    if (!keyChanged && !instant && !pressChanged && sameTarget(prev.target, target)) return;
    const { motion, reduced } = p, mode: MotionMode = instant ? "instant" : reduced ? "reduced" : "spring", toKind = p.presentation.kind;
    const transition = shapeTransition(prev.kind, toKind, { swap: prev.activityId !== null && p.activityId !== null && prev.activityId !== p.activityId, swelling: prev.pressed !== null, alert: prev.alerting });
    const t0 = startMs / 1000 + (mode === "spring" && keyChanged && prev.alerting ? motion.lag[transition] : 0);
    rests.current.set(p.contentKey, target);
    const absorbing = absorbsBubble(anim, { transition, target, t0 });
    const sameShape = transition === "resize" && mode === "spring" && !pressChanged && sameTarget(prev.target, target);
    if ((keyChanged && !sameShape) || !sameTarget(prev.target, target) || instant) retargetShape(anim, { transition, target, idle: shapeTarget("idle", emptyMeasure, width, m), t0, motion, mode });
    if (pressChanged && !(prev.pressed !== null && keyChanged)) retargetPress(anim, { pressed: p.pressed, style: p.pressStyle, t: p.clock.now() / 1000, motion, metrics: m, mode, idle: toKind === "idle" });
    if (keyChanged) {
      const base = contentMotion(motion, transition), { bubbleEnter: _b, ...unbubbled } = base;
      void _b;
      const variant: ContentMotion = absorbing && base.absorb ? { ...base, ...base.absorb } : prev.alerting && base.afterAlert ? { ...unbubbled, ...base.afterAlert } : prev.handingOff && base.afterHandoff ? { ...base, ...base.afterHandoff } : base;
      const { from: wideFrom = Number.MAX_VALUE, ...wideLook } = base.wide ?? {};
      const timing: ContentMotion = target.right - target.left >= wideFrom ? { ...variant, ...wideLook } : variant;
      const tween: Transition = { kind: "tween", duration: motion.reduced.duration };
      const fade = (sp: DelayedSpring): Transition => (mode === "instant" ? { kind: "instant" } : mode === "reduced" ? tween : { kind: "spring", spring: sp, delay: sp.delay });
      const current = presence.current.get(p.contentKey) ?? new AnimatedValue(0, 0.001);
      presence.current.set(p.contentKey, current);
      const look: LayerLook = { ...defaultLook(m), ...definedProps(timing), trailingEnterClear: timing.trailingEnterClear ?? timing.enterClear ?? 0, bubbleSettle: timing.bubbleSettle?.depth ?? 0 } as LayerLook;
      looks.current.set(p.contentKey, look);
      const lagSpan = lagOf(look);
      const shownSince = Array.from({ length: 9 }, (_, i) => current.valueAt(changedAt / 1000 - (lagSpan * i) / 8)).some((v) => v > 0.001);
      if (mode === "spring" && shownSince) rejoins.current.add(p.contentKey); else rejoins.current.delete(p.contentKey);
      for (const col of [cutting, removing, bubbleExits, bubbleEnters, trailingEnters, bubbleSettles, partSteps, leavingSlides]) col.current.delete(p.contentKey);
      if (mode === "spring") {
        if (timing.trailingEnter) { const v = new AnimatedValue(clamp01(current.valueAt(t0)), 0.001); v.set(1, t0, fade(timing.trailingEnter)); trailingEnters.current.set(p.contentKey, v); }
        if (timing.bubbleEnter) { const v = new AnimatedValue(clamp01(current.valueAt(t0)), 0.001); v.set(1, t0, fade(timing.bubbleEnter)); bubbleEnters.current.set(p.contentKey, v); }
        if (timing.bubbleSettle && timing.bubbleSettle.depth > 0) { const v = new AnimatedValue(0, 0.001); v.set(1, t0, fade(timing.bubbleSettle)); bubbleSettles.current.set(p.contentKey, v); }
        if (timing.partStep) { const v = new AnimatedValue(0, 0.001); v.set(1, t0, { kind: "tween", duration: 0, delay: timing.partStep.at }); v.set(0, t0, { kind: "spring", spring: timing.partStep.spring, delay: timing.partStep.at }); partSteps.current.set(p.contentKey, v); }
      }
      current.set(1, t0, fade(timing.enter));
      const { from: exitWideFrom = Number.MAX_VALUE, ...exitWideLook } = timing.exitWide ?? {};
      const exitLook: LayerLook = prev.kind === "compact" && prev.target !== null && prev.target.right - prev.target.left >= exitWideFrom ? { ...look, ...definedProps(exitWideLook) } as LayerLook : look;
      for (const key of leavingKeys.current) {
        const lp = presence.current.get(key);
        if (timing.bubbleExit) {
          const out = new AnimatedValue(clamp01(Math.min(lp?.valueAt(t0) ?? 1, bubbleExits.current.get(key)?.valueAt(t0) ?? 1)), 0.001);
          out.set(0, t0, mode === "spring" ? bubbleCut(timing.bubbleExit) : fade(timing.bubbleExit));
          bubbleExits.current.set(key, out);
        }
        const was = looks.current.get(key);
        if (mode !== "spring") leavingSlides.current.delete(key);
        else if (was && lp && lp.target === 1) {
          leavingSlides.current.delete(key);
          const rj = rejoins.current.has(key);
          const slideAt = (tm: number) => was.trailingSlide * (1 - enteringTrailing(lp, trailingEnters.current.get(key), was.trailingDelay, tm, rj)) ** was.trailingSlidePower;
          const off = was.trailingSlide !== 0 ? slideAt(t0) : 0;
          if (Math.abs(off) > 0.005) {
            const sl = new AnimatedValue(off, 0.005);
            sl.set(0, t0, { kind: "spring", spring: { response: Math.max(timing.exit.response, motion.content.carryResponseMin), dampingFraction: 1 } }, { value: off, velocity: (off - slideAt(t0 - speedStep)) / speedStep });
            leavingSlides.current.set(key, sl);
          }
        }
        const comingIn = was !== undefined && lp?.target === 1 && full(clamp01(lp.valueAt(t0))) < 1;
        const goingAlready = lp?.target === 0, nearCut = mode === "spring" && timing.exit.response < motion.content.carryResponseMin;
        const keepsExit = goingAlready && mode === "spring" && (nearCut || cutting.current.has(key));
        if (!keepsExit) { lp?.set(0, t0, fade(timing.exit)); if (nearCut) cutting.current.add(key); else cutting.current.delete(key); }
        if (!(keepsExit && was)) looks.current.set(key, { ...exitLook, bubbleDelay: 0, trailingDelay: 0, centerDelay: 0, regions: {}, clipFollow: (comingIn || (was !== undefined && goingAlready)) && mode === "spring" ? was.clipFollow : 0 });
        const leavingRoot = slots.current.get(key)?.root;
        if (leavingRoot && typeof document !== "undefined" && leavingRoot.contains(document.activeElement)) pillHit.current?.focus({ preventScroll: true });
      }
      carryOver(shownBefore, changedAt, mode, timing, motion.content.carryResponseMin);
    }
    last.current = { key: p.contentKey, kind: toKind, changeId: change?.id ?? null, width, target, pressed: p.pressed, joining, activityId: p.activityId, alerting: p.alerting, handingOff };
    draw(p.clock.now());
    run();
  }, [draw, run, sample, carryOver]);
  useLayoutEffect(() => { retarget(); });
  useLayoutEffect(() => {
    const keep = new Set([contentKey, ...visibleLeaving.map((l) => l.key)]);
    for (const ref of [presence, bubbleExits, bubbleEnters, trailingEnters, bubbleSettles, partSteps, leavingSlides, carries, capHolds, looks, rests, slots]) {
      for (const k of [...ref.current.keys()]) if (!keep.has(k)) ref.current.delete(k);
    }
    for (const ref of [rejoins, cutting, removing]) for (const k of [...ref.current]) if (!keep.has(k)) ref.current.delete(k);
  });
  useLayoutEffect(() => {
    const el = root.current; if (!el) return;
    setContainerWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const map = slots.current.get(contentKey);
    const observed = (["leading", "trailing", "expandedInner", "expandedLeading", "expandedCenter", "expandedTrailing", "expandedBottom", "splitAttachedLeading", "splitAttachedTrailing", "splitDetachedLeading", "splitDetachedTrailing"] as const)
      .map((k) => map?.[k]).filter((el): el is HTMLElement => el !== undefined);
    if (observed.length === 0) return;
    const obs = new ResizeObserver(() => retarget());
    for (const el of observed) obs.observe(el);
    return () => obs.disconnect();
  }, [contentKey, retarget]);
  useLayoutEffect(() => () => { unsubscribe.current?.(); unsubscribe.current = null; skirts.current.clear(); }, []);
  const [initialPaths] = useState(() => frameAt(shape.current ?? createShapeAnimation(shapeTarget("idle", emptyMeasure, metrics.screen.width, metrics), metrics), 0, metrics.screen.width, metrics).paths);
  const setRoot = useCallback((el: HTMLDivElement | null) => { root.current = el; live.current.rootRef?.(el); }, []);
  const keyDown = (target: PressTarget) => (e: KeyboardEvent<HTMLButtonElement>) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); interaction?.onActivate(target); } };
  const layers: Layer[] = [...visibleLeaving, { key: contentKey, presentation }];
  const initialUnion = unionShapePath(initialPaths);
  return (
    <div ref={setRoot} role="region" aria-label={props.regionLabel} data-islandcn="" data-presentation={presentation.kind} className={props.className}
      style={{ position: props.placement === "viewport" ? "fixed" : "absolute", top: 0, left: 0, right: 0, height: 0, zIndex: 50, pointerEvents: "none", ...props.style }}>
      <style href="islandcn-surface" precedence="islandcn">{surfaceCss}</style>
      <div style={{ position: "absolute", top: 0, left: "50%", width: stageWidth, height: stageHeight, marginLeft: -stageWidth / 2 }}>
        <div ref={shadowPillRest} aria-hidden="true" style={shadowBox} />
        <div ref={shadowPillExp} aria-hidden="true" style={shadowBox} />
        <div ref={shadowBubbleRest} aria-hidden="true" style={shadowBox} />
        <div ref={shadowBubbleExp} aria-hidden="true" style={shadowBox} />
        <div ref={glass} aria-hidden="true" data-islandcn-glass="" style={{ position: "absolute", inset: 0, pointerEvents: "none", clipPath: initialUnion ? `path("${initialUnion}")` : "none" }} />
        <svg aria-hidden="true" width={stageWidth} height={stageHeight} viewBox={`0 0 ${stageWidth} ${stageHeight}`} shapeRendering="geometricPrecision" style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none" }}>
          <defs>
            <linearGradient id={sheenId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--la-island-sheen-top, rgba(255, 255, 255, 0.62))" />
              <stop offset="50%" stopColor="var(--la-island-sheen-mid, rgba(255, 255, 255, 0.14))" />
              <stop offset="100%" stopColor="var(--la-island-sheen-bottom, rgba(209, 209, 214, 0.18))" />
            </linearGradient>
            <linearGradient id={rimId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--la-island-rim-top, rgba(255, 255, 255, 0.95))" />
              <stop offset="32%" stopColor="var(--la-island-sheen-mid, rgba(255, 255, 255, 0.14))" />
              <stop offset="72%" stopColor="transparent" />
              <stop offset="100%" stopColor="var(--la-island-rim-bottom, rgba(60, 60, 67, 0.07))" />
            </linearGradient>
            <mask id={outerMaskId} maskUnits="userSpaceOnUse" x={-16} y={-16} width={stageWidth + 32} height={stageHeight + 32}>
              <rect x={-16} y={-16} width={stageWidth + 32} height={stageHeight + 32} fill="#fff" />
              <path ref={omPill} d={initialPaths.pill} fill="#000" />
              <path ref={omBridge} d={initialPaths.bridge} fill="#000" />
              <path ref={omBubble} d={initialPaths.bubble} fill="#000" />
            </mask>
            <clipPath id={innerClipId}>
              <path ref={icPill} d={initialPaths.pill} />
              <path ref={icBubble} d={initialPaths.bubble} />
            </clipPath>
          </defs>
          <g fill={`url(#${sheenId})`}>
            <path ref={svgPill} d={initialPaths.pill} /><path ref={svgBridge} d={initialPaths.bridge} /><path ref={svgBubble} d={initialPaths.bubble} />
          </g>
          <g clipPath={`url(#${innerClipId})`} fill="none" stroke={`url(#${rimId})`} strokeWidth={1.25} strokeLinejoin="round">
            <path ref={irPill} d={initialPaths.pill} /><path ref={irBubble} d={initialPaths.bubble} />
          </g>
          <g mask={`url(#${outerMaskId})`} fill="none" stroke="var(--la-island-border, rgba(60, 60, 67, 0.13))" strokeWidth={1} strokeLinejoin="round">
            <path ref={kPill} d={initialPaths.pill} /><path ref={kBridge} d={initialPaths.bridge} /><path ref={kBubble} d={initialPaths.bubble} />
          </g>
        </svg>
        {interaction ? (
          <button ref={pillHit} type="button" data-islandcn-hit="pill" aria-label={interaction.pillLabel ?? undefined} aria-hidden={interaction.pillLabel === null || undefined}
            tabIndex={interaction.pillLabel === null ? -1 : undefined} aria-expanded={interaction.expanded} style={{ pointerEvents: interaction.pillLabel === null ? "none" : "auto" }}
            onPointerDown={(e) => interaction.onPressStart("pill", e)} onPointerUp={(e) => interaction.onPressEnd(e)}
            onPointerCancel={() => interaction.onPressCancel()} onPointerLeave={() => interaction.onPressCancel()} onContextMenu={(e) => e.preventDefault()} onKeyDown={keyDown("pill")} />
        ) : null}
        {interaction?.bubbleLabel ? (
          <button ref={bubbleHit} type="button" data-islandcn-hit="bubble" aria-label={interaction.bubbleLabel} style={{ pointerEvents: "auto", display: "none" }}
            onPointerDown={(e) => interaction.onPressStart("bubble", e)} onPointerUp={(e) => interaction.onPressEnd(e)}
            onPointerCancel={() => interaction.onPressCancel()} onPointerLeave={() => interaction.onPressCancel()} onContextMenu={(e) => e.preventDefault()} onKeyDown={keyDown("bubble")} />
        ) : null}
        <div ref={content} style={{ position: "absolute", inset: 0, pointerEvents: "none", color: "var(--la-island-ink-primary, #1c1c1e)", fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "Geist", system-ui, sans-serif', WebkitFontSmoothing: "antialiased", fontSize: 15, lineHeight: 1.25, clipPath: initialPaths.pill ? `path("${initialPaths.clip}")` : undefined }}>
          {layers.map((l) => <IslandLayer key={l.key} presentation={l.presentation} register={(sl, el) => register(l.key, sl, el)} metrics={metrics} expandedWidth={expandedWidth} leaving={l.key !== contentKey} />)}
        </div>
        {metrics.sensor.opacity > 0 ? (
          <svg aria-hidden="true" data-islandcn-sensor="" width={stageWidth} height={stageHeight} viewBox={`0 0 ${stageWidth} ${stageHeight}`} shapeRendering="geometricPrecision" style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none", opacity: metrics.sensor.opacity }}>
            <path d={continuousRectPath(stageWidth / 2 - metrics.idle.width / 2 + 0.5, metrics.top + 0.5, metrics.idle.width - 1, metrics.idle.height - 1, metrics.idle.height / 2 - 0.5, metrics.corner.smoothing)} fill="var(--la-island-glass-bg, #000)" />
          </svg>
        ) : null}
      </div>
      <span aria-live="polite" style={srOnly}>{props.liveLabel}</span>
    </div>
  );
};
