"use client";
/* eslint-disable react-refresh/only-export-components -- islandcn kit exports its clock formatters beside the component. */
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { NumberText, type NumberMotion, feedTurn } from "./island-text";
import { islandFont } from "./theme";
export type TickingTimeSource = { kind: "elapsed"; since: number } | { kind: "remaining"; until: number } | { kind: "fixed"; ms: number };
export const formatClock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), ss = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};
const msFor = (s: TickingTimeSource, now: number) => s.kind === "elapsed" ? now - s.since : s.kind === "remaining" ? Math.ceil((s.until - now) / 1000) * 1000 : s.ms;
export const TickingTime = ({ source, format = formatClock, onEnd, style, now = Date.now, motion = "steady" }: { source: TickingTimeSource; format?: (ms: number) => string; onEnd?: () => void; style?: CSSProperties; now?: () => number; motion?: NumberMotion }) => {
  const [text, setText] = useState(() => format(msFor(source, now())));
  const latest = useRef({ format, onEnd, now });
  latest.current = { format, onEnd, now };
  const key = source.kind === "elapsed" ? source.since : source.kind === "remaining" ? source.until : source.ms;
  useEffect(() => {
    if (source.kind === "fixed") { setText(latest.current.format(source.ms)); return; }
    let timer = 0, ended = false;
    const tick = () => {
      const { format: fmt, onEnd: end, now: clock } = latest.current, t = clock(), ms = msFor(source, t);
      setText(fmt(ms));
      if (source.kind === "remaining" && ms <= 0) { if (!ended) { ended = true; end?.(); } return; }
      const raw = source.kind === "remaining" ? source.until - t : t - source.since, into = ((raw % 1000) + 1000) % 1000;
      timer = window.setTimeout(tick, Math.max(16, (source.kind === "remaining" ? into || 1000 : 1000 - into) + 4));
    };
    tick();
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key is the source's identity, so a new object with the same time must not restart the clock.
  }, [source.kind, key]);
  return <NumberText value={text} style={{ fontFamily: islandFont, ...style }} turn={feedTurn} motion={motion} />;
};
