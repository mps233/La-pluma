"use client";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { IslandClock } from "./clock";
import { type IslandMetrics, type KeylineFadePoint, keylineFade } from "./metrics";
import type { IslandMotion } from "./motion";
import type { IslandStore } from "./store";
import type { ReducedMotionSetting } from "./types";
export interface IslandContextValue { store: IslandStore; clock: IslandClock; metrics: IslandMetrics; motion: IslandMotion; reducedMotion: ReducedMotionSetting; }
export const IslandContext = createContext<IslandContextValue | null>(null);
export const useIslandContext = (): IslandContextValue | null => useContext(IslandContext);
const media = (q: string) => [
  (onChange: () => void) => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
    const m = window.matchMedia(q); m.addEventListener("change", onChange);
    return () => m.removeEventListener("change", onChange);
  },
  () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(q).matches,
] as const;
const [subReduced, getReduced] = media("(prefers-reduced-motion: reduce)");
const [subDark, getDark] = media("(prefers-color-scheme: dark)");
export const useReducedMotion = (setting: ReducedMotionSetting): boolean => {
  const sys = useSyncExternalStore(subReduced, getReduced, () => false);
  return setting === "always" ? true : setting === "never" ? false : sys;
};
export type KeylineSetting = "auto" | "on" | "off";
export const colourLuma = (colour: string): number | null => {
  const v = colour.trim().toLowerCase();
  let rgb: [number, number, number] | null = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/.exec(v);
  if (hex?.[1]) {
    const [r, g, b] = (hex[1].length === 3 ? [...hex[1]].map((d) => d + d) : (hex[1].match(/../g) ?? [])).map((d) => Number.parseInt(d, 16));
    if (r !== undefined && g !== undefined && b !== undefined) rgb = [r, g, b];
  }
  const fn = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/.exec(v);
  if (fn) rgb = [Number(fn[1]), Number(fn[2]), Number(fn[3])];
  return rgb ? (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 : null;
};
export const keylineAlphaFor = (luma: number, m: IslandMetrics): number => {
  const k = m.keyline;
  if (Number.isNaN(luma) || luma >= k.noneFrom) return 0;
  if (luma <= k.fullUntil) return k.alpha;
  let from: KeylineFadePoint = { luma: k.fullUntil, share: 1 };
  for (const pt of keylineFade) {
    if (pt.luma <= from.luma || pt.luma >= k.noneFrom) continue;
    if (luma <= pt.luma) return k.alpha * from.share * (pt.share / from.share) ** ((luma - from.luma) / (pt.luma - from.luma));
    from = pt;
  }
  return k.alpha * from.share * (1 - (luma - from.luma) / (k.noneFrom - from.luma));
};
export const useKeyline = (setting: KeylineSetting, backdrop: string | undefined, m: IslandMetrics): number => {
  const dark = useSyncExternalStore(subDark, getDark, () => false);
  if (setting === "off") return 0;
  const luma = backdrop === undefined ? null : colourLuma(backdrop);
  return luma !== null ? keylineAlphaFor(luma, m) : setting === "on" || dark ? m.keyline.alpha : 0;
};
