"use client";

/* eslint-disable react-refresh/only-export-components -- islandcn exports row metrics beside media components. */

import type { ReactNode } from "react";
import { islandMetrics } from "@/lib/island/index";
import { ExpandedSubtitle, ExpandedTitle } from "./island-text";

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
