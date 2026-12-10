"use client";
/* eslint-disable react-refresh/only-export-components -- islandcn exports its number-motion configuration next to the primitives. */
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { defaultClock } from "./clock";
import { useIslandContext, useReducedMotion } from "./context";
import { writeBlur } from "./platform";
export const numberMotion = {
  inDelay: 0.2, blurPerEm: 0.14, outShrink: [0.03, 0.21], outScale: 0.7, outFade: [0.19, 0.26],
  inScale: 0.72, inGrow: [0, 0.25], inFade: [0, 0.16], inFadeEase: 1, inSharpen: [0, 0.28], roll: 0, retarget: 0.12,
} as const satisfies Record<string, number | readonly [number, number]>;
const linear = (t: number, [from, to]: readonly [number, number]) => Math.min(1, Math.max(0, (t - from) / Math.max(to - from, 1e-4)));
const ramp = (t: number, r: readonly [number, number]) => { const u = linear(t, r); return u * u * (3 - 2 * u); };
interface DigitPose { opacity: number; blur: number; scale: number; rise: number; }
interface Glyph { char: string; pose: DigitPose; }
interface Fading extends Glyph { since: number; }
type TurnMotion = { kind: "roll"; from: string } | { kind: "retarget"; from: readonly Fading[] };
interface Turn { at: number; motion: TurnMotion; }
const rollEnd = Math.max(numberMotion.inDelay + Math.max(numberMotion.inSharpen[1], numberMotion.inFade[1], numberMotion.inGrow[1]), numberMotion.outFade[1], numberMotion.outShrink[1]);
const turnLength = (m: TurnMotion) => (m.kind === "roll" ? rollEnd : numberMotion.retarget);
const posesAt = (m: TurnMotion, t: number, reduced: boolean): { incoming: DigitPose; outgoing: Glyph[] } => {
  const nm = numberMotion;
  if (m.kind === "roll") {
    const shrink = reduced ? 0 : ramp(t, nm.outShrink), tIn = t - (reduced ? 0 : nm.inDelay);
    return {
      incoming: { opacity: 1 - (1 - linear(tIn, nm.inFade)) ** nm.inFadeEase, blur: 1 - linear(tIn, nm.inSharpen), scale: nm.inScale + (1 - nm.inScale) * (reduced ? 1 : ramp(tIn, nm.inGrow)), rise: 1 - ramp(tIn, nm.inFade) },
      outgoing: [{ char: m.from, pose: { opacity: reduced ? 1 - linear(t, nm.inFade) : 1 - ramp(t, nm.outFade), blur: t >= nm.outFade[1] ? 0 : shrink, scale: 1 - (1 - nm.outScale) * shrink, rise: -ramp(t, nm.outFade) } }],
    };
  }
  const win = [0, nm.retarget] as const;
  return {
    incoming: { opacity: linear(t, win), blur: 0, scale: 1, rise: 0 },
    outgoing: m.from.map(({ char, pose, since }) => { const f = linear(t + since, win); return { char, pose: { ...pose, opacity: pose.opacity * (1 - f), blur: f >= 1 ? 0 : pose.blur } }; }),
  };
};
const startTurn = (prev: Turn | undefined, from: string, now: number, reduced: boolean, pace: number): Turn => {
  if (!prev) return { at: now, motion: { kind: "roll", from } };
  const t = ((now - prev.at) / 1000) * pace;
  if (t >= turnLength(prev.motion)) return { at: now, motion: { kind: "roll", from } };
  const { incoming, outgoing } = posesAt(prev.motion, t, reduced);
  const caught: Fading[] = prev.motion.kind === "retarget" ? prev.motion.from.map((g) => ({ ...g, since: g.since + t })) : outgoing.map((g) => ({ ...g, since: 0 }));
  const opOf = (g: Fading) => g.pose.opacity * (1 - linear(g.since, [0, numberMotion.retarget]));
  const shown = [{ char: from, pose: incoming, since: 0 }, ...caught].filter((g) => opOf(g) > 0);
  const drop = [...shown].sort((a, b) => opOf(a) - opOf(b)).slice(0, Math.max(0, shown.length - 4));
  return { at: now, motion: { kind: "retarget", from: shown.filter((g) => !drop.includes(g)) } };
};
export interface IslandNumberProps { value: number | string; className?: string; style?: CSSProperties; turn?: number; }
export const IslandNumber = ({ value, className, style, turn }: IslandNumberProps) => {
  const text = String(value), ctx = useIslandContext(), reduced = useReducedMotion(ctx?.reducedMotion ?? "user"), clock = ctx?.clock ?? defaultClock();
  const pace = turn === undefined || turn <= 0 ? 1 : rollEnd / turn;
  const [shown, setShown] = useState(text);
  const [change, setChange] = useState<{ id: number; turns: ReadonlyMap<number, Turn>; cells: ReadonlySet<number> } | null>(null);
  if (shown !== text) {
    const old = [...shown], from = [...Array<string>(Math.max(0, text.length - old.length)).fill(""), ...old].slice(-text.length), now = clock.now();
    const sameLen = change !== null && shown.length === text.length, turns = new Map<number, Turn>();
    if (sameLen) for (const [i, tr] of change.turns) if (((now - tr.at) / 1000) * pace < turnLength(tr.motion)) turns.set(i, tr);
    const turning = [...text].flatMap((ch, i) => (from[i] === ch ? [] : [i]));
    for (const i of turning) turns.set(i, startTurn(turns.get(i), from[i] ?? "", now, reduced, pace));
    setShown(text);
    setChange({ id: (change?.id ?? 0) + 1, turns, cells: new Set([...(sameLen ? change.cells : []), ...turning]) });
  }
  const outgoing = useRef(new Map<string, HTMLSpanElement>()), incoming = useRef(new Map<number, HTMLSpanElement>()), fontSize = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!change) return;
    const em = fontSize.current ? Number.parseFloat(getComputedStyle(fontSize.current).fontSize) || 16 : 16;
    const blurMax = reduced ? 0 : numberMotion.blurPerEm * em, roll = reduced ? 0 : numberMotion.roll * em;
    const paint = (el: HTMLSpanElement, p: DigitPose) => { el.style.opacity = `${p.opacity}`; writeBlur(el, blurMax * p.blur, true); el.style.transform = `translateY(${roll * p.rise}px) scale(${p.scale})`; };
    const rest = (el: HTMLSpanElement) => { el.style.opacity = "0"; writeBlur(el, 0, true); };
    const write = (nowMs: number) => {
      let done = true;
      for (const [i, tr] of change.turns) {
        const t = ((nowMs - tr.at) / 1000) * pace;
        if (t < turnLength(tr.motion)) done = false;
        const poses = posesAt(tr.motion, t, reduced), el = incoming.current.get(i);
        if (el) paint(el, poses.incoming);
        for (let k = 0; k < 4; k++) { const out = outgoing.current.get(`${i}:${k}`), g = poses.outgoing[k]; if (out && g) paint(out, g.pose); else if (out) rest(out); }
      }
      return done;
    };
    for (const [i, el] of incoming.current) if (!change.turns.has(i)) { el.style.opacity = "1"; writeBlur(el, 0, true); el.style.transform = "none"; }
    for (const [k, el] of outgoing.current) if (!change.turns.has(Number(k.split(":")[0]))) rest(el);
    if (write(clock.now())) return;
    let stop: (() => void) | null = clock.onFrame((now) => { if (write(now)) { stop?.(); stop = null; } });
    return () => { stop?.(); stop = null; };
  }, [change, clock, reduced, pace]);
  return (
    <span ref={fontSize} className={className} style={{ display: "inline", whiteSpace: "pre", ...style }} aria-label={text} role="text">
      {[...text].map((char, i) => {
        const tr = change?.turns.get(i);
        if (!change?.cells.has(i)) return <span key={i} aria-hidden="true">{char}</span>;
        const leaving = !tr ? [] : tr.motion.kind === "roll" ? [tr.motion.from] : tr.motion.from.map((g) => g.char);
        return (
          <span key={`cell:${i}`} aria-hidden="true" style={{ display: "inline-grid" }}>
            <span ref={(el) => { if (el) incoming.current.set(i, el); else incoming.current.delete(i); }} style={{ gridArea: "1 / 1", justifySelf: "center", opacity: tr ? 0 : 1 }}>{char}</span>
            {Array.from({ length: Math.max(1, leaving.length) }, (_, k) => (
              <span key={k} ref={(el) => { if (el) outgoing.current.set(`${i}:${k}`, el); else outgoing.current.delete(`${i}:${k}`); }} style={{ gridArea: "1 / 1", justifySelf: "center" }}>{leaving[k] ?? ""}</span>
            ))}
          </span>
        );
      })}
    </span>
  );
};
