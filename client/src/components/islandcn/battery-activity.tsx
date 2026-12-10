"use client";

import { type CSSProperties, type ReactNode, useId, useState } from "react";
import { islandMetrics, useIslandReducedMotion } from "@/lib/island/index";
import { IslandStyle } from "./island-style";
import { Caption, CompactText } from "./island-text";
import { islandInk, islandLine } from "./theme";

const expanded = islandMetrics.expanded;
const row = {
  height: expanded.minHeight - expanded.padding.top - expanded.padding.bottom,
  labelShift: -0.76,
  labelWidth: (islandMetrics.screen.width - 2 * expanded.sideInset - islandMetrics.idle.width) / 2 - expanded.padding.side + 26,
};
const chargeFill = { from: "#5afeb6", mid: "#62fd6b", to: "#63ff39", empty: "#2e7124" } as const;
const fillCss = `
.icn-battery-fill { transition: transform 600ms cubic-bezier(0.22, 1, 0.36, 1); transform-box: fill-box; transform-origin: 0 50%; }
@keyframes icn-battery-fill-in { from { transform: scaleX(0.06); } }
.icn-battery-fill-in { animation: icn-battery-fill-in 1000ms cubic-bezier(0.45, 0, 0.25, 1) both; }
@media (prefers-reduced-motion: reduce) { .icn-battery-fill, .icn-battery-fill-in { transition: none; animation: none; } }
`;

const ChargeFill = ({ since, scale, animate, children }: { since: number | undefined; scale: number; animate: boolean; children: ReactNode }) => {
  const [delay] = useState(() => (since === undefined ? 0 : 300 - (performance.now() - since)));
  const filling = animate && since !== undefined && delay > -1000;
  return (
    <g
      className={[animate ? "icn-battery-fill" : "", filling ? "icn-battery-fill-in" : ""].filter(Boolean).join(" ") || undefined}
      style={{ transform: `scaleX(${scale})`, transformBox: "fill-box", transformOrigin: "0 50%", ...(filling ? { animationDelay: `${Math.round(delay)}ms` } : {}) }}
    >
      {children}
    </g>
  );
};

const withAlpha = (color: string, alpha: number): string => {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color);
  if (!match?.[1]) return `color-mix(in srgb, ${color} ${Math.round(Math.min(1, Math.max(0, alpha)) * 100)}%, transparent)`;
  const hex = match[1].length === 3 ? [...match[1]].map((d) => d + d).join("") : match[1];
  const v = Number.parseInt(hex, 16);
  return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${alpha})`;
};

export const BatteryGlyph = ({ level, color, charging = false, width = 27, outline, fluid = false, fillSince }: {
  level: number; color: string; charging?: boolean; width?: number; outline?: string; fluid?: boolean; fillSince?: number;
}) => {
  const reduced = useIslandReducedMotion();
  const id = `icn-bat${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const scale = width / 36.1;
  const nub = { w: 1.9 * scale, h: 5.8 * scale, gap: 1.2 * scale };
  const body = { w: width - nub.w - nub.gap, h: 17 * scale };
  const value = Math.min(1, Math.max(0, level));
  const empty = outline ?? (charging ? chargeFill.empty : `color-mix(in srgb, ${color} 16%, var(--la-island-battery-empty, rgba(128, 128, 128, 0.14)))`);
  const borderStroke = outline ?? withAlpha(color, 0.28);
  const nubFill = value >= 0.99 ? (charging ? chargeFill.to : color) : withAlpha(color, 0.36);
  const strokeWidth = 0.85 * scale;
  return (
    <span aria-hidden style={fluid ? { display: "block", width: "100%", maxWidth: width, aspectRatio: `${width} / ${body.h}` } : { display: "block", width, height: body.h, flex: "none" }}>
      <IslandStyle id="battery" css={fillCss} />
      <svg width={fluid ? "100%" : width} height={fluid ? "100%" : body.h} viewBox={`0 0 ${width} ${body.h}`} style={{ display: "block", overflow: "visible" }}>
        <defs>
          <clipPath id={`${id}-body`}><rect width={body.w} height={body.h} rx={5 * scale} /></clipPath>
          {charging ? (
            <linearGradient id={`${id}-sheen`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor={chargeFill.from} /><stop offset="0.5" stopColor={chargeFill.mid} /><stop offset="1" stopColor={chargeFill.to} />
            </linearGradient>
          ) : null}
        </defs>
        <g clipPath={`url(#${id}-body)`}>
          <rect width={body.w} height={body.h} fill={empty} />
          <ChargeFill key={fillSince ?? "still"} since={fillSince} scale={Math.max(0.06, value)} animate={!reduced}>
            <rect width={body.w} height={body.h} fill={charging ? `url(#${id}-sheen)` : color} />
          </ChargeFill>
        </g>
        <rect x={strokeWidth / 2} y={strokeWidth / 2} width={body.w - strokeWidth} height={body.h - strokeWidth} rx={Math.max(1, 5 * scale - strokeWidth / 2)} fill="none" stroke={borderStroke} strokeWidth={strokeWidth} />
        <rect x={body.w + nub.gap} y={(body.h - nub.h) / 2} width={nub.w} height={nub.h} rx={nub.w / 2} fill={nubFill} />
      </svg>
    </span>
  );
};

export const ChargingRowLabel = ({ children, detail, color = islandInk.primary }: { children: ReactNode; detail?: ReactNode; color?: string }) => (
  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", justifyContent: "center", height: row.height, position: "relative", left: row.labelShift, gap: islandLine.stackGap, maxWidth: row.labelWidth }}>
    <CompactText color={color} style={{ flex: "0 1 auto", minWidth: 0, maxWidth: "100%" } as CSSProperties}>{children}</CompactText>
    {detail === undefined || detail === null || detail === "" ? null : <Caption style={{ minWidth: 0, maxWidth: "100%", fontWeight: 400 }}>{detail}</Caption>}
  </div>
);
