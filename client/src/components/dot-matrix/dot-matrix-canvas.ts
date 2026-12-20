import type { DotForm } from "./dot-matrix-dots";
import { coreOf, paletteWeight } from "./dot-matrix-look";
import { cssOf, haloOf, type DotMatrixPaint, type Rgb } from "./dot-matrix-paint";
import type { DotMatrixRenderer } from "./dot-matrix-renderer";
import { SCALE_MAX, valueAt } from "./dot-matrix-track";
import { mountView, type DotMatrixView } from "./dot-matrix-view";

type SpritePart = "floor" | "light" | "core";

const SPRITES = new Map<string, HTMLCanvasElement>();
const SPRITE_LIMIT = 192;

function spriteCanvas(doc: Document, side: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = doc.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error(`Dot Matrix: no 2D canvas context for a ${side}px dot sprite.`);
  }
  return [canvas, context];
}

function spriteOf(
  doc: Document,
  side: number,
  soften: number,
  draw: (context: CanvasRenderingContext2D) => void,
): HTMLCanvasElement {
  const [sprite, context] = spriteCanvas(doc, side);
  if (soften <= 0) {
    draw(context);
    return sprite;
  }
  const [sharp, sharpContext] = spriteCanvas(doc, side);
  draw(sharpContext);
  context.filter = `blur(${soften}px)`;
  context.drawImage(sharp, 0, 0);
  return sprite;
}

function inkDot(
  context: CanvasRenderingContext2D,
  form: DotForm,
  side: number,
  size: number,
  color: string,
): void {
  const left = (side - size) / 2;
  context.beginPath();
  if (form.kind === "ring") {
    const stroke = size * form.width;
    context.arc(side / 2, side / 2, (size - stroke) / 2, 0, Math.PI * 2);
    context.lineWidth = stroke;
    context.strokeStyle = color;
    context.stroke();
    return;
  }
  if (form.kind === "polygon") {
    for (const [x, y] of form.points) {
      context.lineTo(left + x * size, left + y * size);
    }
    context.closePath();
  } else {
    context.roundRect(left, left, size, size, form.corner * size);
  }
  context.fillStyle = color;
  context.fill();
}

function spriteFor(
  view: DotMatrixView,
  paint: DotMatrixPaint,
  part: SpritePart,
  color: Rgb,
  side: number,
): HTMLCanvasElement {
  const { dpr } = view;
  const { dot, glow } = view.scene;
  const key = [part, ...color, paint.dark, dot, glow, paint.floor, view.pitch, dpr].join(":");
  const hit = SPRITES.get(key);
  if (hit !== undefined) {
    return hit;
  }
  const size = paint.size * dpr;
  const draw = (context: CanvasRenderingContext2D) => {
    if (part === "floor") {
      inkDot(context, paint.form, side, size, cssOf(color, paint.floor));
      return;
    }
    if (part === "core") {
      inkDot(context, paint.form, side, size, cssOf(color));
      return;
    }
    for (const halo of [paint.wide, paint.tight]) {
      if (halo.blur > 0 && halo.alpha > 0) {
        context.shadowColor = cssOf(color, halo.alpha);
        context.shadowBlur = halo.blur * dpr;
        inkDot(context, paint.form, side, size, cssOf(color));
      }
    }
    context.shadowColor = "transparent";
    inkDot(context, paint.form, side, size, cssOf(color));
  };
  const sprite = spriteOf(view.layer.ownerDocument, side, paint.soften * dpr, draw);
  if (SPRITES.size >= SPRITE_LIMIT) {
    SPRITES.delete(SPRITES.keys().next().value ?? "");
  }
  SPRITES.set(key, sprite);
  return sprite;
}

type Frame = {
  light: HTMLCanvasElement[];
  core: HTMLCanvasElement[];
  x: number;
  y: number;
  grow: number;
  turn: number;
  reach: number;
};

const FRAME: Frame = { light: [], core: [], x: 0, y: 0, grow: 1, turn: 0, reach: 0 };

function drawPlaced(view: DotMatrixView, sprite: HTMLCanvasElement): void {
  const { context, dpr } = view;
  const { x, y, grow, turn, reach } = FRAME;
  const cos = Math.cos(turn) * grow * dpr;
  const sin = Math.sin(turn) * grow * dpr;
  context.setTransform(cos, sin, -sin, cos, x * dpr, y * dpr);
  context.drawImage(sprite, -reach, -reach, reach * 2, reach * 2);
}

function drawPalette(
  view: DotMatrixView,
  sprites: readonly HTMLCanvasElement[],
  share: number,
  tint: number,
): void {
  for (let index = 0; index < sprites.length; index += 1) {
    const alpha = share * paletteWeight(sprites.length, index, tint);
    const sprite = sprites[index];
    if (alpha > 0 && sprite !== undefined) {
      view.context.globalAlpha = alpha;
      drawPlaced(view, sprite);
    }
  }
}

export function drawCanvas(view: DotMatrixView): void {
  const { context, canvas, scene, paint, centers, dpr, progress, input } = view;
  if (paint === undefined) {
    return;
  }
  const { track } = scene;
  const reach = paint.size / 2 + Math.ceil(haloOf(scene.dot, scene.glow, view.pitch)) + 1;
  const pixels = Math.ceil(reach * 2 * dpr);
  const floor = spriteFor(view, paint, "floor", paint.color, pixels);
  FRAME.light.length = 0;
  FRAME.core.length = 0;
  for (const [index, color] of paint.palette.entries()) {
    FRAME.light.push(spriteFor(view, paint, "light", color, pixels));
    FRAME.core.push(spriteFor(view, paint, "core", paint.cores[index] ?? color, pixels));
  }
  const before =
    paint.from === undefined || track.hue === undefined
      ? undefined
      : spriteFor(view, paint, "light", paint.from, pixels);
  FRAME.reach = reach;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.clearRect(0, 0, canvas.width, canvas.height);
  for (let dot = 0; dot < track.lattice.count; dot += 1) {
    FRAME.x = centers[dot * 2] ?? 0;
    FRAME.y = centers[dot * 2 + 1] ?? 0;
    FRAME.grow = 1;
    FRAME.turn = 0;
    context.globalAlpha = 1;
    drawPlaced(view, floor);
    const level = valueAt(track, "light", dot, progress, input);
    FRAME.grow = valueAt(track, "scale", dot, progress, input) * SCALE_MAX;
    if (level <= 0 || FRAME.grow <= 0) {
      continue;
    }
    FRAME.turn = valueAt(track, "angle", dot, progress, input) * Math.PI * 2;
    const tint = valueAt(track, "tint", dot, progress, input);
    const hue = before === undefined ? 1 : valueAt(track, "hue", dot, progress, input);
    drawPalette(view, FRAME.light, level * hue, tint);
    if (before !== undefined && hue < 1) {
      context.globalAlpha = level * (1 - hue);
      drawPlaced(view, before);
    }
    drawPalette(view, FRAME.core, coreOf(level), tint);
  }
}

export const canvasRenderer: DotMatrixRenderer = {
  name: "canvas",
  mount: (layer, scene) => {
    return mountView(layer, scene, { draw: drawCanvas });
  },
};
