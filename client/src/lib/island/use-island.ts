"use client";
import { useSyncExternalStore } from "react";
import { useIslandContext, useReducedMotion } from "./context";
import type { IslandApi } from "./types";
export const useIsland = (): IslandApi => {
  const context = useIslandContext();
  if (!context) throw new Error("islandcn: useIsland() must be called inside <IslandProvider>.");
  const { store } = context;
  useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return store.api;
};
export const useIslandActions = (): IslandApi => {
  const context = useIslandContext();
  if (!context) throw new Error("islandcn: useIslandActions() must be called inside <IslandProvider>.");
  return context.store.api;
};
export const useIslandReducedMotion = (): boolean => {
  const context = useIslandContext();
  return useReducedMotion(context?.reducedMotion ?? "user");
};
