import { DOTS, polygonOf, type DotMatrixDot } from "./dot-matrix-dots";
import { placeOf, type DotMatrixLattice } from "./dot-matrix-lattice";

export type Declarations = Readonly<Record<string, string>>;

export type CellLook = Readonly<{
  cell: Declarations;
  floor: Declarations | undefined;
  light: Declarations;
  mark: Declarations | undefined;
  core: Declarations;
}>;

export const LOOK = {
  floor: { light: 0.12, dark: 0.14, smallLight: 0.08, smallDark: 0.1, smallPitch: 5 },
  core: { light: 0.7, dark: 0.25 },
  halo: {
    tight: { reach: 0.35, light: 0.3, dark: 0.9 },
    wide: { reach: 1.1, light: 0.15, dark: 0.55 },
  },
  blur: { share: 0.08, max: 3 },
} as const;

export function floorOf(pitch: number, dark: boolean): number {
  const small = pitch < LOOK.floor.smallPitch;
  if (dark) {
    return small ? LOOK.floor.smallDark : LOOK.floor.dark;
  }
  return small ? LOOK.floor.smallLight : LOOK.floor.light;
}

export function softenOf(dot: DotMatrixDot, pitch: number): number {
  const { form } = DOTS[dot];
  return form.kind === "box" && form.soft === true
    ? Math.min(pitch * LOOK.blur.share, LOOK.blur.max)
    : 0;
}

export const CORE_FROM = 0.62;

export function coreOf(light: number): number {
  return light <= CORE_FROM ? 0 : (light - CORE_FROM) / (1 - CORE_FROM);
}

function mix(share: number, other = "transparent"): string {
  return `color-mix(in oklab, currentColor ${Math.round(share)}%, ${other})`;
}

export function glowTints(glow: number) {
  return {
    tight: `light-dark(${mix(100 * LOOK.halo.tight.light * glow)}, ${mix(100 * LOOK.halo.tight.dark * glow)})`,
    wide: `light-dark(${mix(100 * LOOK.halo.wide.light * glow)}, ${mix(100 * LOOK.halo.wide.dark * glow)})`,
  };
}

export function floorColor(pitch: number, floor = 1): string {
  return `light-dark(${mix(100 * floorOf(pitch, false) * floor)}, ${mix(100 * floorOf(pitch, true) * floor)})`;
}

export const CORE_COLOR = `light-dark(${mix(100 * LOOK.core.light, "black")}, ${mix(100 * LOOK.core.dark, "white")})`;

function paintOf(dot: DotMatrixDot, color: string, width: number) {
  const { form } = DOTS[dot];
  if (form.kind === "ring") {
    return {
      background: "transparent",
      border: `${(width * form.width).toFixed(2)}px solid ${color}`,
      "border-radius": "50%",
      "clip-path": "none",
    };
  }
  if (form.kind === "polygon") {
    return {
      background: color,
      border: "0",
      "border-radius": "0",
      "clip-path": `polygon(${polygonOf(form.points, "%")})`,
    };
  }
  return {
    background: color,
    border: "0",
    "border-radius": `${form.corner * 100}%`,
    "clip-path": "none",
  };
}

export function cellLook(dot: DotMatrixDot, glow: number, pitch: number, floor = 1): CellLook {
  const width = pitch * DOTS[dot].fill;
  const tight = (pitch * LOOK.halo.tight.reach * glow).toFixed(2);
  const wide = (pitch * LOOK.halo.wide.reach * glow).toFixed(2);
  const fill = { position: "absolute", inset: "0", "box-sizing": "border-box" };
  const tints = glowTints(glow);
  const soften = softenOf(dot, pitch);
  const polygon = DOTS[dot].form.kind === "polygon";
  const cell = {
    position: "absolute",
    width: `${width.toFixed(2)}px`,
    height: `${width.toFixed(2)}px`,
    translate: "-50% -50%",
    filter: soften > 0 ? `blur(${soften.toFixed(2)}px)` : "none",
  };
  if (polygon) {
    return {
      cell,
      floor: { ...fill, ...paintOf(dot, floorColor(pitch, floor), width) },
      light: {
        ...fill,
        filter:
          glow > 0
            ? `drop-shadow(0 0 ${tight}px ${tints.tight}) drop-shadow(0 0 ${wide}px ${tints.wide})`
            : "none",
      },
      mark: { ...fill, ...paintOf(dot, "currentColor", width) },
      core: { ...fill, ...paintOf(dot, CORE_COLOR, width) },
    };
  }
  const { form } = DOTS[dot];
  const over = form.kind === "ring" ? { inset: `-${(width * form.width).toFixed(2)}px` } : {};
  return {
    cell: { ...cell, ...paintOf(dot, floorColor(pitch, floor), width), "box-sizing": "border-box" },
    floor: undefined,
    light: {
      ...fill,
      ...over,
      ...paintOf(dot, "currentColor", width),
      "box-shadow":
        glow > 0 ? `0 0 ${tight}px ${tints.tight}, 0 0 ${wide}px ${tints.wide}` : "none",
    },
    mark: undefined,
    core: {
      ...fill,
      ...over,
      ...paintOf(dot, CORE_COLOR, width),
    },
  };
}

export function placeLook(lattice: DotMatrixLattice, index: number) {
  const [x, y] = placeOf(lattice, index);
  return { left: `${(x * 100).toFixed(3)}%`, top: `${(y * 100).toFixed(3)}%` };
}

export function applyLook(el: ElementCSSInlineStyle, look: Declarations): void {
  for (const [property, value] of Object.entries(look)) {
    el.style.setProperty(property, value);
  }
}

export function paletteWeight(count: number, index: number, tint: number): number {
  if (count <= 1) {
    return index === 0 ? 1 : 0;
  }
  return Math.max(0, 1 - Math.abs(tint * (count - 1) - index));
}
