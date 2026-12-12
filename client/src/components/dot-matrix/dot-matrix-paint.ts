import { DOTS, type DotForm, type DotMatrixDot } from "./dot-matrix-dots";
import { floorOf, LOOK, softenOf } from "./dot-matrix-look";
import type { DotMatrixScene } from "./dot-matrix-renderer";
import { darkAt } from "./dot-matrix-theme";
import { SCALE_MAX, type DotMatrixTrack } from "./dot-matrix-track";

export type Rgb = readonly [number, number, number];

type DotMatrixHalo = Readonly<{ blur: number; alpha: number }>;

export type DotMatrixPaint = Readonly<{
  color: Rgb;
  palette: readonly Rgb[];
  cores: readonly Rgb[];
  from: Rgb | undefined;
  dark: boolean;
  floor: number;
  tight: DotMatrixHalo;
  wide: DotMatrixHalo;
  size: number;
  form: DotForm;
  corner: number;
  soften: number;
}>;

export function haloOf(dot: DotMatrixDot, glow: number, pitch: number): number {
  return pitch * LOOK.halo.wide.reach * glow * 1.5 + softenOf(dot, pitch) * 3;
}

export function bleedOf(dot: DotMatrixDot, glow: number, pitch: number, track: DotMatrixTrack) {
  const half = (pitch * DOTS[dot].fill) / 2;
  const corner = track.angle === undefined ? half : half * Math.SQRT2;
  const grow = track.scale === undefined ? 1 : SCALE_MAX;
  return Math.ceil((corner + haloOf(dot, glow, pitch)) * grow - half);
}

type Probe = { context: CanvasRenderingContext2D | undefined; colors: Map<string, Rgb> };

const PROBE: Probe = { context: undefined, colors: new Map() };

function probeContext(doc: Document): CanvasRenderingContext2D {
  PROBE.context ??=
    doc.createElement("canvas").getContext("2d", { willReadFrequently: true }) ?? undefined;
  if (PROBE.context === undefined) {
    throw new Error("Dot Matrix: no 2D canvas context to read colors.");
  }
  return PROBE.context;
}

function rgbOf(doc: Document, color: string): Rgb | undefined {
  const hit = PROBE.colors.get(color);
  if (hit !== undefined) {
    return hit;
  }
  const context = probeContext(doc);
  context.fillStyle = "#000";
  context.fillStyle = color;
  const first = context.fillStyle;
  context.fillStyle = "#fff";
  context.fillStyle = color;
  if (context.fillStyle !== first) {
    return undefined;
  }
  context.clearRect(0, 0, 1, 1);
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
  const rgb: Rgb = [red, green, blue];
  PROBE.colors.set(color, rgb);
  return rgb;
}

const VAR_PATTERN = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/u;

type ColorContext = Readonly<{
  layer: HTMLElement;
  style: CSSStyleDeclaration | undefined;
  current: Rgb;
}>;

function sceneColor(context: ColorContext, color: string, depth = 0): Rgb {
  const { layer, style, current } = context;
  const value = color.trim();
  if (value.toLowerCase() === "currentcolor") {
    return current;
  }
  const doc = layer.ownerDocument;
  const parsed = rgbOf(doc, value);
  if (parsed !== undefined) {
    return parsed;
  }
  const [, name, fallback] = VAR_PATTERN.exec(value) ?? [];
  if (name !== undefined && style !== undefined && depth < 4) {
    const own = style.getPropertyValue(name).trim();
    return sceneColor(context, own === "" ? (fallback ?? "currentColor") : own, depth + 1);
  }
  const probe = doc.createElement("span");
  probe.style.display = "none";
  probe.style.color = value;
  layer.append(probe);
  const computed = doc.defaultView?.getComputedStyle(probe).color ?? "";
  probe.remove();
  return rgbOf(doc, computed) ?? current;
}

const toLinear = (channel: number) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

const toChannel = (value: number) => {
  const srgb = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, srgb)) * 255);
};

function oklabOf(rgb: Rgb): Rgb {
  const [red, green, blue] = [toLinear(rgb[0]), toLinear(rgb[1]), toLinear(rgb[2])];
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const mid = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [
    0.2104542553 * long + 0.793617785 * mid - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * mid + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * mid - 0.808675766 * short,
  ];
}

function rgbOfOklab([lightness, a, b]: Rgb): Rgb {
  const long = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mid = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    toChannel(4.0767416621 * long - 3.3077115913 * mid + 0.2309699292 * short),
    toChannel(-1.2684380046 * long + 2.6097574011 * mid - 0.3413193965 * short),
    toChannel(-0.0041960863 * long - 0.7034186147 * mid + 1.707614701 * short),
  ];
}

export function mixOklab(color: Rgb, share: number, other: Rgb): Rgb {
  const [from, to] = [oklabOf(color), oklabOf(other)];
  return rgbOfOklab([
    from[0] * share + to[0] * (1 - share),
    from[1] * share + to[1] * (1 - share),
    from[2] * share + to[2] * (1 - share),
  ]);
}

function cornerOf(form: DotForm, size: number): number {
  if (form.kind === "box") {
    return size * form.corner;
  }
  return form.kind === "ring" ? size / 2 : 0;
}

function coreColor(color: Rgb, dark: boolean): Rgb {
  return dark
    ? mixOklab(color, LOOK.core.dark, [255, 255, 255])
    : mixOklab(color, LOOK.core.light, [0, 0, 0]);
}

export function paintOf(layer: HTMLElement, scene: DotMatrixScene, pitch: number): DotMatrixPaint {
  const { dot, glow, track } = scene;
  const doc = layer.ownerDocument;
  const style = doc.defaultView?.getComputedStyle(layer);
  const color = rgbOf(doc, style?.color ?? "#000") ?? [0, 0, 0];
  const dark = darkAt(layer, style?.getPropertyValue("color-scheme") ?? "normal");
  const context: ColorContext = { layer, style, current: color };
  const palette =
    track.tint === undefined || scene.colors === undefined || scene.colors.length === 0
      ? [color]
      : scene.colors.map((each) => {
          return sceneColor(context, each);
        });
  const { form, fill } = DOTS[dot];
  const size = pitch * fill;
  return {
    color,
    palette,
    cores: palette.map((each) => {
      return coreColor(each, dark);
    }),
    from: scene.from === undefined ? undefined : sceneColor(context, scene.from),
    dark,
    floor: floorOf(pitch, dark) * scene.floor,
    tight: {
      blur: pitch * LOOK.halo.tight.reach * glow,
      alpha: (dark ? LOOK.halo.tight.dark : LOOK.halo.tight.light) * glow,
    },
    wide: {
      blur: pitch * LOOK.halo.wide.reach * glow,
      alpha: (dark ? LOOK.halo.wide.dark : LOOK.halo.wide.light) * glow,
    },
    size,
    form,
    corner: cornerOf(form, size),
    soften: softenOf(dot, pitch),
  };
}

export function cssOf(color: Rgb, alpha = 1): string {
  return `rgb(${color[0]} ${color[1]} ${color[2]} / ${alpha})`;
}
