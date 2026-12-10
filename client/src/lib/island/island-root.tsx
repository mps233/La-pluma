"use client";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { type KeylineSetting, useIslandContext, useKeyline, useReducedMotion } from "./context";
import { deriveScene, type PressTarget } from "./store";
import { IslandSurface, type SurfaceInteraction } from "./surface";
export interface IslandProps { placement?: "container" | "viewport"; label?: string; className?: string; style?: CSSProperties; keyline?: KeylineSetting; backdrop?: string; }
export const Island = ({ placement = "container", label = "Live activities", className, style, keyline = "auto", backdrop }: IslandProps) => {
  const ctx = useIslandContext();
  if (!ctx) throw new Error("islandcn: <Island /> must be inside <IslandProvider>.");
  const { store, clock, metrics, motion } = ctx;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const scene = useMemo(() => deriveScene(snapshot), [snapshot]);
  const reduced = useReducedMotion(ctx.reducedMotion), keylineAlpha = useKeyline(keyline, backdrop, metrics);
  const root = useRef<HTMLDivElement | null>(null), expanded = scene.presentation.kind === "expanded";
  useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (e: PointerEvent) => { if (!(e.target instanceof Node && root.current?.contains(e.target))) store.api.collapse(); };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const focusInside = root.current?.contains(document.activeElement) ?? false;
      store.api.collapse();
      if (focusInside) root.current?.querySelector<HTMLButtonElement>('[data-islandcn-hit="pill"]')?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true); document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("pointerdown", onPointerDown, true); document.removeEventListener("keydown", onKeyDown); };
  }, [expanded, store]);
  const setRoot = useCallback((el: HTMLDivElement | null) => { root.current = el; }, []);
  const interaction = useMemo<SurfaceInteraction>(() => {
    const primary = scene.primary?.label ?? null;
    return {
      pillLabel: primary === null ? null : expanded ? `${primary}，已展开。按 Esc 收起。` : `${primary}，按回车展开。`,
      bubbleLabel: scene.detached ? `${scene.detached.label}，按回车展开。` : null, expanded,
      onPressStart: (target: PressTarget, e) => { if (e.button === 0) store.press(target); },
      onPressEnd: () => store.release(), onPressCancel: () => store.release({ cancel: true }),
      onActivate: (target: PressTarget) => {
        if (expanded) { store.api.collapse(); return; }
        const act = target === "bubble" ? scene.detached : scene.primary;
        if (act) store.api.expand(act.id);
      },
    };
  }, [scene, expanded, store]);
  return (
    <IslandSurface presentation={scene.presentation} contentKey={scene.contentKey} change={{ id: snapshot.changeId, at: snapshot.changedAt, instant: snapshot.instant }}
      pressed={snapshot.pressed} joining={snapshot.joining} pressStyle="swell" activityId={scene.primary?.id ?? null} alerting={snapshot.expanded?.reason === "alert"}
      handingOff={snapshot.handoff !== null} placement={placement} regionLabel={label} liveLabel={scene.label} clock={clock} metrics={metrics} motion={motion}
      reduced={reduced} keyline={keylineAlpha} interaction={interaction} className={className} style={style} rootRef={setRoot} />
  );
};
