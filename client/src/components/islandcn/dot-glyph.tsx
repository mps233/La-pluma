"use client";

import type { CSSProperties } from "react";
import { DotMatrix } from "@/components/dot-matrix/dot-matrix";
import type { DotMatrixLatticeName, DotMatrixLatticeSpec } from "@/components/dot-matrix/dot-matrix-lattice";
import type { DotMatrixPatternName } from "@/components/dot-matrix/dot-matrix-patterns";
import { NumberText } from "./island-text";
import { mediaCompact, mediaRow } from "./media-row";
import { islandFont, islandInk, tint } from "./theme";

const BATTERY_LATTICE: DotMatrixLatticeSpec = { cols: 7, rows: 3 };
const SMALL_BATTERY_LATTICE: DotMatrixLatticeSpec = { cols: 5, rows: 3 };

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
  const grid = size <= 24 ? 5 : size <= 36 ? 7 : 9;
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
        look={{ grid, floor: 1, glow: 0.24, dot: "square", speed, morph: "wave" }}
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
  const grid = large ? 9 : 5;
  const percent = Math.floor(clamped * 100);
  const visualValue = Math.max(0.12, clamped);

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
        look={{ grid, floor: 1, glow: 0.22, dot: "square", speed: 0.9, morph: "wave" }}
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

export function IslandDotBattery({
  level,
  color,
  size = "md",
}: {
  level: number;
  color: string;
  size?: "sm" | "md";
}) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0));
  const full = clamped >= 0.99;
  const small = size === "sm";
  const visualValue = Math.max(0.08, clamped);

  return (
    <span
      aria-hidden
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: small ? 1 : 1.5,
        flex: "none",
      }}
    >
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          padding: small ? 1.5 : 2,
          borderRadius: small ? 3.5 : 4.5,
          background: `color-mix(in srgb, ${color} 8%, var(--la-island-battery-empty, rgba(128, 128, 128, 0.14)))`,
          boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 32%, transparent)`,
          lineHeight: 0,
        }}
      >
        <DotMatrix
          pattern="progress"
          lattice={small ? SMALL_BATTERY_LATTICE : BATTERY_LATTICE}
          size={small ? 9 : 12}
          color={color}
          value={visualValue}
          look={{ dot: "square", floor: 1, glow: 0.26, speed: full ? 0.5 : 0.9, morph: "wave" }}
          aria-hidden="true"
        />
      </span>
      <span
        style={{
          width: small ? 1.5 : 2,
          height: small ? 5 : 6,
          borderRadius: 1,
          background: full ? color : `color-mix(in srgb, ${color} 44%, transparent)`,
          flex: "none",
        }}
      />
    </span>
  );
}
