import { islandMetrics } from "@/lib/island/index";
export const islandFont = '-apple-system, BlinkMacSystemFont, "Inter", "Geist", system-ui, sans-serif';
export const islandAccent = {
  lagoon: "#46f0c6",
  green: "var(--la-island-green, #1c7331)",
  greenFill: "var(--la-island-green-fill, #34c759)",
  red: "var(--la-island-red, #d70015)",
  orange: "var(--la-island-orange, #c25e00)",
  yellow: "#ffd60a",
  blue: "var(--la-island-blue, #007aff)",
  sky: "#64d2ff",
  pink: "#ff375f",
  purple: "#bf5af2",
} as const satisfies Record<string, string>;
export const islandInk = {
  primary: "var(--la-island-ink-primary, #1c1c1e)",
  secondary: "var(--la-island-ink-secondary, #5e5e63)",
  tertiary: "var(--la-island-ink-tertiary, #636368)",
  onAccent: "var(--app-on-accent, #ffffff)",
  track: "var(--la-island-track, rgba(60, 60, 67, 0.13))",
  fill: "var(--la-island-fill, rgba(60, 60, 67, 0.08))",
  fillPressed: "var(--la-island-fill-pressed, rgba(60, 60, 67, 0.15))",
} as const satisfies Record<string, string>;
export const islandSize = { compactGlyph: 22, compactText: 15, expandedTile: 52, expandedTileRadius: 12, expandedValue: 34, title: 17, subtitle: 15, caption: 13, button: 44 } as const satisfies Record<string, number>;
export const islandLine = { compact: 20, title: 22, subtitle: 20, caption: 16, stackGap: 1 } as const satisfies Record<string, number>;
const expanded = islandMetrics.expanded, leadingPad = expanded.padding.side, trailingPad = expanded.padding.trailing ?? leadingPad;
const cornerX = expanded.radius - leadingPad, cornerY = expanded.radius - expanded.padding.bottom, clipReach = islandMetrics.contentClip.radius - 1;
export const islandSafe = {
  action: { leading: cornerX - islandSize.button / 2, trailing: expanded.radius - trailingPad - islandSize.button / 2, bottom: cornerY - islandSize.button / 2 },
  lift: cornerY - Math.sqrt(clipReach ** 2 - cornerX ** 2),
  mirror: leadingPad - trailingPad,
  drop: Math.ceil(expanded.radius - expanded.padding.top - Math.sqrt(clipReach ** 2 - (islandSize.button / 2) ** 2)),
  besideSensor: Math.floor((375 - 2 * expanded.sideInset - islandMetrics.idle.width) / 2 - Math.max(leadingPad, trailingPad)) - 4,
} as const;
const trackingTable: Readonly<Record<number, number | undefined>> = { 13: 0, 15: 0, 17: -0.045, 20: -0.11, 34: -0.09 };
export const trackingFor = (size: number): number => trackingTable[size] ?? 0;
export const tint = (color: string, alpha: number): string => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color);
  if (!m?.[1]) return `color-mix(in srgb, ${color} ${Math.round(Math.min(1, Math.max(0, alpha)) * 100)}%, transparent)`;
  const v = Number.parseInt(m[1].length === 3 ? [...m[1]].map((d) => d + d).join("") : m[1], 16);
  return `rgba(${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}, ${alpha})`;
};
