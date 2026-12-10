import type { IslandMetrics } from "./metrics";
import type { ShapeTransition } from "./motion";
import type { PresentationKind } from "./types";
export interface ShapeTarget { left: number; right: number; top: number; height: number; radius: number; bubbleLeft: number; bubbleRight: number; bubbleHeight: number; }
export interface SlotPair { leading: number; trailing: number; }
export interface ContentMeasure { leading: number; trailing: number; attached: number; detached: number; split: { attached: SlotPair; detached: SlotPair } | null; expandedHeight: number; }
export const emptyMeasure: ContentMeasure = { leading: 0, trailing: 0, attached: 0, detached: 0, split: null, expandedHeight: 0 };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const islandScreenWidth = (containerWidth: number, m: IslandMetrics) => (containerWidth > 0 ? Math.min(containerWidth, m.screen.width) : m.screen.width);
export const expandedWidth = (screenWidth: number, m: IslandMetrics) => screenWidth - 2 * m.expanded.sideInset;
const hiddenBubble = (right: number, height: number) => ({ bubbleLeft: right - height, bubbleRight: right, bubbleHeight: 0 });
export const splitLayout = (measure: ContentMeasure, m: IslandMetrics) => {
  if (!measure.split) return null;
  const s = m.split, sensor = m.compact.sensorWidth / 2, { attached, detached } = measure.split;
  const pair = (slots: SlotPair, gap: number) => slots.leading + slots.trailing + (slots.leading > 0 && slots.trailing > 0 ? gap : 0);
  const attachedWidth = s.attached.outerPadding + pair(attached, s.attached.gap) + s.attached.innerPadding;
  const bubbleWidth = s.detached.width > 0 && detached.trailing > 0 ? s.detached.width
    : Math.max(m.minimal.detached.minWidth, s.detached.outerPadding + pair(detached, s.detached.gap) + (detached.trailing > 0 ? s.detached.trailingPadding : s.detached.outerPadding));
  const left = -(sensor + attachedWidth), bubbleLeft = sensor + m.minimal.gap, bubbleRight = bubbleLeft + bubbleWidth;
  return bubbleRight - left > s.maxSpan ? null : { left, right: sensor, bubbleLeft, bubbleRight };
};
export const bubbleTrailing = (detached: SlotPair, bubbleWidth: number, m: IslandMetrics) => {
  const d = m.split.detached;
  if (d.width <= 0) return { width: detached.trailing, fromRight: d.trailingPadding + detached.trailing / 2, room: Number.POSITIVE_INFINITY };
  const start = d.outerPadding + detached.leading + d.slotGap, end = bubbleWidth - d.slotEnd, room = Math.max(0, end - start);
  return { width: Math.min(detached.trailing, room), fromRight: bubbleWidth - (start + end) / 2, room };
};
export const shapeTarget = (kind: PresentationKind, measure: ContentMeasure, screenWidth: number, m: IslandMetrics): ShapeTarget => {
  const top = m.top;
  if (kind === "idle") {
    const { width, height } = m.idle;
    return { left: -width / 2, right: width / 2, top, height, radius: height / 2, ...hiddenBubble(width / 2, height) };
  }
  if (kind === "compact") {
    const c = m.compact, sensor = c.sensorWidth / 2;
    const side = (slot: number, inner: number) => (slot > 0 ? inner + Math.min(slot, c.maxSlotWidth) + c.edgePadding : 0);
    let leading = side(measure.leading, c.innerPadding.leading), trailing = side(measure.trailing, c.innerPadding.trailing);
    if (leading > 0 && trailing > 0 && c.balance > 0) {
      const l = leading;
      leading = Math.max(l, trailing * c.balance);
      trailing = Math.max(trailing, l * c.balance);
    }
    const left = -Math.min(sensor + leading, c.maxWidth / 2), right = Math.min(sensor + trailing, c.maxWidth / 2);
    return { left, right, top, height: c.height, radius: c.height / 2, ...hiddenBubble(right, c.height) };
  }
  if (kind === "minimal") {
    const mm = m.minimal, sensor = m.compact.sensorWidth / 2, split = splitLayout(measure, m);
    if (split) return { ...split, top, height: mm.height, radius: mm.height / 2, bubbleHeight: mm.height };
    const left = measure.attached > 0 ? -(sensor + mm.attached.innerPadding + measure.attached + mm.attached.outerPadding) : -sensor;
    const bubbleWidth = Math.max(mm.detached.minWidth, measure.detached + 2 * mm.detached.padding);
    return { left, right: sensor, top, height: mm.height, radius: mm.height / 2, bubbleLeft: sensor + mm.gap, bubbleRight: sensor + mm.gap + bubbleWidth, bubbleHeight: mm.height };
  }
  const e = m.expanded, half = expandedWidth(screenWidth, m) / 2;
  const height = clamp(measure.expandedHeight + e.padding.top + e.padding.bottom, e.minHeight, e.maxHeight);
  return { left: -half, right: half, top: e.top, height, radius: e.radius, ...hiddenBubble(half, m.compact.height) };
};
export const shapeTransition = (from: PresentationKind, to: PresentationKind, o: { swap: boolean; swelling: boolean; alert: boolean }): ShapeTransition => {
  if (from === to) return "resize";
  if (to === "expanded") return from === "idle" ? "appearExpand" : from === "minimal" || o.swap ? "swap" : o.swelling ? "pressExpand" : "expand";
  if (from === "expanded") return to === "minimal" ? "collapseSplit" : to === "idle" ? "dismiss" : o.alert ? "alertCollapse" : "collapse";
  return to === "idle" ? "dismiss" : from === "idle" ? "appear" : to === "minimal" ? "split" : "unsplit";
};
