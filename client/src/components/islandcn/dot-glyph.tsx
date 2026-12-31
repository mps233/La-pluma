"use client";

import type { CSSProperties } from "react";
import { DotMatrix } from "@/components/dot-matrix/dot-matrix";
import type { DotMatrixDot } from "@/components/dot-matrix/dot-matrix-dots";
import type { DotMatrixLatticeName, DotMatrixLatticeSpec } from "@/components/dot-matrix/dot-matrix-lattice";
import type { DotMatrixPatternName } from "@/components/dot-matrix/dot-matrix-patterns";
import type { DotMatrixStatus } from "@/components/dot-matrix/dot-matrix-primitive";
import { NumberText } from "./island-text";
import { mediaCompact, mediaRow } from "./media-row";
import { islandFont, islandInk, tint } from "./theme";

const BATTERY_LATTICE: DotMatrixLatticeSpec = { cols: 11, rows: 5, mask: "capsule" };
const SMALL_BATTERY_LATTICE: DotMatrixLatticeSpec = { cols: 7, rows: 3, mask: "capsule" };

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
  dot?: DotMatrixDot;
  grid?: number;
  speed?: number;
  value?: number;
  state?: DotMatrixStatus;
}

export function IslandDotGlyph({
  pattern,
  color,
  size = mediaCompact.bubbleThumb,
  lattice = "circle",
  dot = "square",
  grid: explicitGrid,
  speed = 1,
  value,
  state = "running",
}: IslandDotGlyphProps) {
  const grid = explicitGrid ?? (size <= 24 ? 5 : size <= 36 ? 7 : 9);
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
        state={state}
        look={{ grid, floor: 1, glow: 0.24, dot, speed, morph: "wave" }}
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
  dot = "square",
  grid,
  speed = 1,
  state = "running",
}: IslandDotGlyphProps) {
  if (size <= 30) {
    return <IslandDotGlyph pattern={pattern} color={color} size={size} lattice={lattice} dot={dot} grid={grid} speed={speed} state={state} />;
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
      <IslandDotGlyph pattern={pattern} color={color} size={innerSize} lattice={lattice} dot={dot} grid={grid} speed={speed} state={state} />
    </span>
  );
}

export function IslandDotRing({
  value,
  color,
  size = mediaCompact.ring,
  mark = "none",
  dot = "square",
  state = "running",
}: {
  value: number;
  color: string;
  size?: number;
  mark?: "count" | "none";
  dot?: DotMatrixDot;
  state?: DotMatrixStatus;
}) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  if (clamped >= 1) {
    return <IslandDotLead pattern="check" color={color} size={size} dot={dot} />;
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
        state={state}
        look={{ grid, floor: 1, glow: 0.22, dot, speed: 0.9, morph: "wave" }}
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
  state = "running",
}: {
  level: number;
  color: string;
  size?: "sm" | "md";
  state?: DotMatrixStatus;
}) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0));
  const small = size === "sm";
  const visualValue = Math.max(0.08, clamped);

  return (
    <span
      aria-hidden
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flex: "none",
        lineHeight: 0,
      }}
    >
      <DotMatrix
        pattern="progress"
        lattice={small ? SMALL_BATTERY_LATTICE : BATTERY_LATTICE}
        size={small ? 11 : 16}
        color={color}
        value={visualValue}
        state={state}
        enter={false}
        active
        look={{ dot: "diamond", floor: 1, glow: 1, speed: 1.25, morph: "wave" }}
        aria-hidden="true"
      />
    </span>
  );
}
