"use client";

import type { CSSProperties } from "react";
import { DotMatrix } from "@/components/dot-matrix/dot-matrix";
import type { DotMatrixLatticeName } from "@/components/dot-matrix/dot-matrix-lattice";
import type { DotMatrixPatternName } from "@/components/dot-matrix/dot-matrix-patterns";
import { NumberText } from "./island-text";
import { mediaCompact, mediaRow } from "./media-row";
import { islandFont, islandInk, tint } from "./theme";

const figureStyle = (size: number): CSSProperties => ({
  display: "block",
  fontFamily: islandFont,
  fontSize: size,
  fontWeight: 600,
  lineHeight: 1,
  color: islandInk.primary,
  WebkitFontSmoothing: "antialiased",
});

export interface IslandDotGlyphProps {
  pattern: DotMatrixPatternName;
  color: string;
  size?: number;
  lattice?: DotMatrixLatticeName;
  speed?: number;
  value?: number;
}

export function IslandDotGlyph({
  pattern,
  color,
  size = mediaCompact.bubbleThumb,
  lattice = "circle",
  speed = 1,
  value,
}: IslandDotGlyphProps) {
  const grid = size <= 24 ? 7 : size <= 36 ? 9 : 11;
  return (
    <span
      aria-hidden
      style={{
        display: "inline-grid",
        placeItems: "center",
        width: size,
        height: size,
        flex: "none",
      }}
    >
      <DotMatrix
        pattern={pattern}
        lattice={lattice}
        size={size}
        color={color}
        value={value}
        look={{ grid, floor: 0.18, glow: 0.48, dot: "round", speed, morph: "wave" }}
        aria-hidden="true"
      />
    </span>
  );
}

export function IslandDotLead({
  pattern,
  color,
  size = mediaCompact.bubbleThumb,
  lattice = "circle",
  speed = 1,
}: IslandDotGlyphProps) {
  if (size <= 30) {
    return <IslandDotGlyph pattern={pattern} color={color} size={size} lattice={lattice} speed={speed} />;
  }
  const innerSize = Math.round(size * 0.72);
  return (
    <span
      aria-hidden
      style={{
        display: "grid",
        placeItems: "center",
        width: size,
        height: size,
        flex: "none",
        borderRadius: "50%",
        background: tint(color, 0.14),
      }}
    >
      <IslandDotGlyph pattern={pattern} color={color} size={innerSize} lattice={lattice} speed={speed} />
    </span>
  );
}

export function IslandDotRing({
  value,
  color,
  size = mediaCompact.ring,
  mark = "none",
}: {
  value: number;
  color: string;
  size?: number;
  mark?: "count" | "none";
}) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  if (clamped >= 1) {
    return <IslandDotLead pattern="check" color={color} size={size} />;
  }
  const large = size > 30;
  const grid = large ? 11 : 7;
  const percent = Math.floor(clamped * 100);
  const visualValue = Math.max(0.1, clamped);

  return (
    <span
      aria-hidden
      style={{
        position: "relative",
        display: "inline-grid",
        placeItems: "center",
        width: size,
        height: size,
        flex: "none",
      }}
    >
      <DotMatrix
        pattern="progressRing"
        lattice="ring"
        size={size}
        color={color}
        value={visualValue}
        look={{ grid, floor: 0.22, glow: 0.45, dot: "round", speed: 0.9, morph: "wave" }}
        aria-hidden="true"
      />
      {large && mark === "count" && (
        <span
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            placeItems: "center",
            pointerEvents: "none",
          }}
        >
          <NumberText value={percent} motion="steady" style={figureStyle(mediaRow.ringFigure - 3)} />
        </span>
      )}
    </span>
  );
}
