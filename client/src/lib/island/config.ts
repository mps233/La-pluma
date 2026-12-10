import { islandMetrics, type IslandMetrics } from "./metrics";
import { islandMotion, type IslandMotion } from "./motion";

type DeepPartial<T> = { [K in keyof T]?: T[K] extends number ? number : DeepPartial<T[K]> };
export type IslandMetricsOverrides = DeepPartial<IslandMetrics>;
export type IslandMotionOverrides = DeepPartial<IslandMotion>;

function merge<T>(base: T, over: unknown): T {
  if (over === undefined) return base;
  if (over === null || typeof over !== "object" || Array.isArray(over) || base === null || typeof base !== "object" || Array.isArray(base)) {
    return over as T;
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
    if (v !== undefined) out[k] = k in out ? merge(out[k], v) : v;
  }
  return out as T;
}

export const resolveMetrics = (o?: IslandMetricsOverrides): IslandMetrics => (o ? merge(islandMetrics, o) : islandMetrics);
export const resolveMotion = (o?: IslandMotionOverrides): IslandMotion => (o ? merge(islandMotion, o) : islandMotion);
