/* eslint-disable react-refresh/only-export-components -- islandcn exports layout constants beside layout components. */

import type { CSSProperties, ReactNode } from "react";
import { islandMetrics } from "@/lib/island/index";
import { islandSafe } from "./theme";

const expanded = islandMetrics.expanded;
const corner = {
  leading: expanded.radius - expanded.padding.side,
  trailing: expanded.radius - (expanded.padding.trailing ?? expanded.padding.side),
  y: expanded.radius - expanded.padding.bottom,
};
const clipReach = islandMetrics.contentClip.radius - 1;
const bottomChord = Math.sqrt(Math.max(0, clipReach ** 2 - corner.y ** 2));

export const bottomInset = {
  leading: Math.max(0, corner.leading - bottomChord),
  trailing: Math.max(0, corner.trailing - bottomChord),
} as const;

const reachPadding: Record<"none" | "inset" | "lift" | "action", CSSProperties> = {
  none: {},
  inset: { paddingLeft: bottomInset.leading, paddingRight: bottomInset.trailing },
  lift: { paddingBottom: islandSafe.lift, paddingRight: islandSafe.mirror },
  action: { paddingLeft: islandSafe.action.leading, paddingRight: islandSafe.action.trailing, paddingBottom: islandSafe.action.bottom },
};

export const ExpandedBottom = ({ children, reach = "none", gap = 8, style }: { children: ReactNode; reach?: "none" | "inset" | "lift" | "action"; gap?: number; style?: CSSProperties }) => (
  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap, minWidth: 0, contain: "inline-size", ...reachPadding[reach], ...style }}>
    {children}
  </div>
);

export const sensorRowHeight = 26;

export const SensorRow = ({ children, glyph, align = "start" }: { children: ReactNode; glyph?: ReactNode; align?: "start" | "end" }) => (
  <div style={{ display: "flex", alignItems: "center", justifyContent: align === "end" ? "flex-end" : "flex-start", gap: 7, height: sensorRowHeight, maxWidth: islandSafe.besideSensor, minWidth: 0, paddingRight: align === "end" ? islandSafe.action.trailing : 0 }}>
    {glyph}
    <span style={{ display: "flex", minWidth: 0 }}>{children}</span>
  </div>
);
