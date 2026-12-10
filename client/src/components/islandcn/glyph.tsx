"use client";

import type { ComponentType, CSSProperties } from "react";
import type { IslandGlyph } from "./glyphs";
import { islandInk, islandSize } from "./theme";

export type ForeignIcon = ComponentType<{ size?: number | string; color?: string; weight?: "fill" | "bold"; style?: CSSProperties }>;
export type GlyphIcon = IslandGlyph | ForeignIcon;

const isIslandGlyph = (icon: GlyphIcon): icon is IslandGlyph => "islandGlyph" in icon && icon.islandGlyph === true;

export const Glyph = ({ icon, color = islandInk.primary, size = islandSize.compactGlyph, weight = "fill" }: { icon: GlyphIcon; color?: string; size?: number; weight?: "fill" | "bold" }) => {
  if (isIslandGlyph(icon)) {
    const Drawn = icon;
    return <span aria-hidden style={{ display: "block", width: size, height: size, flex: "none", color }}><Drawn size={size} /></span>;
  }
  const Foreign = icon;
  return (
    <span aria-hidden style={{ display: "grid", placeItems: "center", width: size, height: size, flex: "none", color, overflow: "visible" }}>
      <Foreign size={Math.round(size * 1.1)} weight={weight} color="currentColor" style={{ margin: (-size * 0.1) / 2 }} />
    </span>
  );
};
