"use client";
/* eslint-disable react-refresh/only-export-components -- islandcn exports its text helpers beside the text components. */
import type { CSSProperties, ReactNode } from "react";
import { type CompactContent, IslandNumber, useIslandReducedMotion } from "@/lib/island/index";
import { IslandStyle } from "./island-style";
import { SteadyNumber } from "./steady-number";
import { islandFont, islandInk, islandLine, islandSize, trackingFor } from "./theme";
interface TextProps { children: ReactNode; color?: string; style?: CSSProperties; }
const base: CSSProperties = { fontFamily: islandFont, margin: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", WebkitFontSmoothing: "antialiased" };
const oneLine: CSSProperties = { whiteSpace: "normal", overflowWrap: "break-word", display: "-webkit-box", WebkitLineClamp: 1, WebkitBoxOrient: "vertical" };
export const feedTurn = 0.25;
export const tabularFigures = { fontVariantNumeric: "tabular-nums" } as const satisfies CSSProperties;
export type NumberMotion = "live" | "steady" | "none";
export const NumberText = ({ value, style, turn, motion = "live" }: { value: number | string; style?: CSSProperties; turn?: number; motion?: NumberMotion }) => {
  const reduced = useIslandReducedMotion(), figures = { ...tabularFigures, ...style };
  if (reduced || motion === "none") return <span style={figures}>{value}</span>;
  return motion === "steady" ? <SteadyNumber value={value} style={figures} /> : <IslandNumber value={value} style={figures} turn={turn} />;
};
export const CompactText = ({ children, color = islandInk.primary, style }: TextProps) => (
  <span style={{ ...base, display: "block", fontSize: islandSize.compactText, fontWeight: 600, lineHeight: `${islandLine.compact}px`, color, ...style }}>{children}</span>
);
export const ExpandedTitle = ({ children, color = islandInk.primary, style }: TextProps) => (
  <span style={{ ...base, ...oneLine, fontSize: islandSize.title, fontWeight: 600, lineHeight: `${islandLine.title}px`, letterSpacing: trackingFor(islandSize.title), color, ...style }}>{children}</span>
);
export const ContextLabel = ({ children, color = islandInk.secondary, style }: TextProps) => (
  <span style={{ ...base, display: "block", minWidth: 0, fontSize: islandSize.subtitle, fontWeight: 500, lineHeight: `${islandLine.subtitle}px`, color, ...style }}>{children}</span>
);
export const ExpandedSubtitle = ({ children, color = islandInk.secondary, style }: TextProps) => (
  <span style={{ ...base, ...oneLine, fontSize: islandSize.subtitle, fontWeight: 400, lineHeight: `${islandLine.subtitle}px`, color, ...style }}>{children}</span>
);
export const Caption = ({ children, color = islandInk.secondary, style }: TextProps) => (
  <span style={{ ...base, display: "block", fontSize: islandSize.caption, fontWeight: 500, lineHeight: `${islandLine.caption}px`, color, ...style }}>{children}</span>
);
export const MinimalPair = ({ leading, trailing }: { leading: ReactNode; trailing: ReactNode }) => (
  <span style={{ display: "flex", alignItems: "center", gap: 7 }}>{leading}{trailing}</span>
);
const bubbleCss = `.icn-in-pill{display:contents}.icn-in-bubble{display:none}[data-slot="splitDetachedLeading"] .icn-in-pill,[data-slot="splitDetachedTrailing"] .icn-in-pill{display:none}[data-slot="splitDetachedLeading"] .icn-in-bubble,[data-slot="splitDetachedTrailing"] .icn-in-bubble{display:contents}`;
export const BubbleForm = ({ bubble, children }: { bubble: ReactNode; children: ReactNode }) => (
  <><IslandStyle id="bubble-form" css={bubbleCss} /><span className="icn-in-pill">{children}</span><span className="icn-in-bubble">{bubble}</span></>
);
export const withBubble = (compact: CompactContent, bubble: ReactNode): CompactContent => ({
  leading: <BubbleForm bubble={bubble}>{compact.leading}</BubbleForm>,
  trailing: compact.trailing === undefined || compact.trailing === null ? compact.trailing : <BubbleForm bubble={null}>{compact.trailing}</BubbleForm>,
});
