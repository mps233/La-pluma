"use client";
/* eslint-disable react-hooks/refs, react-hooks/exhaustive-deps, react-hooks/use-memo -- islandcn builds the activity from a caller-supplied content function and keeps it in a ref. */
import { type DependencyList, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { type ActivityOptions, type ActivityUpdate, useIslandActions } from "@/lib/island/index";
export interface ActivityControls {
  readonly id: string;
  alert(): void;
  expand(): void;
  collapse(): void;
}
const subscribeNever = () => () => undefined;
const useHydrated = () => useSyncExternalStore(subscribeNever, () => true, () => false);
export const useActivity = (build: () => ActivityOptions, deps: DependencyList): ActivityControls => {
  const island = useIslandActions();
  const latest = useRef(build);
  latest.current = build;
  const hydrated = useHydrated();
  const options = useMemo(() => (hydrated ? latest.current() : undefined), [hydrated, ...deps]);
  const id = options?.id ?? "";
  useEffect(() => {
    if (options === undefined) return;
    island.start(latest.current());
    return () => island.end(id);
  }, [island, id]);
  useEffect(() => {
    if (options === undefined) return;
    const { id: _id, alert: _alert, ...content } = options;
    const update: ActivityUpdate = content;
    island.update(id, update);
  }, [island, id, options]);
  return useMemo(
    () => ({
      id,
      alert: () => island.update(id, { alert: true }),
      expand: () => island.expand(id),
      collapse: () => island.collapse(),
    }),
    [island, id],
  );
};
export const useLatest = <T,>(value: T) => {
  const ref = useRef(value);
  ref.current = value;
  return ref;
};
