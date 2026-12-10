import type { SpringConfig } from "./spring";
export interface DelayedSpring extends SpringConfig { delay: number; }
export interface CornerLead extends DelayedSpring { trailing?: { above: number; below: number }; }
export interface BubbleSettle extends DelayedSpring { depth: number; }
export type ExpandedRegion = "leading" | "center" | "trailing" | "bottom";
export interface NeckTip { length: number; reach: number; until: number; }
export interface RegionLag { fade: number; blur: number; soften?: number; lead?: number; peak?: number; scale?: number; lift?: number; power?: number; }
export interface TailLegs { lean: { by: number; at: number; max: number } & SpringConfig; settle: { at: number } & SpringConfig; }
export interface ShapeTail { width: TailLegs; height: TailLegs; top: TailLegs; }
export interface BlurSkirt { width: number; gain: number; max: number; floor: number; exitGain?: number; power?: number; dim?: number; tail?: number; }
export const shapeTransitions = ["appear", "expand", "pressExpand", "appearExpand", "swap", "collapse", "alertCollapse", "collapseSplit", "split", "unsplit", "dismiss", "resize"] as const;
export type ShapeTransition = (typeof shapeTransitions)[number];
export interface ContentMotion {
  enter: DelayedSpring; exit: DelayedSpring; bubbleExit?: DelayedSpring; bubbleExitAccent?: boolean; bubbleEnter?: DelayedSpring;
  trailingEnter?: DelayedSpring; trailingEnterBlur?: number; trailingScale?: number; enterGlow?: number;
  absorb?: Pick<ContentMotion, "enter" | "centerDelay" | "regions" | "clipFollow" | "regionBottomAnchor"> & { enterBlur?: number; exitFade?: number; exitSharpen?: number };
  afterHandoff?: Pick<ContentMotion, "enter" | "fade" | "regions">;
  wide?: { from: number } & Partial<Pick<ContentMotion, "scale" | "enterBlur" | "sharpen" | "trailingEnterBlur" | "trailingEnter" | "trailingScale" | "trailingEnterClear" | "enterGlow" | "leadingFade">>;
  exitWide?: { from: number } & Partial<Pick<ContentMotion, "scale" | "blur" | "exitScale" | "exitTravel" | "exitLeadingFade" | "exitBlur" | "exitSharpen" | "exitFade" | "anchor" | "trailingExitPower">>;
  afterAlert?: Partial<Pick<ContentMotion, "enter" | "bubbleEnter" | "bubbleDelay" | "bubbleFade" | "bubbleResolve" | "bubbleTrailingFade" | "bubbleTrailingSlide" | "bubbleBlur" | "bubbleSharpen" | "bubbleScale" | "bubbleSpread" | "bubbleHold" | "bubbleSettle">>;
  bubbleSettle?: BubbleSettle; blur: number; enterBlur: number; scale: number; fade: number; exitFade: number; bubbleDelay: number;
  trailingDelay: number; trailingExitPower: number; anchor: number; sharpen: number; leadingFade: number; skirt?: number;
  bubbleScale: number; bubbleSpread: number; bubbleStretch?: number; bubbleStretchPower?: number; bubbleOrigin?: number; bubbleHold?: number;
  bubbleResolve?: number; bubbleFade?: number; exitScale?: number; exitTravel?: number; exitLeadingFade?: number; enterScale?: number;
  enterSqueeze?: number; enterSqueezeOrigin?: number; enterNarrow?: number; trailingSlide?: number; trailingSlidePower?: number;
  enterClear?: number; trailingEnterClear?: number; clipFollow?: number; exitBlur?: number; bubbleExitBlur?: number; exitSharpen?: number;
  rowAnchor?: number; bubbleCap?: number; bubbleTrailingFade?: number; bubbleTrailingSlide?: { by: number; power: number };
  bubbleTrailingBlur?: { by: number; power: number }; bubbleBlur: number; bubbleSharpen: number; bubbleBlurMax?: number; bubbleLead?: number;
  bubbleLeadRamp?: number; bubbleLeadPower?: number; bubbleExitSlide?: number; bubbleExitSlidePower?: number; centerDelay: number;
  bottomAnchor?: number; trailingRide?: { by: number; max: number }; partStep?: { at: number; by: number; spring: SpringConfig };
  trailingExitAnchor?: number; follow?: number; regions?: Partial<Record<ExpandedRegion, RegionLag>>;
  regionExitFade?: Partial<Record<ExpandedRegion, number>>; regionBottomAnchor?: Partial<Record<ExpandedRegion, number>>;
}
export interface IslandMotionShape {
  shape: Record<ShapeTransition, SpringConfig>; appearWide?: { from: number; to: number; spring: SpringConfig };
  body: Record<ShapeTransition, DelayedSpring>; corner: Record<ShapeTransition, DelayedSpring>; cornerLead?: Partial<Record<ShapeTransition, CornerLead>>;
  viaIdle: Record<ShapeTransition, number>; collapseLift: number; retarget: { collapse: SpringConfig; alertCollapse: SpringConfig };
  tail: Record<ShapeTransition, ShapeTail>;
  bubble: {
    split: DelayedSpring; collapseSplit: DelayedSpring; unsplit: SpringConfig; unsplitSlide: SpringConfig; unsplitAbsorb: number;
    absorbExpand?: number; absorbExpandCorner?: DelayedSpring; joinLead?: number;
    collapseSplitVia: { dip: number; at: number; down: SpringConfig } & SpringConfig; collapseSplitRise: DelayedSpring;
    collapseSplitLift: { by: number; back: { at: number } & SpringConfig } & SpringConfig;
    collapseSplitSpread: {
      left: number; right: number; at: number; rightPeel: { at: number; to: number } & SpringConfig;
      rightSettle: { at: number } & SpringConfig; rightBack: { at: number } & SpringConfig;
      neckGap: number; neckPower: number; neckTip?: NeckTip; bubbleFrom: number; kick?: number;
    } & SpringConfig;
  };
  lag: Record<ShapeTransition, number>; content: { enter: DelayedSpring; exit: DelayedSpring; carryResponseMin: number };
  contentTiming: Record<ShapeTransition, ContentMotion>;
  press: {
    down: SpringConfig; up: SpringConfig; swell: SpringConfig; swellTime: number; decide: number; release: SpringConfig;
    idleRelease?: { spring: SpringConfig; carry: number }; idleWiden?: { by: number; rise: SpringConfig; hold: number; fall: SpringConfig };
    tapReturn: number; releaseReturn?: number; idleTapReturn?: number; holdReturn: number; bubbleSwell?: SpringConfig;
  };
  longPress: number; longPressBubble?: number; alertContentDelay: number; group: { handoff: number; window: number };
  keyline: { dip: number; dipAt: number; backAt: number }; shadowRamp: SpringConfig; shadowRampPress: SpringConfig;
  alertHold: number; alertHoldIdle?: number; blurSkirt?: BlurSkirt; reduced: { duration: number };
}
export type IslandMotion = IslandMotionShape;
const off = { by: 0, at: 0, max: 0, response: 0.5, dampingFraction: 1 } as const;
const noLeg = { lean: off, settle: off } as const;
const noTail: ShapeTail = { width: noLeg, height: noLeg, top: noLeg };
const sp = (response: number, dampingFraction: number): SpringConfig => ({ response, dampingFraction });
const dsp = (response: number, dampingFraction: number, delay = 0): DelayedSpring => ({ response, dampingFraction, delay });
const cmBase = { fade: 1, exitFade: 1, bubbleDelay: 0, trailingDelay: 0, trailingExitPower: 1, anchor: 0, sharpen: 1, bubbleSpread: 0, bubbleSharpen: 1, centerDelay: 0, leadingFade: 1 } as const;
export const islandMotion = {
  shape: { appear: sp(0.483, 0.62), expand: sp(0.517, 0.824), pressExpand: sp(0.387, 0.792), appearExpand: sp(0.54, 0.811), swap: sp(0.498, 0.829), collapse: sp(0.479, 0.894), alertCollapse: sp(0.535, 0.84), collapseSplit: sp(0.4, 0.9), split: sp(0.505, 0.815), unsplit: sp(0.487, 0.794), dismiss: sp(0.432, 1.019), resize: sp(0.5, 0.82) },
  appearWide: { from: 150.18, to: 178.25, spring: sp(0.47, 0.74) },
  body: { appear: dsp(0.483, 0.62), expand: dsp(0.497, 0.825), pressExpand: dsp(0.388, 0.791), appearExpand: dsp(0.523, 0.817), swap: dsp(0.492, 0.832, 0.223), collapse: dsp(0.453, 0.928), alertCollapse: dsp(0.481, 0.908), collapseSplit: dsp(0.481, 0.884), split: dsp(0.505, 0.815), unsplit: dsp(0.5, 0.74), dismiss: dsp(0.442, 0.97), resize: dsp(0.5, 0.82) },
  corner: { appear: dsp(0.483, 0.62), expand: dsp(0.448, 0.87, 0.018), pressExpand: dsp(0.32, 0.831, 0.019), appearExpand: dsp(0.452, 0.865, 0.02), swap: dsp(0.41, 0.888, 0.244), collapse: dsp(0.449, 0.94, 0.01), alertCollapse: dsp(0.47, 0.86, 0.009), collapseSplit: dsp(0.36, 0.865), split: dsp(0.505, 0.815), unsplit: dsp(0.5, 0.74), dismiss: dsp(0.442, 0.97), resize: dsp(0.5, 0.82) },
  cornerLead: { collapseSplit: { ...dsp(0.481, 0.884), trailing: { above: 60, below: 50 } } },
  viaIdle: { appear: 0, expand: 0, pressExpand: 0, appearExpand: 0, swap: 0.223, collapse: 0.311, alertCollapse: 0.29, collapseSplit: 0, split: 0.215, unsplit: 0.203, dismiss: 0, resize: 0 },
  collapseLift: 1.4,
  tail: {
    appear: { width: { lean: off, settle: { at: 0.28, response: 0.332, dampingFraction: 1 } }, height: noLeg, top: noLeg },
    expand: noTail, pressExpand: noTail, appearExpand: noTail, swap: noTail,
    collapse: { width: { lean: { by: 0.025, at: 0.396, max: 8, response: 0.3, dampingFraction: 0.866 }, settle: { at: 0.608, response: 0.409, dampingFraction: 1 } }, height: { lean: { by: 0.019, at: 0.242, max: 4, response: 0.287, dampingFraction: 0.724 }, settle: { at: 0.56, response: 0.372, dampingFraction: 1 } }, top: { lean: off, settle: { at: 0.454, response: 0.28, dampingFraction: 1 } } },
    alertCollapse: { width: { lean: { by: 0.017, at: 0.366, max: 8, response: 0.357, dampingFraction: 0.704 }, settle: { at: 0.652, response: 0.351, dampingFraction: 1 } }, height: { lean: { by: 0.02, at: 0.248, max: 4, response: 0.318, dampingFraction: 0.718 }, settle: { at: 0.548, response: 0.396, dampingFraction: 1 } }, top: { lean: off, settle: { at: 0.569, response: 0.15, dampingFraction: 1 } } },
    collapseSplit: { width: noLeg, height: { lean: { by: 0.026, at: 0.308, max: 4, response: 0.477, dampingFraction: 0.838 }, settle: { at: 0.55, response: 0.383, dampingFraction: 1 } }, top: { lean: off, settle: { at: 0.489, response: 0.349, dampingFraction: 1 } } },
    split: noTail,
    unsplit: { width: { lean: off, settle: { at: 0.646, response: 0.445, dampingFraction: 1 } }, height: noLeg, top: noLeg },
    dismiss: { width: { lean: { by: 0.042, at: 0.15, max: 4, response: 0.46, dampingFraction: 0.728 }, settle: { at: 0.548, response: 0.4, dampingFraction: 1 } }, height: noLeg, top: noLeg },
    resize: noTail,
  },
  retarget: { collapse: sp(0.447, 1), alertCollapse: sp(0.527, 0.837) },
  bubble: {
    split: dsp(0.376, 0.811, 0.345), collapseSplit: dsp(0.3, 0.8, 0.24), unsplit: sp(0.25, 1), unsplitSlide: sp(0.42, 1), unsplitAbsorb: 0.205,
    absorbExpand: 0.222, absorbExpandCorner: dsp(0.49, 0.826, 0.001), joinLead: 0.012,
    collapseSplitVia: { dip: 24, at: 0.16, response: 0.22, dampingFraction: 1, down: sp(0.41, 0.55) },
    collapseSplitRise: dsp(0.12, 1, 0.1),
    collapseSplitLift: { by: 1.139, response: 0.475, dampingFraction: 0.581, back: { at: 0.318, response: 0.485, dampingFraction: 0.878 } },
    collapseSplitSpread: {
      left: 4.903, right: 5.467, at: 0.566, response: 0.457, dampingFraction: 0.816,
      rightPeel: { at: 0.144, to: 3.431, response: 0.354, dampingFraction: 0.826 },
      rightSettle: { at: 0.41, response: 0.149, dampingFraction: 0.912 }, rightBack: { at: 0.464, response: 0.5, dampingFraction: 1 },
      neckGap: 3.28, neckPower: 0.2, neckTip: { length: 1.4, reach: 2.4, until: 0.49 }, bubbleFrom: 12, kick: 3,
    },
  },
  lag: { appear: 0, expand: 0, pressExpand: 0, appearExpand: 0, swap: 0, collapse: 0, alertCollapse: 0, collapseSplit: 0.035, split: 0, unsplit: 0, dismiss: 0, resize: 0 },
  content: { enter: dsp(0.3, 1, 0.12), exit: dsp(0.12, 1), carryResponseMin: 0.1 },
  contentTiming: {
    appear: { ...cmBase, wide: { from: 165, trailingScale: 0.92, scale: 0.75, enterBlur: 14, enterGlow: 0.6, trailingEnter: dsp(0.33, 1, 0.18), trailingEnterClear: 0 }, enterScale: 0.95, enterNarrow: 0.2, enterSqueezeOrigin: 0.5, enter: dsp(0.45, 1, 0.07), exit: dsp(0.12, 1), trailingEnter: dsp(0.37, 1, 0.17), trailingEnterBlur: 5.5, trailingScale: 0.92, trailingEnterClear: 0.08, enterGlow: 0.42, blur: 5.5, enterBlur: 12, scale: 0.8, anchor: 1, sharpen: 1.2, bubbleScale: 0.8, bubbleBlur: 5.5, leadingFade: 2.8 },
    expand: { ...cmBase, clipFollow: 1, regionBottomAnchor: { bottom: 1, center: 0.25, trailing: 0.25 }, enter: dsp(0.3, 1, 0.07), exit: dsp(0.24, 1, 0.01), blur: 9.5, enterBlur: 17, scale: 0.9, fade: 1.2, exitFade: 0.5, bubbleScale: 0.9, bubbleBlur: 14, regions: { center: { fade: 0.1, blur: 0, lead: 0.3 }, trailing: { fade: 0.03, blur: 0, lead: 0.5 }, bottom: { fade: 0, blur: 0, peak: 12 } } },
    pressExpand: { ...cmBase, clipFollow: 1, regionBottomAnchor: { bottom: 1, center: 0.25, trailing: 0.25 }, bottomAnchor: 0.2, enter: dsp(0.36, 1, 0.056), exit: dsp(0.28, 1, 0.026), blur: 10.5, exitBlur: 9, enterBlur: 12, enterClear: 0.03, scale: 0.9, exitFade: 0.65, sharpen: 0.85, bubbleScale: 0.9, bubbleBlur: 16, regions: { center: { fade: 0.065, blur: 0, lead: 0.3, peak: 10 }, trailing: { fade: 0.03, blur: 0, lead: 0.5 }, bottom: { fade: 0, blur: 0, peak: 10.5 } } },
    appearExpand: { ...cmBase, clipFollow: 1, regionBottomAnchor: { bottom: 1, center: 0.25, trailing: 0.25 }, enter: dsp(0.36, 1, 0.02), exit: dsp(0.06, 1), afterHandoff: { enter: dsp(0.33, 1, 0.03), fade: 1, regions: { center: { fade: 0.07, blur: 0.03, soften: 1.5 }, bottom: { fade: 0.02, blur: 0.03 }, leading: { fade: 0, blur: 0.04, peak: 11.5, scale: 0.93, lift: 3.5, power: 1.8, soften: -0.45, lead: 0.12 }, trailing: { fade: 0, blur: 0.015 } } }, blur: 8, enterBlur: 12, scale: 0.6, fade: 1.8, sharpen: 0.85, bubbleScale: 0.6, bubbleBlur: 12, regions: { center: { fade: 0.07, blur: 0 }, leading: { fade: 0, blur: 0, scale: 0.8, lift: 5 } }, skirt: 0.5 },
    swap: { ...cmBase, clipFollow: 1, regionBottomAnchor: { bottom: 1.5, center: 0.5, trailing: 0.5 }, trailingExitAnchor: 3, enter: dsp(0.36, 1, 0.252), exit: dsp(0.33, 1), bubbleExit: dsp(0, 1, -0.023), absorb: { clipFollow: 0, regionBottomAnchor: {}, enter: dsp(0.38, 1, 0.239), centerDelay: 0, regions: { leading: { fade: 0, blur: 0.01 }, center: { fade: 0.1, blur: 0.015, lead: 0.2 }, trailing: { fade: 0, blur: 0, peak: 13 }, bottom: { fade: 0, blur: 0.01, peak: 14 } }, enterBlur: 10, exitSharpen: 0.9, exitFade: 1.5 }, blur: 8, enterBlur: 12, scale: 0.6, exitScale: 1, exitSharpen: 0.6, exitFade: 1.3, bubbleScale: 0.6, bubbleBlur: 10, regions: { center: { fade: 0.08, blur: 0.03, peak: 10 }, bottom: { fade: 0.025, blur: 0, soften: 3, peak: 8 }, leading: { fade: 0, blur: 0.05, peak: 9, scale: 0.85, lift: 5, power: 1.2, soften: -0.3 } }, skirt: 0.5 },
    collapse: { ...cmBase, enterClear: 0.1, trailingSlide: -12, trailingSlidePower: 1.5, enterGlow: 0.5, enterNarrow: 0.35, enterSqueezeOrigin: 1, enter: dsp(0.5, 1, 0.36), exit: dsp(0.22, 1, 0.017), blur: 7.75, enterBlur: 8.3, scale: 0.9, fade: 2, exitFade: 0.7, anchor: -2, sharpen: 1.1, bubbleScale: 0.9, bubbleBlur: 8.3, bubbleSharpen: 1.6 },
    alertCollapse: { ...cmBase, enterClear: 0.1, trailingSlide: -12, trailingSlidePower: 1.5, enterGlow: 0.5, enterNarrow: 0.35, enterSqueezeOrigin: 1, regionBottomAnchor: { leading: -0.07 }, regionExitFade: { center: 1.8 }, bottomAnchor: -0.25, enter: dsp(0.42, 1, 0.39), exit: dsp(0.3, 0.8, 0.03), blur: 10, enterBlur: 6.5, scale: 0.9, fade: 1.9, exitFade: 0.8, anchor: -2, sharpen: 1.1, bubbleScale: 0.9, bubbleBlur: 8.3, bubbleSharpen: 1.6 },
    collapseSplit: { ...cmBase, follow: 1, trailingRide: { by: 1.2, max: 8 }, partStep: { at: 0.52, by: 5, spring: sp(0.45, 1) }, enter: dsp(0.45, 0.8, 0.145), exit: dsp(0.03, 1), bubbleEnter: dsp(0.45, 1, 0.08), afterAlert: { enter: dsp(0.45, 0.8, 0.16), bubbleEnter: dsp(0.6, 0.8, 0.01), bubbleDelay: -0.08, bubbleFade: 3, bubbleResolve: 1.2, bubbleTrailingFade: 7, bubbleBlur: 24, bubbleSharpen: 1.2, bubbleScale: 1.9, bubbleSpread: 4.5, bubbleSettle: { depth: 0.07, response: 0.3, dampingFraction: 1, delay: 0.42 }, bubbleTrailingSlide: { by: 60, power: 1.6 } }, trailingEnterBlur: 5, blur: 7, enterBlur: 7, scale: 0.7, bubbleDelay: -0.065, trailingDelay: 0.02, anchor: -0.5, rowAnchor: 0.85, sharpen: 2, bubbleScale: 1.5, bubbleSpread: 0.15, bubbleStretch: 0.7, bubbleStretchPower: 1.6, bubbleCap: 6.5, bubbleTrailingFade: 4.2, bubbleTrailingSlide: { by: 80, power: 1.2 }, bubbleTrailingBlur: { by: 6.4, power: 0.85 }, bubbleOrigin: 0, bubbleHold: 0.42, bubbleResolve: 1.6, bubbleFade: 1.55, bubbleBlur: 36, bubbleSharpen: 2.3, leadingFade: 0.6, skirt: 0.25 },
    split: { ...cmBase, enter: dsp(0.36, 1, 0.31), exit: dsp(0.3, 1), trailingEnter: dsp(0.25, 1, 0.36), bubbleEnter: dsp(0.2, 1, 0.32), trailingSlide: 46, trailingSlidePower: 1.5, trailingEnterBlur: 7, trailingExitAnchor: -1, blur: 5.5, enterBlur: 8, exitScale: 0.5, exitBlur: 7, scale: 0.8, fade: 0.8, exitFade: 0.8, bubbleDelay: -0.115, trailingDelay: 0.02, bubbleScale: 0.8, bubbleBlur: 15, bubbleBlurMax: 8, bubbleSharpen: 0.85, bubbleFade: 1.3, bubbleLead: 0.0167, bubbleLeadRamp: 21, bubbleLeadPower: 5, bubbleTrailingFade: 1.6, leadingFade: 0.7, skirt: 0 },
    unsplit: { ...cmBase, exitBlur: 4.5, bubbleExitBlur: 6, bubbleExitSlide: 12, bubbleExitSlidePower: 2, enterSqueeze: 3.8, enterScale: 1.3, trailingEnterBlur: 8, trailingExitAnchor: 9, trailingSlide: -3, trailingSlidePower: 0.5, bubbleExitAccent: true, enter: dsp(0.3, 1, 0.26), exit: dsp(0.26, 1), bubbleExit: dsp(0.08, 1, 0.06), blur: 6.5, enterBlur: 9, scale: 0.8, exitFade: 0.8, trailingDelay: 0.03, anchor: -2, sharpen: 0.75, bubbleScale: 0.8, bubbleBlur: 8, leadingFade: 1.3, skirt: 2 },
    dismiss: { ...cmBase, exitWide: { from: 165, scale: 0.9, exitTravel: 0.8, exitLeadingFade: 0.75, exitBlur: 14, exitFade: 0.7 }, enter: dsp(0.2, 1), exit: dsp(0.2, 1), blur: 4.5, enterBlur: 6, scale: 0.8, exitScale: 1, exitBlur: 12, exitSharpen: 2, fade: 0.8, exitFade: 0.6, anchor: 1, bubbleScale: 0.9, bubbleBlur: 6, skirt: 1 },
    resize: { ...cmBase, enter: dsp(0.3, 1, 0.08), exit: dsp(0.16, 1), blur: 5.5, enterBlur: 8, scale: 0.85, bubbleScale: 0.85, bubbleBlur: 8 },
  },
  press: {
    down: sp(0.45, 1), up: sp(0.36, 0.62), swell: sp(0.803, 0.641), bubbleSwell: sp(0.509, 0.05), swellTime: 0.22, decide: 0.1, release: sp(0.3, 1.5),
    idleRelease: { spring: sp(0.53, 0.77), carry: 0.03 }, idleWiden: { by: 1.12, rise: sp(0.425, 0.925), hold: 0.57, fall: sp(0.3, 1.15) },
    tapReturn: 0.22, releaseReturn: 0.17, idleTapReturn: 0.2, holdReturn: 0.236,
  },
  longPress: 0.216, longPressBubble: 0.224, alertContentDelay: 0.12,
  keyline: { dip: 0.15, dipAt: 0.5, backAt: 1.1 }, shadowRamp: sp(0.36, 1), shadowRampPress: sp(0.507, 0.839),
  group: { handoff: 1.445, window: 6.014 }, alertHold: 5.975, alertHoldIdle: 5.969,
  blurSkirt: { width: 13.3, gain: 0.036, max: 0.045, floor: 0.004, exitGain: 0.036, power: 0.5, dim: 0, tail: 0 },
  reduced: { duration: 0.2 },
} as const satisfies IslandMotionShape;
