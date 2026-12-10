"use client";
/* eslint-disable react-refresh/only-export-components, react-hooks/purity -- islandcn reads performance.now() to time the digit animation on its own clock. */
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
export const steadyTurn = { inFade: [0, 0.08], outFade: [0.04, 0.12], grow: [0, 0.12], scale: 0.92, blurPerEm: 0.03 } as const satisfies Record<string, number | readonly [number, number]>;
const TURN_SECONDS = Math.max(steadyTurn.outFade[1], steadyTurn.grow[1], steadyTurn.inFade[1]);
const progress = (t: number, [from, to]: readonly [number, number]) => Math.min(1, Math.max(0, (t - from) / (to - from)));
const smooth = (u: number) => u * u * (3 - 2 * u);
interface Pose { opacity: number; blur: number; scale: number; }
const incomingAt = (t: number): Pose => {
  const f = progress(t, steadyTurn.inFade), g = progress(t, steadyTurn.grow);
  return { opacity: smooth(f), blur: 1 - f, scale: steadyTurn.scale + (1 - steadyTurn.scale) * (1 - (1 - g) ** 2) };
};
const outgoingAt = (t: number): Pose => {
  const f = progress(t, steadyTurn.outFade);
  return { opacity: 1 - smooth(f), blur: f >= 1 ? 0 : f, scale: 1 - (1 - steadyTurn.scale) * f * f };
};
export const SteadyNumber = ({ value, style }: { value: number | string; style?: CSSProperties }) => {
  const text = String(value);
  const [shown, setShown] = useState(text);
  const [changes, setChanges] = useState<{ turns: ReadonlyMap<number, { from: string; at: number }>; cells: ReadonlySet<number> }>({ turns: new Map(), cells: new Set() });
  if (shown !== text) {
    const now = performance.now(), turns = new Map<number, { from: string; at: number }>();
    for (const [place, tr] of changes.turns) if ((now - tr.at) / 1000 < TURN_SECONDS && place < text.length) turns.set(place, tr);
    const before = [...shown], after = [...text];
    for (let place = 0; place < after.length; place++) {
      const from = before[before.length - 1 - place] ?? "";
      if (from !== after[after.length - 1 - place]) turns.set(place, { from, at: now });
    }
    setShown(text);
    setChanges({ turns, cells: new Set([...changes.cells, ...turns.keys()]) });
  }
  const wrapper = useRef<HTMLSpanElement | null>(null), incoming = useRef(new Map<number, HTMLSpanElement>()), outgoing = useRef(new Map<number, HTMLSpanElement>());
  useLayoutEffect(() => {
    const em = wrapper.current ? Number.parseFloat(getComputedStyle(wrapper.current).fontSize) || 16 : 16, blurMax = steadyTurn.blurPerEm * em;
    const paint = (el: HTMLSpanElement | undefined, p: Pose) => {
      if (!el) return;
      el.style.opacity = p.opacity.toFixed(3);
      const b = blurMax * p.blur;
      el.style.filter = b > 0.01 ? `blur(${b.toFixed(2)}px)` : "none";
      el.style.transform = p.scale === 1 ? "none" : `scale(${p.scale.toFixed(4)})`;
    };
    const rest: Pose = { opacity: 1, blur: 0, scale: 1 }, gone: Pose = { opacity: 0, blur: 0, scale: 1 };
    for (const place of changes.cells) if (!changes.turns.has(place)) { paint(incoming.current.get(place), rest); paint(outgoing.current.get(place), gone); }
    const write = (now: number) => {
      let done = true;
      for (const [place, tr] of changes.turns) {
        const t = (now - tr.at) / 1000;
        if (t < TURN_SECONDS) done = false;
        paint(incoming.current.get(place), t >= TURN_SECONDS ? rest : incomingAt(t));
        paint(outgoing.current.get(place), t >= TURN_SECONDS ? gone : outgoingAt(t));
      }
      return done;
    };
    if (write(performance.now())) return;
    let frame = 0;
    const tick = (now: number) => { frame = write(now) ? 0 : window.requestAnimationFrame(tick); };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [changes]);
  const chars = [...text];
  return (
    <span ref={wrapper} aria-label={text} role="text" style={{ display: "inline", whiteSpace: "pre", ...style }}>
      {chars.map((char, index) => {
        const place = chars.length - 1 - index;
        if (!changes.cells.has(place)) return <span key={`c${place}`} aria-hidden="true">{char}</span>;
        const tr = changes.turns.get(place);
        return (
          <span key={`cell${place}`} aria-hidden="true" style={{ display: "inline-grid" }}>
            <span ref={(el) => { if (el) incoming.current.set(place, el); else incoming.current.delete(place); }} style={{ gridArea: "1 / 1", justifySelf: "center", opacity: tr ? 0 : 1, willChange: "opacity, transform, filter" }}>{char}</span>
            <span ref={(el) => { if (el) outgoing.current.set(place, el); else outgoing.current.delete(place); }} style={{ gridArea: "1 / 1", justifySelf: "center", opacity: tr ? 1 : 0, willChange: "opacity, transform, filter" }}>{tr?.from ?? ""}</span>
          </span>
        );
      })}
    </span>
  );
};
