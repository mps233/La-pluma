"use client";

/* eslint-disable react-refresh/only-export-components -- islandcn exports row metrics beside media components. */

import type { CSSProperties, ReactNode } from "react";
import { islandMetrics } from "@/lib/island/index";
import { Glyph, type GlyphIcon } from "./glyph";
import { ArrowUpGlyph, CheckGlyph } from "./glyphs";
import { ExpandedSubtitle, ExpandedTitle, NumberText } from "./island-text";
import { ProgressRing } from "./progress-ring";
import { islandFont, islandInk, tint } from "./theme";

const expanded = islandMetrics.expanded;
const trailingPad = expanded.padding.trailing ?? expanded.padding.side;

export const mediaRow = {
  row: 47, lead: 50, leadInset: 16.3, photo: 44, photoRadius: 16,
  ring: 48, ringThickness: 4, ringInset: 17.1, ringFigure: 17, stop: 15, stopRadius: 3.5,
  lineSize: 14, lineHeight: 18, lineLift: -4.5, titleLift: -2, textInset: -1.4, textBox: 27,
} as const satisfies Record<string, number>;

export const mediaCompact = { thumb: 24, thumbRadius: 5.5, bubbleThumb: 22, ring: 20, ringThickness: 2.6, figure: 9 } as const satisfies Record<string, number>;

export const MediaLead = ({ children }: { children: ReactNode }) => (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: mediaRow.lead, height: mediaRow.row, marginLeft: mediaRow.leadInset - expanded.padding.side }}>
    {children}
  </div>
);

export const MediaText = ({ line, title }: { line: ReactNode; title: ReactNode }) => (
  <div style={{ width: 640, maxWidth: "100%", height: mediaRow.textBox, minWidth: 0, textAlign: "left", marginLeft: mediaRow.textInset }}>
    <ExpandedSubtitle style={{ fontSize: mediaRow.lineSize, lineHeight: `${mediaRow.lineHeight}px`, marginTop: mediaRow.lineLift }}>{line}</ExpandedSubtitle>
    <ExpandedTitle style={{ marginTop: mediaRow.titleLift }}>{title}</ExpandedTitle>
  </div>
);

export const MediaTrail = ({ children }: { children: ReactNode }) => (
  <div style={{ display: "flex", alignItems: "center", height: mediaRow.row, marginRight: mediaRow.ringInset - trailingPad }}>{children}</div>
);

const figureStyle = (size: number): CSSProperties => ({
  display: "block", fontFamily: islandFont, fontSize: size, fontWeight: 600, lineHeight: 1, color: islandInk.primary, WebkitFontSmoothing: "antialiased",
});

export const CountRing = ({ value, accent, size = mediaCompact.ring }: { value: number; accent: string; size?: number }) => {
  const large = size > 30;
  const percent = Math.floor(Math.min(1, Math.max(0, value)) * 100);
  return (
    <ProgressRing value={value} color={accent} track={tint(accent, 0.22)} size={size} thickness={large ? mediaRow.ringThickness : mediaCompact.ringThickness}>
      <NumberText value={percent} motion={large ? "steady" : "none"} style={figureStyle(large ? mediaRow.ringFigure : mediaCompact.figure)} />
    </ProgressRing>
  );
};

export const DoneDisc = ({ accent, size = mediaCompact.ring }: { accent: string; size?: number }) => (
  <span aria-hidden style={{ display: "grid", placeItems: "center", width: size, height: size, flex: "none", borderRadius: "50%", background: accent }}>
    <Glyph icon={CheckGlyph} color={islandInk.onAccent} size={Math.round(size * 0.62)} />
  </span>
);

export const ShareRing = ({ value, accent, mark = "none", size = mediaCompact.ring }: { value: number; accent: string; mark?: "count" | "stop" | "up" | "down" | "none"; size?: number }) => {
  if (value >= 1) return <DoneDisc accent={accent} size={size} />;
  const large = size > 30;
  if (mark === "count") return <CountRing value={value} accent={accent} size={size} />;
  const inside = !large || mark === "none" ? null : mark === "stop"
    ? <span aria-hidden style={{ display: "block", width: mediaRow.stop, height: mediaRow.stop, borderRadius: mediaRow.stopRadius, background: accent }} />
    : <span style={{ display: "grid", transform: mark === "down" ? "rotate(180deg)" : undefined }}><ArrowUpGlyph size={20} color={accent} /></span>;
  return (
    <ProgressRing value={value} color={accent} track={tint(accent, 0.22)} size={size} thickness={large ? mediaRow.ringThickness : mediaCompact.ringThickness}>
      {inside}
    </ProgressRing>
  );
};

export const SharePicture = ({ icon, accent, size = mediaCompact.bubbleThumb }: { icon: GlyphIcon; accent: string; size?: number }) =>
  size <= 30 ? (
    <Glyph icon={icon} color={accent} size={size} />
  ) : (
    <span style={{ display: "grid", placeItems: "center", width: size, height: size, borderRadius: "50%", background: tint(accent, 0.2) }}>
      <Glyph icon={icon} color={accent} size={Math.round(size * 0.52)} />
    </span>
  );
