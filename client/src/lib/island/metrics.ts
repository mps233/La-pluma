export interface KeylineFadePoint { luma: number; share: number; }
export interface IslandMetricsShape {
  screen: { width: number; height: number }; top: number; idle: { width: number; height: number }; corner: { smoothing: number };
  compact: { height: number; sensorWidth: number; edgePadding: number; innerPadding: { leading: number; trailing: number }; maxSlotWidth: number; maxWidth: number; balance: number };
  minimal: { height: number; attached: { outerPadding: number; innerPadding: number }; detached: { padding: number; minWidth: number }; gap: number };
  split: { attached: { outerPadding: number; gap: number; innerPadding: number }; detached: { outerPadding: number; gap: number; trailingPadding: number; width: number; slotGap: number; slotEnd: number }; maxSpan: number };
  expanded: {
    sideInset: number; top: number; minHeight: number; maxHeight: number; radius: number; cornerAspect: number; cornerExponent: number;
    padding: { top: number; side: number; bottom: number; trailing?: number }; bottomInset: number; centerTop: number; rowGap: number;
    shadow: { offsetY: number; blur: number; aspect: number; opacity: number; tail: { offsetY: number; blur: number; aspect: number; strength: number }; pull: { side: number; top: number; bottom: number; opacity: number }; grain: { levels: number; full: number } };
  };
  contentClip: { radius: number; chamfer: number }; press: { squish: number; swell: number; bubbleSwell?: number };
  bridge: { handleSize: number; spread: number; maxGap: number };
  content: { blur: number; scale: number; follow: number; followMin: number; followMax: number };
  sensor: { opacity: number }; keyline: { width: number; alpha: number; fullUntil: number; noneFrom: number; expandedDim: number; ramp: number };
}
export type IslandMetrics = IslandMetricsShape;
export const islandMetrics = {
  screen: { width: 402, height: 874 }, top: 13.91, idle: { width: 94.85, height: 36.84 },
  compact: { height: 36.85, sensorWidth: 94.85, edgePadding: 7.18, innerPadding: { leading: -0.18, trailing: 0.07 }, maxSlotWidth: 72, maxWidth: 260, balance: 0.7475 },
  minimal: { height: 36.85, attached: { outerPadding: 7.09, innerPadding: 8.4 }, detached: { padding: 6.42, minWidth: 36.85 }, gap: 7.82 },
  split: { attached: { outerPadding: 6.59, gap: 6.15, innerPadding: 8.18 }, detached: { outerPadding: 6.42, gap: 12, trailingPadding: 13.09, width: 62.18, slotGap: 6.085, slotEnd: 7.175 }, maxSpan: 290 },
  corner: { smoothing: 0.72 },
  expanded: {
    sideInset: 13.83, top: 13.83, minHeight: 84, maxHeight: 180, radius: 47.9, cornerAspect: 1, cornerExponent: 2,
    padding: { top: 18.18, side: 18.5, trailing: 17.81, bottom: 18.35 }, bottomInset: 0, centerTop: 1.33, rowGap: 8,
    shadow: { offsetY: 10.7, blur: 30.76, aspect: 1.018, opacity: 0.3533, tail: { offsetY: 23.43, blur: 81.03, aspect: 1.084, strength: 0.0922 }, pull: { side: 0.14, top: 0.083, bottom: 0.276, opacity: 0.3533 }, grain: { levels: 0.6, full: 0.004 } },
  },
  contentClip: { radius: 34.4, chamfer: 0 }, press: { squish: 0.09, swell: 0.187, bubbleSwell: 0.0622 },
  bridge: { handleSize: 2.4, spread: 0.3, maxGap: 5 }, content: { blur: 8, scale: 0.85, follow: 1, followMin: 0.2, followMax: 2.5 },
  sensor: { opacity: 1 }, keyline: { width: 1.5, alpha: 0.16, fullUntil: 0.04, noneFrom: 0.17, expandedDim: 0.07, ramp: 6 },
} as const satisfies IslandMetricsShape;
export const keylineFade = [{ luma: 0.0706, share: 0.328 }, { luma: 0.1104, share: 0.109 }] as const satisfies readonly KeylineFadePoint[];
