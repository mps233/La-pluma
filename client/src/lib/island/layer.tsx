"use client";
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { IslandMetrics } from "./metrics";
import type { IslandPresentation } from "./types";
export type SlotName =
  | "root" | "leading" | "trailing" | "attached" | "detached"
  | "splitAttachedLeading" | "splitAttachedTrailing" | "splitDetachedLeading" | "splitDetachedTrailing"
  | "expanded" | "expandedClip" | "expandedInner" | "expandedLeading" | "expandedCenter" | "expandedTrailing" | "expandedBottom";
export type RegisterSlot = (slot: SlotName, element: HTMLElement | null) => void;
const slotBase: CSSProperties = { position: "absolute", top: 0, left: 0, display: "flex", alignItems: "center", willChange: "transform, opacity, filter", transformOrigin: "50% 50%" };
const intrinsic: CSSProperties = { width: "max-content", maxWidth: "100%" };
const fitText = (c: ReactNode, maxWidth: number) =>
  typeof c === "string" || typeof c === "number" ? <span style={{ display: "block", maxWidth, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c}</span> : c;
const Slot = ({ name, register, style, children }: { name: SlotName; register: RegisterSlot; style: CSSProperties; children?: ReactNode }) => (
  <div data-slot={name} ref={(el) => register(name, el)} style={style}>{children}</div>
);
export const IslandLayer = ({ presentation, register, metrics, expandedWidth, leaving }: { presentation: IslandPresentation; register: RegisterSlot; metrics: IslandMetrics; expandedWidth: number; leaving: boolean }) => {
  const root = (children: ReactNode) => (
    <div ref={(el) => register("root", el)} data-layer={presentation.kind} aria-hidden={leaving || undefined} inert={leaving} style={{ position: "absolute", inset: 0, pointerEvents: presentation.kind === "expanded" && !leaving ? "auto" : "none" }}>
      {children}
    </div>
  );
  if (presentation.kind === "idle") return root(null);
  if (presentation.kind === "compact") {
    const max = metrics.compact.maxSlotWidth, style: CSSProperties = { ...slotBase, height: metrics.compact.height, width: "max-content", maxWidth: max, overflowX: "clip" };
    return root(<><Slot name="leading" register={register} style={style}>{fitText(presentation.leading, max)}</Slot><Slot name="trailing" register={register} style={style}>{fitText(presentation.trailing, max)}</Slot></>);
  }
  if (presentation.kind === "minimal") {
    const box: CSSProperties = { ...slotBase, height: metrics.minimal.height }, split = presentation.split;
    return root(<>
      <Slot name="attached" register={register} style={box}>{presentation.attached}</Slot>
      {presentation.detached !== undefined ? <Slot name="detached" register={register} style={box}>{presentation.detached}</Slot> : null}
      {split ? <>
        <Slot name="splitAttachedLeading" register={register} style={box}>{split.attached.leading}</Slot>
        <Slot name="splitAttachedTrailing" register={register} style={box}>{split.attached.trailing}</Slot>
        <Slot name="splitDetachedLeading" register={register} style={box}>{split.detached.leading}</Slot>
        <Slot name="splitDetachedTrailing" register={register} style={box}>{split.detached.trailing}</Slot>
      </> : null}
    </>);
  }
  return root(
    <Slot name="expandedClip" register={register} style={{ position: "absolute", inset: 0 }}>
      <ExpandedGrid presentation={presentation} register={register} metrics={metrics} expandedWidth={expandedWidth} />
    </Slot>,
  );
};
const ExpandedGrid = ({ presentation, register, metrics, expandedWidth }: { presentation: Extract<IslandPresentation, { kind: "expanded" }>; register: RegisterSlot; metrics: IslandMetrics; expandedWidth: number }) => {
  const e = metrics.expanded, hasBottom = presentation.bottom !== undefined && presentation.bottom !== null;
  const centerTop = Math.max(0, metrics.top + metrics.idle.height - (e.top + e.padding.top)) + e.centerTop;
  const centerShift = ((e.padding.trailing ?? e.padding.side) - e.padding.side) / 2;
  const region: CSSProperties = { minWidth: 0, transformOrigin: "50% 50%" };
  const inner = useRef<HTMLDivElement | null>(null), leading = useRef<HTMLDivElement>(null), center = useRef<HTMLDivElement>(null), trailing = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState<string | null>(null);
  useLayoutEffect(() => {
    const natural = (el: HTMLElement | null) => {
      if (!el) return 0;
      const cap = el.style.maxWidth;
      el.style.maxWidth = "none";
      const w = Number.parseFloat(getComputedStyle(el).width) || 0;
      el.style.maxWidth = cap;
      return Math.ceil(w) + 1;
    };
    const measure = () => {
      const l = natural(leading.current), t = natural(trailing.current), c = natural(center.current), side = Math.max(l, t);
      const next = c + 2 * side <= (inner.current?.clientWidth ?? 0) - 20 ? `${side}px minmax(0, 1fr) ${side}px` : `${l}px minmax(0, 1fr) ${t}px`;
      setColumns((p) => (p === next ? p : next));
    };
    measure();
    let live = true;
    void document.fonts?.ready.then(() => { if (live) measure(); });
    if (typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(measure);
    for (const el of [inner.current, leading.current, center.current, trailing.current]) if (el) obs.observe(el);
    return () => { live = false; obs.disconnect(); };
  }, []);
  return (
    <Slot name="expanded" register={register} style={{ ...slotBase, display: "block", width: expandedWidth, boxSizing: "border-box", padding: `${e.padding.top}px ${e.padding.trailing ?? e.padding.side}px ${e.padding.bottom}px ${e.padding.side}px`, transformOrigin: "50% 0" }}>
      <div ref={(el) => { inner.current = el; register("expandedInner", el); }} style={{ display: "grid", gridTemplateColumns: columns ?? "max-content minmax(0, 1fr) max-content", gridTemplateAreas: hasBottom ? '"leading center trailing" "bottom bottom bottom"' : '"leading center trailing"', columnGap: 10, rowGap: hasBottom ? e.rowGap : 0, alignItems: "start" }}>
        <div ref={(el) => register("expandedLeading", el)} style={{ ...region, gridArea: "leading" }}><div ref={leading} style={intrinsic}>{presentation.leading}</div></div>
        <div ref={(el) => register("expandedCenter", el)} style={{ ...region, gridArea: "center", alignSelf: "start", position: "relative", left: centerShift, paddingTop: centerTop, display: "flex", justifyContent: "center", textAlign: "center" }}><div ref={center} style={intrinsic}>{presentation.center}</div></div>
        <div ref={(el) => register("expandedTrailing", el)} style={{ ...region, gridArea: "trailing", justifySelf: "end" }}><div ref={trailing} style={intrinsic}>{presentation.trailing}</div></div>
        {hasBottom ? <div ref={(el) => register("expandedBottom", el)} style={{ ...region, gridArea: "bottom", paddingInline: e.bottomInset, contain: "inline-size" }}>{presentation.bottom}</div> : null}
      </div>
    </Slot>
  );
};
