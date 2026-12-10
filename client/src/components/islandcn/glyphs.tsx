"use client";

import type { CSSProperties, ReactNode } from "react";
import { SFSymbol } from "@/icons";
import { arrow_down_to_line, arrow_up, checkmark, checkmark_circle, chevron_left_forwardslash_chevron_right, desktopcomputer, exclamationmark_triangle, shippingbox, sparkles, stop_fill, type SfSymbolGlyph } from "@/icons/glyphs";

export interface GlyphDrawingProps {
  size?: number;
  color?: string;
  style?: CSSProperties;
}

export type IslandGlyph = ((props: GlyphDrawingProps) => ReactNode) & {
  readonly islandGlyph: true;
  readonly displayName: string;
};

const inkScale = 1.18;

const glyph = (name: string, symbol: SfSymbolGlyph, symbolName: string): IslandGlyph => {
  const Drawn = ({ size = 22, color = "currentColor", style }: GlyphDrawingProps) => (
    <SFSymbol
      glyph={symbol}
      symbolName={symbolName}
      size={Math.round(size * inkScale * 100) / 100}
      style={{ display: "block", flex: "none", color, margin: (-size * (inkScale - 1)) / 2, ...style }}
    />
  );
  return Object.assign(Drawn, { islandGlyph: true as const, displayName: name });
};

export const StopGlyph = glyph("StopGlyph", stop_fill, "stop.fill");
export const CheckGlyph = glyph("CheckGlyph", checkmark, "checkmark");
export const CheckCircleGlyph = glyph("CheckCircleGlyph", checkmark_circle, "checkmark.circle");
export const WarningGlyph = glyph("WarningGlyph", exclamationmark_triangle, "exclamationmark.triangle");
export const ArrowUpGlyph = glyph("ArrowUpGlyph", arrow_up, "arrow.up");
export const PackageGlyph = glyph("PackageGlyph", shippingbox, "shippingbox");
export const DownloadGlyph = glyph("DownloadGlyph", arrow_down_to_line, "arrow.down.to.line");
export const TerminalGlyph = glyph("TerminalGlyph", chevron_left_forwardslash_chevron_right, "chevron.left.forwardslash.chevron.right");
export const SparkleGlyph = glyph("SparkleGlyph", sparkles, "sparkles");
export const DesktopGlyph = glyph("DesktopGlyph", desktopcomputer, "desktopcomputer");
