import type { ShapeTarget } from "./geometry";
import type { IslandMetrics } from "./metrics";
import { bridgePath, capsulePath, chamferPath, cuspPath, continuousRectPath, roundedRectPath } from "./path";
import { AnimatedValue } from "./spring";
export interface ShapeAnimation {
  left: AnimatedValue; right: AnimatedValue; top: AnimatedValue; height: AnimatedValue; radius: AnimatedValue; leadRadius: AnimatedValue;
  bubbleLeft: AnimatedValue; bubbleRight: AnimatedValue; bubbleHeight: AnimatedValue; bubbleRise: AnimatedValue; lift: AnimatedValue;
  squish: AnimatedValue; bubbleSquish: AnimatedValue; widen: AnimatedValue; shadow: AnimatedValue;
  squishFactor: number; restHeight: number;
  neck: { gap: number; power: number; tip?: { length: number; reach: number; until: number } } | null;
  joinFrom: number | null; cornerTrail: { above: number; below: number } | null;
}
const animatedKeys = ["left", "right", "top", "height", "radius", "leadRadius", "bubbleLeft", "bubbleRight", "bubbleHeight", "bubbleRise", "lift", "squish", "bubbleSquish", "widen", "shadow"] as const;
export const createShapeAnimation = (target: ShapeTarget, m: IslandMetrics): ShapeAnimation => ({
  left: new AnimatedValue(target.left), right: new AnimatedValue(target.right), top: new AnimatedValue(target.top),
  height: new AnimatedValue(target.height), radius: new AnimatedValue(target.radius), leadRadius: new AnimatedValue(target.radius),
  bubbleLeft: new AnimatedValue(target.bubbleLeft), bubbleRight: new AnimatedValue(target.bubbleRight), bubbleHeight: new AnimatedValue(target.bubbleHeight),
  bubbleRise: new AnimatedValue(0), lift: new AnimatedValue(0), squish: new AnimatedValue(0, 0.001),
  bubbleSquish: new AnimatedValue(0, 0.001), widen: new AnimatedValue(0, 0.001), shadow: new AnimatedValue(1, 0.001),
  squishFactor: m.press.swell, restHeight: m.expanded.minHeight, neck: null, joinFrom: null, cornerTrail: null,
});
export const shapeAtRest = (shape: ShapeAnimation, t: number) => animatedKeys.reduce((rest, k) => shape[k].isAtRest(t) && rest, true);
const sample = (v: AnimatedValue, t: number) => ({ v: v.valueAt(t), d: v.velocityAt(t) });
export const pillPose = (s: ShapeAnimation, t: number) => {
  const left = sample(s.left, t), right = sample(s.right, t), top = sample(s.top, t), height = sample(s.height, t);
  const squish = sample(s.squish, t), widen = sample(s.widen, t), g = 1 + squish.v * s.squishFactor, dg = squish.d * s.squishFactor;
  const cx = (left.v + right.v) / 2, dcx = (left.d + right.d) / 2, w = Math.max(0, right.v - left.v), dw = right.d - left.d;
  const h = Math.max(0, height.v), half = (w * g + widen.v) / 2, dHalf = (dw * g + w * dg + widen.d) / 2;
  return {
    left: { value: cx - half, velocity: dcx - dHalf }, right: { value: cx + half, velocity: dcx + dHalf },
    height: { value: h * g, velocity: height.d * g + h * dg },
    top: { value: top.v - (h * (g - 1)) / 2, velocity: top.d - (height.d * (g - 1) + h * dg) / 2 },
  };
};
export const bubblePose = (s: ShapeAnimation, t: number) => {
  const left = sample(s.bubbleLeft, t), right = sample(s.bubbleRight, t), height = sample(s.bubbleHeight, t), squish = sample(s.bubbleSquish, t);
  const g = 1 + squish.v * s.squishFactor, dg = squish.d * s.squishFactor;
  const cx = (left.v + right.v) / 2, dcx = (left.d + right.d) / 2, w = Math.max(0, right.v - left.v), dw = right.d - left.d;
  return {
    left: { value: cx - (w * g) / 2, velocity: dcx - (dw * g + w * dg) / 2 },
    right: { value: cx + (w * g) / 2, velocity: dcx + (dw * g + w * dg) / 2 },
    height: { value: height.v * g, velocity: height.d * g + height.v * dg },
  };
};
export interface FrameGeometry {
  pill: { x: number; y: number; width: number; height: number; radius: number; lead: number };
  drawn: { x: number; y: number; width: number; height: number; radius: number; lead: number };
  bubble: { x: number; y: number; width: number; height: number; span: number; scale: number };
  paths: { pill: string; bubble: string; bridge: string; clip: string; outline: string; bubbleClip: string };
  expansion: number; shadow: number;
}
const smoothstep = (x: number) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
export const frameAt = (shape: ShapeAnimation, t: number, stageWidth: number, m: IslandMetrics): FrameGeometry => {
  const pose = pillPose(shape, t), width = Math.max(0, pose.right.value - pose.left.value), h = Math.max(0, pose.height.value);
  const x = stageWidth / 2 + pose.left.value, y = pose.top.value - shape.lift.valueAt(t), g = 1 + shape.squish.valueAt(t) * shape.squishFactor;
  const lead = Math.max(0, Math.min(shape.leadRadius.valueAt(t) * g, h / 2, width / 2));
  const own = Math.max(0, Math.min(shape.radius.valueAt(t) * g, h / 2, width / 2));
  const trail = shape.cornerTrail;
  const share = trail && lead !== own ? smoothstep((h - trail.below) / Math.max(1e-6, trail.above - trail.below)) : 0;
  const radius = share > 0 ? own + (lead - own) * share : own, capH = m.compact.height;
  const expansion = Math.min(1, Math.max(0, (h / g - capH) / Math.max(1, shape.restHeight - capH)));
  const bH0 = Math.max(0, shape.bubbleHeight.valueAt(t)), bL0 = stageWidth / 2 + shape.bubbleLeft.valueAt(t);
  const bW0 = Math.max(bH0, stageWidth / 2 + shape.bubbleRight.valueAt(t) - bL0);
  const bT0 = shape.top.valueAt(t) + ((shape.height.valueAt(t) - bH0) / 2) * (1 - Math.min(1, Math.max(0, shape.bubbleRise.valueAt(t))));
  const gb = 1 + shape.bubbleSquish.valueAt(t) * shape.squishFactor, bh = bH0 * gb, bw = bW0 * gb;
  const bl = bL0 - (bW0 * (gb - 1)) / 2, by = bT0 - (bH0 * (gb - 1)) / 2, e = m.expanded;
  const superC = (r: number) => ({ rx: Math.min(width / 2, r * (1 + (e.cornerAspect - 1) * expansion)), ry: r, exponent: 2 + (e.cornerExponent - 2) * expansion });
  const pull = e.shadow.pull, k = pull.opacity > 0 ? (expansion * e.shadow.opacity) / pull.opacity : 0;
  const dx = pull.side * k, dy = pull.top * k, dw = Math.max(0, width - 2 * dx), dh = Math.max(0, h - (pull.top + pull.bottom) * k);
  const sm = m.corner.smoothing;
  const pill = sm > 0 ? continuousRectPath(x + dx, y + dy, dw, dh, Math.min(radius, dh / 2, dw / 2), sm, Math.min(lead, dh / 2, dw / 2))
    : roundedRectPath(x + dx, y + dy, dw, dh, superC(radius), lead === radius ? undefined : superC(lead));
  const showBubble = bh >= 0.5, neck = shape.joinFrom !== null && t >= shape.joinFrom ? null : shape.neck;
  const bubble = showBubble ? capsulePath(bl, by, bw, bh, sm) : "", capsules = showBubble && h <= m.minimal.height * 1.25;
  const pCap = { x: x + width - h / 2, y: y + h / 2, r: h / 2 }, bCap = { x: bl + bh / 2, y: by + bh / 2, r: bh / 2 };
  const maxGap = neck?.gap ?? m.bridge.maxGap;
  const joined = capsules ? bridgePath(pCap, bCap, { ...m.bridge, maxGap, power: neck?.power }) : "", tip = neck?.tip;
  let nubs = "";
  if (capsules && joined === "" && tip && t < tip.until && tip.reach > 0) {
    const gap = Math.hypot(bCap.x - pCap.x, bCap.y - pCap.y) - pCap.r - bCap.r;
    const len = tip.length * Math.min(1, Math.max(0, 1 - (gap - maxGap) / tip.reach));
    if (gap >= 0 && len > 0) nubs = `${cuspPath(pCap, bCap, len)} ${cuspPath(bCap, pCap, len)}`;
  }
  const { chamfer, radius: clipR } = m.contentClip;
  const clipOf = (cx: number, cy: number, cw: number, ch: number, r: number, cap: number, rl = r) => {
    if (chamfer > 0 && cap === clipR) return chamferPath(cx, cy, cw, ch, r * chamfer);
    const ins = Math.max(0, r - cap), rc = Math.min(r, cap);
    if (rl === r) return roundedRectPath(cx + ins, cy + ins, Math.max(0, cw - 2 * ins), Math.max(0, ch - 2 * ins), { rx: rc, ry: rc, exponent: 2 });
    const insL = Math.max(0, rl - cap), v = Math.min(ins, insL), rcl = Math.min(rl, cap);
    return roundedRectPath(cx + insL, cy + v, Math.max(0, cw - ins - insL), Math.max(0, ch - 2 * v), { rx: rc, ry: rc, exponent: 2 }, { rx: rcl, ry: rcl, exponent: 2 });
  };
  const bubbleClip = showBubble ? clipOf(bl, by, bw, bh, bh / 2, clipR) : "";
  return {
    pill: { x, y, width, height: h, radius, lead },
    drawn: { x: x + dx, y: y + dy, width: dw, height: dh, radius: Math.min(radius, dh / 2, dw / 2), lead: Math.min(lead, dh / 2, dw / 2) },
    bubble: { x: bl, y: by, width: showBubble ? bw : 0, height: bh, span: bw, scale: gb },
    paths: { pill, bubble, bridge: joined || nubs, clip: `${clipOf(x, y, width, h, radius, clipR, lead)} ${bubbleClip}`, outline: `${clipOf(x, y, width, h, radius, Infinity, lead)} ${showBubble ? clipOf(bl, by, bw, bh, bh / 2, Infinity) : ""}`, bubbleClip },
    expansion, shadow: Math.min(expansion, Math.max(0, shape.shadow.valueAt(t))),
  };
};
export const followingClip = (box: { x: number; y: number; w: number; h: number }, radius: number, rest: { w: number; h: number }, restR: number, cap: number, follow: number): string => {
  const sx = rest.w > 0.5 ? box.w / rest.w : 1, sy = rest.h > 0.5 ? box.h / rest.h : 1;
  const live = { inset: Math.max(0, radius - cap), r: Math.min(radius, cap) };
  if (follow <= 0 || (Math.abs(sx - 1) < 1e-9 && Math.abs(sy - 1) < 1e-9 && Math.abs(radius - restR) < 1e-9)) {
    return roundedRectPath(box.x + live.inset, box.y + live.inset, Math.max(0, box.w - 2 * live.inset), Math.max(0, box.h - 2 * live.inset), { rx: live.r, ry: live.r, exponent: 2 });
  }
  const resting = { inset: Math.max(0, restR - cap), r: Math.min(restR, cap) };
  const mix = (a: number, b: number) => (follow >= 1 ? b : a + (b - a) * follow), ix = mix(live.inset, resting.inset * sx), iy = mix(live.inset, resting.inset * sy);
  return roundedRectPath(box.x + ix, box.y + iy, Math.max(0, box.w - 2 * ix), Math.max(0, box.h - 2 * iy), { rx: Math.max(0, mix(live.r, resting.r * sx)), ry: Math.max(0, mix(live.r, resting.r * sy)), exponent: 2 });
};
