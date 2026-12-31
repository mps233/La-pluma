"use client";

import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";

import type { DotMatrixDot } from "./dot-matrix-dots";
import type { DotMatrixLatticeName, DotMatrixLatticeSpec } from "./dot-matrix-lattice";
import { coreOf, type Declarations } from "./dot-matrix-look";
import { dotMatrixMessages, type DotMatrixMessages } from "./dot-matrix-messages";
import type { DotMatrixMorph } from "./dot-matrix-morph";
import type { DotMatrixPatternName } from "./dot-matrix-patterns";
import {
  dotMatrixRootMeta,
  dotMatrixStageFrame,
  mountDotMatrix,
  resolveDotMatrixSettings,
  type DotMatrixController,
  type DotMatrixStatus,
} from "./dot-matrix-primitive";
import type { DotMatrixRenderer } from "./dot-matrix-renderer";
import type { ScenePattern } from "./dot-matrix-scene";

export type DotMatrixLook = Partial<Readonly<{
  pattern: DotMatrixPatternName | ScenePattern;
  lattice: DotMatrixLatticeName | DotMatrixLatticeSpec;
  dot: DotMatrixDot;
  glow: number;
  floor: number;
  speed: number;
  colors: readonly string[];
  morph: DotMatrixMorph | "none";
  grid: number;
}>>;

const DOT_KEYS: string[] = [];

const STAGE_STYLE: CSSProperties = {
  position: "absolute",
  inset: 0,
};

function dotKey(place: number): string {
  for (let next = DOT_KEYS.length; next <= place; next += 1) {
    DOT_KEYS.push(`dot-${next}`);
  }
  return DOT_KEYS[place] ?? "";
}

function noSubscription(): () => void {
  return () => {};
}

function useServerFrame(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => {
      return false;
    },
    () => {
      return true;
    },
  );
}

function reactStyle(...looks: readonly (Declarations | undefined)[]): CSSProperties {
  const style: Record<string, string> = {};
  for (const look of looks) {
    for (const [property, value] of Object.entries(look ?? {})) {
      style[property.replaceAll(/-([a-z])/gu, (_, letter: string) => letter.toUpperCase())] = value;
    }
  }
  return style;
}

export type DotMatrixProps = Omit<ComponentProps<"output">, "children" | "color"> & {
  pattern?: DotMatrixPatternName | ScenePattern;
  lattice?: DotMatrixLatticeName | DotMatrixLatticeSpec;
  size?: number;
  color?: string;
  look?: DotMatrixLook;
  value?: number;
  state?: DotMatrixStatus;
  active?: boolean;
  enter?: boolean;
  renderer?: DotMatrixRenderer;
  messages?: DotMatrixMessages;
};

export function DotMatrix({
  pattern,
  lattice,
  size,
  color,
  look,
  value,
  state,
  active,
  enter,
  renderer,
  messages = dotMatrixMessages,
  ref,
  style,
  "aria-label": ariaLabel,
  ...props
}: DotMatrixProps) {
  const serverFrame = useServerFrame();
  const rootRef = useRef<HTMLOutputElement | null>(null);
  const controllerRef = useRef<DotMatrixController | null>(null);

  const resolved = resolveDotMatrixSettings({
    pattern: pattern ?? look?.pattern,
    lattice: lattice ?? look?.lattice,
    size,
    grid: look?.grid,
    dot: look?.dot,
    glow: look?.glow,
    floor: look?.floor,
    speed: look?.speed,
    status: state,
    color,
    colors: look?.colors,
    value,
    active,
    enter,
    morph: look?.morph,
    renderer,
    messages,
  });

  const rootMeta = dotMatrixRootMeta(resolved);

  const setRootRef = useCallback(
    (node: HTMLOutputElement | null) => {
      rootRef.current = node;
      if (typeof ref === "function") {
        const cleanup = ref(node);
        if (typeof cleanup === "function") {
          return () => {
            rootRef.current = null;
            cleanup();
          };
        }
        return;
      }
      if (ref != null) {
        ref.current = node;
      }
    },
    [ref],
  );

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (el === null) {
      return;
    }
    const controller = controllerRef.current;
    if (controller === null) {
      controllerRef.current = mountDotMatrix(el, resolved);
    } else if (controller.el !== el) {
      controller.destroy();
      controllerRef.current = mountDotMatrix(el, resolved);
    } else {
      controller.update(resolved);
    }
  });

  useLayoutEffect(() => {
    return () => {
      controllerRef.current?.destroy();
      controllerRef.current = null;
    };
  }, []);

  const rootStyle: CSSProperties = {
    ...style,
    position: "relative",
    display: "inline-block",
    flexShrink: 0,
    verticalAlign: "middle",
    contain: "layout",
    width: rootMeta.width,
    height: rootMeta.height,
  };

  let stageContent: ReactNode = null;
  if (serverFrame) {
    const { lights, places, look: dots } = dotMatrixStageFrame(resolved);
    const cell = reactStyle(dots.cell);
    const floor = dots.floor === undefined ? undefined : reactStyle(dots.floor);
    const glow = reactStyle(dots.light);
    const mark = dots.mark === undefined ? undefined : reactStyle(dots.mark);
    const core = reactStyle(dots.core);
    stageContent = (
      <span
        data-slot="dot-matrix-stage"
        aria-hidden="true"
        style={resolved.color === undefined ? STAGE_STYLE : { ...STAGE_STYLE, color: resolved.color }}
      >
        {lights.map((light, place) => {
          const hot = coreOf(light);
          return (
            <span key={dotKey(place)} style={{ ...cell, ...reactStyle(places[place]) }}>
              {floor === undefined ? undefined : <span style={floor} />}
              {light > 0 ? (
                <span style={{ ...glow, opacity: light }}>
                  {mark === undefined ? undefined : <span style={mark} />}
                </span>
              ) : undefined}
              {hot > 0 ? <span style={{ ...core, opacity: hot }} /> : undefined}
            </span>
          );
        })}
      </span>
    );
  }

  return (
    <output
      {...props}
      ref={setRootRef}
      data-slot="dot-matrix"
      data-pattern={rootMeta.dataPattern}
      data-state={rootMeta.dataState}
      aria-label={ariaLabel ?? rootMeta.ariaLabel}
      style={rootStyle}
    >
      {stageContent}
    </output>
  );
}
