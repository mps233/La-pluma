"use client";

import type { CSSProperties, ReactNode } from "react";
import { islandMetrics } from "@/lib/island/index";
import { Caption, CompactText } from "./island-text";
import { islandInk, islandLine } from "./theme";

const expanded = islandMetrics.expanded;
const row = {
  height: expanded.minHeight - expanded.padding.top - expanded.padding.bottom,
  labelShift: -0.76,
  labelWidth: (islandMetrics.screen.width - 2 * expanded.sideInset - islandMetrics.idle.width) / 2 - expanded.padding.side + 26,
};

export const ChargingRowLabel = ({ children, detail, color = islandInk.primary }: { children: ReactNode; detail?: ReactNode; color?: string }) => (
  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", justifyContent: "center", height: row.height, position: "relative", left: row.labelShift, gap: islandLine.stackGap, maxWidth: row.labelWidth }}>
    <CompactText color={color} style={{ flex: "0 1 auto", minWidth: 0, maxWidth: "100%" } as CSSProperties}>{children}</CompactText>
    {detail === undefined || detail === null || detail === "" ? null : <Caption style={{ minWidth: 0, maxWidth: "100%", fontWeight: 400 }}>{detail}</Caption>}
  </div>
);
