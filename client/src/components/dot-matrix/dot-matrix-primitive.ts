import { bakeSoon } from "./dot-matrix-bake-pool";
import { canvasRenderer } from "./dot-matrix-canvas";
import { unwatchCover, watchCover } from "./dot-matrix-cover";
import { DOT_MATRIX_DOTS, type DotMatrixDot } from "./dot-matrix-dots";
import {
  boxOf,
  densityFor,
  DOT_MATRIX_LATTICES,
  latticeFor,
  pitchOf,
  type DotMatrixLattice,
  type DotMatrixLatticeName,
  type DotMatrixLatticeSpec,
} from "./dot-matrix-lattice";
import { cellLook, placeLook, type CellLook, type Declarations } from "./dot-matrix-look";
import { dotMatrixMessages, type DotMatrixMessages } from "./dot-matrix-messages";
import {
  darkTrack,
  DOT_MATRIX_MORPHS,
  morphTrack,
  type DotMatrixMorph,
  type DotMatrixShowing,
} from "./dot-matrix-morph";
import {
  DOT_MATRIX_PATTERN_NAMES,
  patternOf,
  type DotMatrixPatternName,
} from "./dot-matrix-patterns";
import type { DotMatrixPlayer, DotMatrixRenderer } from "./dot-matrix-renderer";
import type { ScenePattern } from "./dot-matrix-scene";
import { bakedTrack, frameAt, stillTrack, type DotMatrixTrack } from "./dot-matrix-track";

export type DotMatrixStatus = "running" | "paused";

export type DotMatrixOptions = {
  pattern?: DotMatrixPatternName | ScenePattern;
  lattice?: DotMatrixLatticeName | DotMatrixLatticeSpec;
  size?: number;
  grid?: number;
  dot?: DotMatrixDot;
  glow?: number;
  floor?: number;
  speed?: number;
  status?: DotMatrixStatus;
  color?: string;
  colors?: readonly string[] | string;
  value?: number;
  active?: boolean;
  enter?: boolean;
  morph?: DotMatrixMorph | "none";
  renderer?: DotMatrixRenderer;
  messages?: DotMatrixMessages;
};

const STATUSES: readonly DotMatrixStatus[] = ["running", "paused"];
const MORPHS: readonly (DotMatrixMorph | "none")[] = [...DOT_MATRIX_MORPHS, "none"];

const MORPH_MS = 560;

const ANNOUNCER_REGIONS = new WeakMap<Document, HTMLDivElement>();
const ANNOUNCER_TIMERS = new WeakMap<Document, ReturnType<typeof setTimeout>>();

function announcerRegion(doc: Document): HTMLDivElement | undefined {
  if (!doc.body) {
    return undefined;
  }
  const existing = ANNOUNCER_REGIONS.get(doc);
  if (existing?.isConnected) {
    return existing;
  }
  const region = doc.createElement("div");
  region.setAttribute("role", "status");
  region.setAttribute("aria-live", "polite");
  region.setAttribute("aria-atomic", "true");
  region.setAttribute("data-dot-matrix-announcer", "");
  region.style.cssText =
    "position:fixed;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
  doc.body.append(region);
  ANNOUNCER_REGIONS.set(doc, region);
  return region;
}

function prepareAnnouncements(doc: Document): void {
  announcerRegion(doc);
}

function announce(text: string, doc: Document): void {
  if (!text) {
    return;
  }
  const region = announcerRegion(doc);
  if (region === undefined) {
    return;
  }
  region.textContent = "";
  const previous = ANNOUNCER_TIMERS.get(doc);
  if (previous !== undefined) {
    clearTimeout(previous);
  }
  ANNOUNCER_TIMERS.set(
    doc,
    setTimeout(() => {
      region.textContent = text;
    }, 100),
  );
}

function oneOf<Value>(list: readonly Value[], value: Value | undefined, fallback: Value): Value {
  return value !== undefined && list.includes(value) ? value : fallback;
}

function atLeast(value: number | undefined, min: number, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value >= min ? value : fallback;
}

function patternOption(pattern: DotMatrixOptions["pattern"]): DotMatrixPatternName | ScenePattern {
  if (typeof pattern === "object") {
    return pattern;
  }
  return oneOf(DOT_MATRIX_PATTERN_NAMES, pattern, "orbit");
}

function latticeOption(
  lattice: DotMatrixOptions["lattice"],
): DotMatrixLatticeName | DotMatrixLatticeSpec {
  if (typeof lattice === "object") {
    return lattice;
  }
  return oneOf(DOT_MATRIX_LATTICES, lattice, "square");
}

function colorsOf(colors: readonly string[] | string | undefined): readonly string[] {
  if (typeof colors === "string") {
    return colors.split(",").map((color) => {
      return color.trim();
    });
  }
  return colors ?? [];
}

function paletteOf(colors: readonly string[] | string | undefined): readonly string[] | undefined {
  const list = colorsOf(colors);
  return list.length > 1 ? list.slice(0, 8) : undefined;
}

export function resolveDotMatrixSettings(options: DotMatrixOptions) {
  return {
    pattern: patternOption(options.pattern),
    lattice: latticeOption(options.lattice),
    size: atLeast(options.size, 8, 20),
    grid: options.grid === undefined ? undefined : Math.round(atLeast(options.grid, 1, 9)),
    dot: oneOf(DOT_MATRIX_DOTS, options.dot, "round"),
    glow: Math.min(1, atLeast(options.glow, 0, 1)),
    floor: Math.min(1, atLeast(options.floor, 0, 1)),
    speed: atLeast(options.speed, 0.01, 1),
    status: oneOf(STATUSES, options.status, "running"),
    color: options.color ?? colorsOf(options.colors)[0],
    colors: paletteOf(options.colors),
    input: Math.min(1, atLeast(options.value, 0, 0)),
    active: options.active !== false,
    enter: options.enter === true,
    morph: oneOf(MORPHS, options.morph, "wave"),
    renderer: options.renderer ?? canvasRenderer,
    messages: options.messages ?? dotMatrixMessages,
  };
}

export type DotMatrixSettings = ReturnType<typeof resolveDotMatrixSettings>;

function latticeOfSettings(state: DotMatrixSettings): DotMatrixLattice {
  const pattern = patternOf(state.pattern);
  return latticeFor(state.lattice, state.grid ?? densityFor(state.size, pattern.most ?? 9));
}

const PATTERN_IDS = new WeakMap<ScenePattern, number>();
const PATTERN_COUNT = { seen: 0 };

function patternKey(pattern: DotMatrixPatternName | ScenePattern): string {
  if (typeof pattern === "string") {
    return pattern;
  }
  const known = PATTERN_IDS.get(pattern);
  if (known !== undefined) {
    return `custom-${known}`;
  }
  PATTERN_COUNT.seen += 1;
  const id = PATTERN_COUNT.seen;
  PATTERN_IDS.set(pattern, id);
  return `custom-${id}`;
}

type Drawn = Readonly<{ look: string; content: string; color: string }>;

function sameDrawn(a: Drawn, b: Drawn): boolean {
  return a.look === b.look && a.content === b.content && a.color === b.color;
}

function drawnOf(state: DotMatrixSettings): Drawn {
  return {
    look: [state.size, state.dot, state.glow, state.floor, state.renderer.name].join(":"),
    content: [patternKey(state.pattern), latticeOfSettings(state).key, state.active].join(":"),
    color: [state.color ?? "current", ...(state.colors ?? [])].join("|"),
  };
}

type Layer = Readonly<{ el: HTMLElement; player: DotMatrixPlayer }>;

type MatrixState = DotMatrixSettings & {
  onScreen: boolean;
  visible: boolean;
  covered: boolean;
  reducedMotion: boolean;
  drawn: Drawn | undefined;
  shown: Drawn | undefined;
  layer: Layer | undefined;
  showing: DotMatrixShowing | undefined;
  handoff: ReturnType<typeof setTimeout> | undefined;
  entering: boolean;
};

function mountLayer(
  root: HTMLElement,
  state: DotMatrixSettings,
  track: DotMatrixTrack,
  from?: string,
): Layer {
  const el = root.ownerDocument.createElement("span");
  el.dataset.slot = "dot-matrix-layer";
  el.setAttribute("aria-hidden", "true");
  Object.assign(el.style, { position: "absolute", inset: "0" });
  if (state.color !== undefined) {
    el.style.color = state.color;
  }
  root.append(el);
  const player = state.renderer.mount(el, {
    track,
    dot: state.dot,
    glow: state.glow,
    floor: state.floor,
    speed: state.speed,
    size: state.size,
    input: state.input,
    ...(state.colors === undefined ? {} : { colors: state.colors }),
    ...(from === undefined ? {} : { from }),
  });
  return { el, player };
}

function removeLayer(layer: Layer | undefined): void {
  layer?.player.destroy();
  layer?.el.remove();
}

function heard(el: Element): boolean {
  return el.closest('[aria-hidden="true"]') === null;
}

function pageTime(doc: Document): number {
  const time = doc.timeline?.currentTime;
  return typeof time === "number" ? time : performance.now();
}

export type DotMatrixRootMeta = Readonly<{
  ariaLabel: string;
  dataPattern: string;
  dataState: DotMatrixStatus;
  width: string;
  height: string;
}>;

export function dotMatrixRootMeta(state: DotMatrixSettings): DotMatrixRootMeta {
  const outcome = patternOf(state.pattern).outcome ?? "loading";
  const box = boxOf(latticeOfSettings(state), state.size);
  return {
    ariaLabel: state.messages[outcome],
    dataPattern: patternKey(state.pattern),
    dataState: state.status,
    width: `${box.width.toFixed(2)}px`,
    height: `${box.height}px`,
  };
}

export type DotMatrixStageFrame = Readonly<{
  lights: readonly number[];
  places: readonly Declarations[];
  look: CellLook;
}>;

export function dotMatrixStageFrame(state: DotMatrixSettings): DotMatrixStageFrame {
  const pattern = patternOf(state.pattern);
  const lattice = latticeOfSettings(state);
  const track = bakedTrack(pattern, lattice) ?? stillTrack(pattern, lattice, state.input);
  return {
    lights:
      state.enter || !state.active
        ? frameAt(darkTrack(lattice, 1000), 0)
        : frameAt(track, 0, state.input),
    places: Array.from({ length: lattice.count }, (_, dot) => {
      return placeLook(lattice, dot);
    }),
    look: cellLook(state.dot, state.glow, pitchOf(lattice, state.size), state.floor),
  };
}

export type DotMatrixController = Readonly<{
  el: HTMLElement;
  update: (next: DotMatrixSettings) => void;
  destroy: () => void;
}>;

export function mountDotMatrix(
  el: HTMLElement,
  initial: DotMatrixSettings,
): DotMatrixController {
  const doc = el.ownerDocument;
  const media = doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)");
  const life = { alive: true };
  const state: MatrixState = {
    ...initial,
    onScreen: typeof IntersectionObserver !== "function",
    visible: doc.visibilityState === "visible",
    covered: false,
    reducedMotion: media?.matches === true,
    drawn: undefined,
    shown: undefined,
    layer: undefined,
    showing: undefined,
    handoff: undefined,
    entering: false,
  };

  const running = (): boolean => {
    return state.onScreen && state.visible && !state.covered && state.status === "running";
  };

  const canPlay = (): boolean => {
    if (!running()) {
      return false;
    }
    if (!state.reducedMotion) {
      return true;
    }
    return state.showing?.track.once === true;
  };

  const play = (): void => {
    const { layer, speed, input, entering } = state;
    layer?.player.setSpeed(speed);
    layer?.player.setInput(input);
    if (entering && running()) {
      state.entering = false;
      swap();
      return;
    }
    if (canPlay()) {
      layer?.player.play();
    } else {
      layer?.player.pause();
    }
  };

  const show = (
    track: DotMatrixTrack,
    start: number | undefined,
    shown: Drawn,
    from?: string,
  ): void => {
    const previous = state.layer;
    const layer = mountLayer(el, state, track, from);
    removeLayer(previous);
    state.layer = layer;
    state.showing = { track, start, input: state.input };
    state.shown = shown;
    play();
  };

  const arrive = (target: DotMatrixTrack, drawn: Drawn): void => {
    const { morph, showing, shown } = state;
    const now = pageTime(doc);
    if (
      morph === "none" ||
      state.reducedMotion ||
      showing === undefined ||
      shown?.look !== drawn.look ||
      !running()
    ) {
      show(target, target.once ? now : undefined, drawn);
      return;
    }
    const from =
      shown.color === drawn.color || state.layer === undefined
        ? undefined
        : getComputedStyle(state.layer.el).color;
    const track = morphTrack(showing, target, {
      now,
      speed: state.speed,
      kind: morph,
      duration: MORPH_MS,
      input: state.input,
    });
    show(track, now, drawn, from);
    if (!target.once) {
      state.handoff = setTimeout(() => {
        state.handoff = undefined;
        if (life.alive) {
          show(target, undefined, drawn);
        }
      }, MORPH_MS);
    }
  };

  function swap(): void {
    clearTimeout(state.handoff);
    state.handoff = undefined;
    const pattern = patternOf(state.pattern);
    const lattice = latticeOfSettings(state);
    const drawn = drawnOf(state);
    state.drawn = drawn;
    if (state.enter && !state.reducedMotion && state.showing === undefined) {
      show(darkTrack(lattice, pattern.duration), pageTime(doc), {
        ...drawn,
        content: "dark",
      });
      state.entering = true;
      return;
    }
    const target = state.active
      ? bakedTrack(pattern, lattice)
      : darkTrack(lattice, pattern.duration);
    if (target !== undefined) {
      arrive(target, drawn);
      return;
    }
    if (state.showing === undefined || state.shown?.look !== drawn.look) {
      show(stillTrack(pattern, lattice, state.input), pageTime(doc), drawn);
    }
    bakeSoon(pattern, lattice)
      .then((track) => {
        const wanted = state.drawn;
        if (life.alive && wanted !== undefined && sameDrawn(wanted, drawn)) {
          arrive(track, drawn);
        }
        return track;
      })
      .catch((cause: unknown) => {
        reportError(
          new Error(`Dot Matrix: the pattern "${drawn.content}" failed to bake.`, {
            cause,
          }),
        );
      });
  }

  let observer: IntersectionObserver | undefined;
  if (typeof IntersectionObserver === "function") {
    observer = new IntersectionObserver((entries) => {
      const nextOnScreen = entries.at(-1)?.isIntersecting ?? false;
      if (nextOnScreen !== state.onScreen) {
        state.onScreen = nextOnScreen;
        play();
      }
    });
    observer.observe(el);
  }

  const onVisibility = () => {
    const nextVisible = doc.visibilityState === "visible";
    if (nextVisible !== state.visible) {
      state.visible = nextVisible;
      play();
    }
  };
  doc.addEventListener("visibilitychange", onVisibility);

  const onReducedMotion = (event: MediaQueryListEvent) => {
    if (event.matches !== state.reducedMotion) {
      state.reducedMotion = event.matches;
      play();
    }
  };
  media?.addEventListener("change", onReducedMotion);

  watchCover(el, (covered) => {
    if (covered !== state.covered) {
      state.covered = covered;
      play();
    }
  });

  if (heard(el)) {
    prepareAnnouncements(doc);
  }

  swap();

  return {
    el,
    update(next) {
      if (!life.alive) {
        return;
      }
      const patternChanged = !Object.is(state.pattern, next.pattern);
      Object.assign(state, next);
      const { outcome } = patternOf(state.pattern);
      if (patternChanged && outcome !== undefined && heard(el)) {
        announce(state.messages[outcome], doc);
      }
      if (state.drawn !== undefined && sameDrawn(drawnOf(state), state.drawn)) {
        play();
      } else {
        swap();
      }
    },
    destroy() {
      life.alive = false;
      observer?.disconnect();
      doc.removeEventListener("visibilitychange", onVisibility);
      media?.removeEventListener("change", onReducedMotion);
      unwatchCover(el);
      clearTimeout(state.handoff);
      state.handoff = undefined;
      removeLayer(state.layer);
      state.layer = undefined;
    },
  };
}
