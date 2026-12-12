"use client";

import { createParts, usePart, usePrimitive, type PartProps } from "@ui-sdk/react/primitive";
import { useSyncExternalStore, type CSSProperties } from "react";

import type { DotMatrixLatticeName, DotMatrixLatticeSpec } from "./dot-matrix-lattice";
import { coreOf, type Declarations } from "./dot-matrix-look";
import { dotMatrixMessages, type DotMatrixMessages } from "./dot-matrix-messages";
import type { DotMatrixPatternName } from "./dot-matrix-patterns";
import type { DotMatrixLook } from "./dot-matrix-preset";
import { dotMatrixPrimitive, type DotMatrixStatus } from "./dot-matrix-primitive";
import type { DotMatrixRenderer } from "./dot-matrix-renderer";
import type { ScenePattern } from "./dot-matrix-scene";

const { Stage } = createParts(dotMatrixPrimitive, { stage: "span" });

const DOT_KEYS: string[] = [];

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

type DotMatrixProps = Omit<PartProps<"output">, "children" | "color"> & {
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
  ...props
}: DotMatrixProps) {
  const serverFrame = useServerFrame();
  const handle = usePrimitive(dotMatrixPrimitive, {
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
  return usePart(
    handle,
    "root",
    {},
    {
      ...props,
      children: (
        <Stage>
          {({ lights, places, look: dots }) => {
            if (!serverFrame) {
              return undefined;
            }
            const cell = reactStyle(dots.cell);
            const floor = dots.floor === undefined ? undefined : reactStyle(dots.floor);
            const glow = reactStyle(dots.light);
            const mark = dots.mark === undefined ? undefined : reactStyle(dots.mark);
            const core = reactStyle(dots.core);
            return lights.map((light, place) => {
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
            });
          }}
        </Stage>
      ),
    },
    "output",
  );
}
