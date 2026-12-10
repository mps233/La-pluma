"use client";
/* eslint-disable react-hooks/refs -- islandcn keeps motion overrides in a ref so the activity store reads them lazily. */
import { type ReactNode, useMemo, useState } from "react";
import { createFrameClock, type IslandClock } from "./clock";
import { type IslandMetricsOverrides, type IslandMotionOverrides, resolveMetrics, resolveMotion } from "./config";
import { IslandContext, type IslandContextValue } from "./context";
import type { IslandMotion } from "./motion";
import { createIslandStore } from "./store";
import type { ReducedMotionSetting } from "./types";
export interface IslandProviderProps { children: ReactNode; clock?: IslandClock; metrics?: IslandMetricsOverrides; motion?: IslandMotionOverrides; reducedMotion?: ReducedMotionSetting; }
export const IslandProvider = ({ children, clock, metrics, motion, reducedMotion = "user" }: IslandProviderProps) => {
  const resolvedMetrics = useMemo(() => resolveMetrics(metrics), [metrics]);
  const resolvedMotion = useMemo(() => resolveMotion(motion), [motion]);
  const [motionRef] = useState(() => ({ current: resolvedMotion }));
  motionRef.current = resolvedMotion;
  const [core] = useState(() => {
    const islandClock = clock ?? createFrameClock({});
    return { clock: islandClock, store: createIslandStore({ clock: islandClock, motion: (): IslandMotion => motionRef.current }) };
  });
  const value = useMemo<IslandContextValue>(() => ({ store: core.store, clock: core.clock, metrics: resolvedMetrics, motion: resolvedMotion, reducedMotion }), [core, resolvedMetrics, resolvedMotion, reducedMotion]);
  return <IslandContext value={value}>{children}</IslandContext>;
};
