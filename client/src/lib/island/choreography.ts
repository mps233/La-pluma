import { bubblePose, pillPose, type ShapeAnimation } from "./frame";
import type { ShapeTarget } from "./geometry";
import type { IslandMetrics } from "./metrics";
import type { ContentMotion, IslandMotion, ShapeTransition, TailLegs } from "./motion";
import type { SpringConfig, Transition } from "./spring";
export type MotionMode = "spring" | "reduced" | "instant";
export interface ShapeChange { transition: ShapeTransition; target: ShapeTarget; idle: ShapeTarget; t0: number; motion: IslandMotion; mode: MotionMode; }
type Start = { value: number; velocity: number };
const instant: Transition = { kind: "instant" };
export const absorbsBubble = (anim: ShapeAnimation, o: { transition: ShapeTransition; target: { bubbleHeight: number }; t0: number }) =>
  anim.bubbleHeight.valueAt(o.t0) >= 0.5 && o.target.bubbleHeight === 0 && (o.transition === "unsplit" || o.transition === "swap");
const leanOf = (legs: TailLegs, travel: number) => Math.sign(legs.lean.by) * Math.min(Math.abs(legs.lean.by * travel), legs.lean.max);
const queueTail = (value: ShapeAnimation["left"], to: number, lean: number, legs: TailLegs, t0: number) => {
  if (legs.lean.by !== 0 && legs.lean.at > 0) value.set(to + lean, t0, { kind: "spring", spring: legs.lean, delay: legs.lean.at });
  if (legs.settle.at > 0) value.set(to, t0, { kind: "spring", spring: legs.settle, delay: legs.settle.at });
};
const appearEdges = (motion: IslandMotion, width: number): SpringConfig => {
  const base = motion.shape.appear, wide = motion.appearWide;
  if (!wide || wide.to <= wide.from) return base;
  const k = Math.min(1, Math.max(0, (width - wide.from) / (wide.to - wide.from)));
  return k === 0 ? base : { response: base.response + (wide.spring.response - base.response) * k, dampingFraction: base.dampingFraction + (wide.spring.dampingFraction - base.dampingFraction) * k };
};
export const retargetShape = (anim: ShapeAnimation, { transition: kind, target, idle, t0, motion, mode }: ShapeChange): void => {
  if (target.height > anim.restHeight) anim.restHeight = target.height;
  const opening = target.height > idle.height + 1 && anim.height.valueAt(t0) < idle.height + 0.05 * (target.height - idle.height);
  if (mode === "spring" && opening) {
    anim.shadow.set(0, t0, instant);
    anim.shadow.set(1, t0, { kind: "spring", spring: kind === "pressExpand" ? motion.shadowRampPress : motion.shadowRamp });
  } else anim.shadow.set(1, t0, instant);
  if (mode !== "spring") {
    const go: Transition = mode === "instant" ? instant : { kind: "tween", duration: motion.reduced.duration };
    for (const key of ["left", "right", "top", "height", "radius", "bubbleLeft", "bubbleRight", "bubbleHeight"] as const) anim[key].set(target[key], t0, go);
    anim.leadRadius.set(target.radius, t0, go); anim.lift.set(0, t0, go); anim.bubbleRise.set(0, t0, instant);
    anim.squish.set(0, t0, go); anim.bubbleSquish.set(0, t0, go); anim.widen.set(0, t0, go);
    return;
  }
  const go = (spring: SpringConfig, delay = 0): Transition => ({ kind: "spring", spring, delay });
  anim.neck = null;
  const edges = kind === "appear" ? appearEdges(motion, target.right - target.left) : motion.shape[kind];
  const bubbleShown = anim.bubbleHeight.valueAt(t0) >= 0.5, absorbing = absorbsBubble(anim, { transition: kind, target, t0 });
  if (!absorbing) anim.joinFrom = null;
  const via = absorbing ? (kind === "swap" ? (motion.bubble.absorbExpand ?? motion.viaIdle.unsplit) : motion.viaIdle.unsplit) : motion.viaIdle[kind];
  const turnShift = via - motion.viaIdle[kind];
  const body = { ...motion.body[kind], delay: Math.max(0, motion.body[kind].delay + (motion.body[kind].delay > 0 ? turnShift : 0)) };
  const second = kind === "collapse" ? motion.retarget.collapse : kind === "alertCollapse" ? motion.retarget.alertCollapse : edges;
  const start: { left?: Start; right?: Start; top?: Start; height?: Start; radius?: Start; leadRadius?: Start } = {};
  const squish = anim.squish.valueAt(t0), moving = (v: ShapeAnimation["squish"]) => Math.abs(v.valueAt(t0)) > 1e-4 || Math.abs(v.velocityAt(t0)) > 1e-3;
  if (moving(anim.squish) || moving(anim.widen)) {
    const pose = pillPose(anim, t0), g = 1 + squish * anim.squishFactor;
    Object.assign(start, pose, {
      radius: { value: anim.radius.valueAt(t0) * g, velocity: anim.radius.velocityAt(t0) * g },
      leadRadius: { value: anim.leadRadius.valueAt(t0) * g, velocity: anim.leadRadius.velocityAt(t0) * g },
    });
    anim.squish.set(0, t0, instant); anim.widen.set(0, t0, instant);
  }
  const bubbleStart: { left?: Start; right?: Start; height?: Start } = {};
  if (moving(anim.bubbleSquish)) {
    Object.assign(bubbleStart, bubblePose(anim, t0));
    anim.bubbleSquish.set(0, t0, instant);
  }
  if (bubbleShown && target.bubbleHeight === 0 && !absorbing) {
    const br = anim.bubbleRight.valueAt(t0);
    if (br > anim.right.valueAt(t0)) start.right = { value: br, velocity: anim.bubbleRight.velocityAt(t0) };
    anim.bubbleHeight.set(0, t0, instant);
  }
  const edge = (v: ShapeAnimation["left"], to: number, idleTo: number, from?: Start) => {
    if (via > 0) { v.set(idleTo, t0, go(edges), from); v.set(to, t0, go(second, via)); } else v.set(to, t0, go(edges), from);
  };
  const ownEdges = kind === "collapseSplit" && target.bubbleHeight > 0;
  if (ownEdges) {
    const spread = motion.bubble.collapseSplitSpread, v = motion.bubble.collapseSplitVia, leftTo = target.left - spread.left;
    const kick = spread.kick ? { value: anim.left.valueAt(t0), velocity: spread.kick * (leftTo - anim.left.valueAt(t0)) } : undefined;
    anim.left.set(leftTo, t0, go(edges), start.left ?? kick);
    anim.left.set(target.left, t0, go(spread, spread.at));
    anim.right.set(target.bubbleRight - v.dip, t0, go(v.down), start.right);
    if (spread.right !== 0) {
      if (spread.rightPeel.at < spread.rightSettle.at) anim.right.set(target.right + spread.rightPeel.to, t0, go(spread.rightPeel, spread.rightPeel.at));
      anim.right.set(target.right + spread.right, t0, go(spread.rightSettle, spread.rightSettle.at));
      anim.right.set(target.right, t0, go(spread.rightBack, spread.rightBack.at));
    } else anim.right.set(target.right, t0, go(edges, v.at));
    const tip = spread.neckTip;
    anim.neck = { gap: spread.neckGap, power: spread.neckPower, ...(tip ? { tip: { length: tip.length, reach: tip.reach, until: t0 + tip.until } } : {}) };
  } else { edge(anim.left, target.left, idle.left, start.left); edge(anim.right, target.right, idle.right, start.right); }
  anim.height.set(target.height, t0, go(body, body.delay), start.height);
  const absorbCorner = absorbing && kind === "swap" ? motion.bubble.absorbExpandCorner : undefined, corner = absorbCorner ?? motion.corner[kind];
  const cornerDelay = absorbCorner ? Math.max(0, via + absorbCorner.delay) : corner.delay > 0 ? Math.max(0, corner.delay + turnShift) : 0;
  anim.radius.set(target.radius, t0, go(corner, cornerDelay), start.radius);
  const lead = absorbCorner ? undefined : motion.cornerLead?.[kind];
  anim.leadRadius.set(target.radius, t0, go(lead ?? corner, lead ? (lead.delay > 0 ? Math.max(0, lead.delay + turnShift) : 0) : cornerDelay), start.leadRadius);
  if (lead?.trailing) anim.cornerTrail = { above: lead.trailing.above, below: lead.trailing.below };
  if ((kind === "collapse" || kind === "alertCollapse") && via > 0) {
    anim.top.set(target.top - motion.collapseLift, t0, go(body), start.top);
    anim.top.set(target.top, t0, go(second, via));
  } else anim.top.set(target.top, t0, go(body, body.delay), start.top);
  const tail = motion.tail[kind], width0 = (start.right?.value ?? anim.right.valueAt(t0)) - (start.left?.value ?? anim.left.valueAt(t0));
  if (!ownEdges) {
    const lean = leanOf(tail.width, target.right - target.left - width0);
    queueTail(anim.left, target.left, -lean / 2, tail.width, t0); queueTail(anim.right, target.right, lean / 2, tail.width, t0);
  }
  queueTail(anim.height, target.height, leanOf(tail.height, target.height - (start.height?.value ?? anim.height.valueAt(t0))), tail.height, t0);
  queueTail(anim.top, target.top, leanOf(tail.top, target.top - (start.top?.value ?? anim.top.valueAt(t0))), tail.top, t0);
  if (ownEdges) {
    const lift = motion.bubble.collapseSplitLift;
    anim.lift.set(lift.by, t0, go(lift)); anim.lift.set(0, t0, go(lift.back, lift.back.at));
  } else anim.lift.set(0, t0, go(body));
  if (!(ownEdges && !bubbleShown) && anim.bubbleRise.target !== 0) anim.bubbleRise.set(0, t0, instant);
  if (target.bubbleHeight > 0 && !bubbleShown) {
    const bubble = kind === "collapseSplit" ? motion.bubble.collapseSplit : motion.bubble.split, h = target.bubbleHeight;
    anim.bubbleHeight.set(h, t0, instant); anim.bubbleLeft.set(target.right - h, t0, instant);
    anim.bubbleRight.set(start.right?.value ?? anim.right.valueAt(t0), t0, instant);
    if (kind === "collapseSplit") {
      const v = motion.bubble.collapseSplitVia, rise = motion.bubble.collapseSplitRise, from = motion.bubble.collapseSplitSpread.bubbleFrom;
      anim.bubbleRight.set(target.bubbleRight - v.dip, t0, go(v.down)); anim.bubbleRight.set(target.bubbleRight, t0, go(v, v.at));
      anim.bubbleRise.set(0, t0, instant); anim.bubbleRise.set(1, t0, go(rise, rise.delay));
      anim.bubbleLeft.set(target.bubbleLeft - from, t0, instant);
      if (from !== 0) anim.bubbleLeft.set(target.bubbleLeft, t0, go(bubble, bubble.delay));
    } else { edge(anim.bubbleRight, target.bubbleRight, idle.right); anim.bubbleLeft.set(target.bubbleLeft, t0, go(bubble, bubble.delay)); }
  } else if (target.bubbleHeight > 0) {
    anim.bubbleLeft.set(target.bubbleLeft, t0, go(edges)); anim.bubbleRight.set(target.bubbleRight, t0, go(edges)); anim.bubbleHeight.set(target.bubbleHeight, t0, go(edges));
  } else if (absorbing) {
    const rest = anim.bubbleHeight.valueAt(t0);
    if (bubbleStart.height) { anim.bubbleHeight.set(bubbleStart.height.value, t0, instant); anim.bubbleHeight.set(rest, t0, go(motion.bubble.unsplit)); }
    anim.bubbleLeft.set(idle.right - rest, t0, go(motion.bubble.unsplit), bubbleStart.left);
    anim.bubbleRight.set(idle.right, t0, go(motion.bubble.unsplitSlide), bubbleStart.right);
    anim.bubbleHeight.set(0, t0, { kind: "tween", duration: 0, delay: kind === "unsplit" || via <= 0 ? motion.bubble.unsplitAbsorb : via });
  } else { anim.bubbleLeft.set(target.bubbleLeft, t0, instant); anim.bubbleRight.set(target.bubbleRight, t0, instant); anim.bubbleHeight.set(0, t0, instant); }
};
export const leadJoin = (anim: ShapeAnimation, { joinAt, t, idleRight, restLeft, motion, mode }: { joinAt: number | null; t: number; idleRight: number; restLeft: number; motion: IslandMotion; mode: MotionMode }): void => {
  const lead = motion.bubble.joinLead ?? 0;
  if (mode !== "spring" || lead <= 0 || anim.bubbleHeight.target === 0) return;
  const unsplit: Transition = { kind: "spring", spring: motion.bubble.unsplit };
  if (joinAt === null) {
    if (anim.joinFrom !== null) { anim.joinFrom = null; anim.bubbleLeft.set(restLeft, t, unsplit); }
    return;
  }
  const from = Math.max(t, joinAt - lead);
  anim.joinFrom = from;
  anim.bubbleLeft.set(idleRight - anim.bubbleHeight.target, t, { ...unsplit, delay: from - t });
};
export const retargetPress = (anim: ShapeAnimation, { pressed, style, t, motion, metrics, mode, idle = false }: { pressed: "pill" | "bubble" | null; style: "swell" | "squish"; t: number; motion: IslandMotion; metrics: IslandMetrics; mode: MotionMode; idle?: boolean }): void => {
  if (pressed) anim.squishFactor = style === "swell" ? metrics.press.swell : metrics.press.squish;
  if (pressed === "bubble") anim.neck = { gap: 0.01, power: 1.5 };
  const go = (spring: SpringConfig): Transition => mode === "instant" ? instant : mode === "reduced" ? { kind: "tween", duration: motion.reduced.duration } : { kind: "spring", spring };
  const down = style === "swell" ? motion.press.swell : motion.press.down;
  const idleRelease = style === "swell" && idle ? motion.press.idleRelease : undefined;
  const up = idleRelease ? idleRelease.spring : style === "swell" ? motion.press.release : motion.press.up;
  const bubbleDown = style === "swell" ? (motion.press.bubbleSwell ?? down) : down;
  const bubbleTo = style === "swell" && anim.squishFactor > 0 ? (metrics.press.bubbleSwell ?? metrics.press.swell) / anim.squishFactor : 1;
  for (const [part, value] of [["pill", anim.squish], ["bubble", anim.bubbleSquish]] as const) {
    const on = pressed === part, bubble = part === "bubble";
    if (!on && value.target === 0 && value.isAtRest(t)) continue;
    const from = !on && idleRelease && mode === "spring" ? { value: value.valueAt(t), velocity: value.velocityAt(t) * idleRelease.carry } : undefined;
    value.set(on ? (bubble ? bubbleTo : 1) : 0, t, go(on ? (bubble ? bubbleDown : down) : up), from);
    const widen = motion.press.idleWiden;
    if (!on && !bubble && idleRelease && widen && mode === "spring") {
      anim.widen.set(widen.by, t, { kind: "spring", spring: widen.rise });
      anim.widen.set(0, t, { kind: "spring", spring: widen.fall, delay: widen.hold });
    }
  }
};
export const contentMotion = (motion: IslandMotion, transition: ShapeTransition): ContentMotion => motion.contentTiming[transition];
