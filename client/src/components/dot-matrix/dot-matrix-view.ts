import { joinClock, leaveClock, type ClockClient } from "./dot-matrix-clock";
import { clamp01 } from "./dot-matrix-field";
import {
  boxOf,
  pitchOf,
  placeOf,
  type DotMatrixBox,
  type DotMatrixLattice,
} from "./dot-matrix-lattice";
import { bleedOf, paintOf, type DotMatrixPaint } from "./dot-matrix-paint";
import type { DotMatrixPlayer, DotMatrixScene } from "./dot-matrix-renderer";
import { unwatchTheme, watchTheme } from "./dot-matrix-theme";

export type DotMatrixView = {
  readonly layer: HTMLElement;
  readonly scene: DotMatrixScene;
  readonly painter: DotMatrixPainter;
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly box: DotMatrixBox;
  readonly pitch: number;
  readonly bleed: number;
  readonly centers: Float32Array;
  readonly dpr: number;
  readonly client: ClockClient;
  readonly restyle: () => void;
  paint: DotMatrixPaint | undefined;
  stale: boolean;
  speed: number;
  input: number;
  playing: boolean;
  progress: number;
  last: number;
};

export type DotMatrixPainter = Readonly<{
  draw: (view: DotMatrixView) => void;
  release?: (view: DotMatrixView) => void;
}>;

function stepView(view: DotMatrixView, now: number): void {
  const { duration, once } = view.scene.track;
  if (once) {
    const elapsed = Math.max(0, now - view.last) * view.speed;
    view.progress = Math.min(1, view.progress + elapsed / duration);
  } else {
    view.progress = (now * view.speed) / duration;
  }
  view.last = now;
}

function canvasFor(
  layer: HTMLElement,
  box: DotMatrixBox,
  bleed: number,
  dpr: number,
): HTMLCanvasElement {
  const canvas = layer.ownerDocument.createElement("canvas");
  canvas.dataset.glassStatic = "true";
  const width = box.width + bleed * 2;
  const height = box.height + bleed * 2;
  canvas.width = Math.ceil(width * dpr);
  canvas.height = Math.ceil(height * dpr);
  Object.assign(canvas.style, {
    position: "absolute",
    left: `${-bleed}px`,
    top: `${-bleed}px`,
    width: `${width}px`,
    height: `${height}px`,
    pointerEvents: "none",
  });
  layer.append(canvas);
  return canvas;
}

function centersOf(lattice: DotMatrixLattice, box: DotMatrixBox, bleed: number): Float32Array {
  const centers = new Float32Array(lattice.count * 2);
  for (let dot = 0; dot < lattice.count; dot += 1) {
    const [x, y] = placeOf(lattice, dot);
    centers[dot * 2] = bleed + x * box.width;
    centers[dot * 2 + 1] = bleed + y * box.height;
  }
  return centers;
}

function ticking(view: DotMatrixView): boolean {
  return view.playing && !(view.scene.track.once && view.progress >= 1);
}

function frameView(view: DotMatrixView, now: number): void {
  stepView(view, now);
  if (
    view.paint !== undefined &&
    view.canvas.isConnected &&
    (view.scene.track.once || view.layer.offsetWidth > 0 || view.layer.offsetHeight > 0)
  ) {
    view.painter.draw(view);
  }
  if (!ticking(view)) {
    leaveClock(view.client);
  }
}

type Refresh = { views: Set<DotMatrixView>; queued: boolean };

const REFRESH: Refresh = { views: new Set(), queued: false };

function refresh(): void {
  REFRESH.queued = false;
  const views = [...REFRESH.views];
  REFRESH.views.clear();
  for (const view of views) {
    if (view.stale) {
      view.paint = paintOf(view.layer, view.scene, view.pitch);
      view.stale = false;
    }
  }
  for (const view of views) {
    view.painter.draw(view);
  }
}

function refreshSoon(view: DotMatrixView, restyle: boolean): void {
  view.stale ||= restyle;
  REFRESH.views.add(view);
  if (!REFRESH.queued) {
    REFRESH.queued = true;
    queueMicrotask(refresh);
  }
}

function playView(view: DotMatrixView): void {
  if (view.playing) {
    return;
  }
  view.playing = true;
  view.last = performance.now();
  joinClock(view.client);
}

function pauseView(view: DotMatrixView): void {
  view.playing = false;
  leaveClock(view.client);
}

function inputView(view: DotMatrixView, input: number): void {
  view.input = clamp01(input);
  if (!ticking(view)) {
    refreshSoon(view, false);
  }
}

function destroyView(view: DotMatrixView): void {
  pauseView(view);
  REFRESH.views.delete(view);
  unwatchTheme(view.restyle);
  view.painter.release?.(view);
  view.canvas.remove();
}

export function mountView(
  layer: HTMLElement,
  scene: DotMatrixScene,
  painter: DotMatrixPainter,
): DotMatrixPlayer {
  const { lattice } = scene.track;
  const doc = layer.ownerDocument;
  const { size } = scene;
  const box = boxOf(lattice, size);
  const pitch = pitchOf(lattice, size);
  const bleed = bleedOf(scene.dot, scene.glow, pitch, scene.track);
  const dpr = doc.defaultView?.devicePixelRatio ?? 1;
  const canvas = canvasFor(layer, box, bleed, dpr);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) {
    throw new Error(`Dot Matrix: no 2D canvas context for a ${lattice.key} loader.`);
  }
  const view: DotMatrixView = {
    layer,
    scene,
    painter,
    canvas,
    context,
    box,
    pitch,
    bleed,
    centers: centersOf(lattice, box, bleed),
    dpr,
    client: {
      once: scene.track.once,
      frame: (now) => {
        frameView(view, now);
      },
    },
    restyle: () => {
      refreshSoon(view, true);
    },
    paint: undefined,
    stale: true,
    speed: scene.speed,
    input: clamp01(scene.input),
    playing: false,
    progress: 0,
    last: 0,
  };
  watchTheme(doc, view.restyle);
  refreshSoon(view, true);
  return {
    play: () => {
      playView(view);
    },
    pause: () => {
      pauseView(view);
    },
    setSpeed: (speed) => {
      view.speed = speed;
    },
    setInput: (input) => {
      inputView(view, input);
    },
    destroy: () => {
      destroyView(view);
    },
  };
}
