import { announce, css, definePrimitive, prepareAnnouncements } from "@ui-sdk/core";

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

function settings(options: DotMatrixOptions) {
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

type Settings = ReturnType<typeof settings>;

function latticeOfSettings(state: Settings): DotMatrixLattice {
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

function drawnOf(state: Settings): Drawn {
  return {
    look: [state.size, state.dot, state.glow, state.floor, state.renderer.name].join(":"),
    content: [patternKey(state.pattern), latticeOfSettings(state).key, state.active].join(":"),
    color: [state.color ?? "current", ...(state.colors ?? [])].join("|"),
  };
}

type Layer = Readonly<{ el: HTMLElement; player: DotMatrixPlayer }>;

type MatrixState = Settings & {
  mounted: boolean;
  onScreen: boolean;
  visible: boolean;
  covered: boolean;
  drawn: Drawn | undefined;
  shown: Drawn | undefined;
  layer: Layer | undefined;
  showing: DotMatrixShowing | undefined;
  handoff: ReturnType<typeof setTimeout> | undefined;
  entering: boolean;
};

function mountLayer(
  root: HTMLElement,
  state: Settings,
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
  const time = doc.timeline.currentTime;
  return typeof time === "number" ? time : performance.now();
}

type StageFrame = Readonly<{
  lights: readonly number[];
  places: readonly Declarations[];
  look: CellLook;
}>;

export const dotMatrixPrimitive = definePrimitive({
  name: "dot-matrix",
  options: {
    pattern: (attribute: string | null) => attribute ?? undefined,
    lattice: (attribute: string | null) => attribute ?? undefined,
    size: "number",
    grid: "number",
    dot: "string",
    glow: "number",
    floor: "number",
    speed: "number",
    status: "string",
    color: "string",
    colors: "list",
    value: "number",
    active: "boolean",
    enter: "boolean",
    morph: "string",
    renderer: "value",
    messages: "value",
  },
  state: (options: DotMatrixOptions): MatrixState => {
    return {
      ...settings(options),
      mounted: false,
      onScreen: false,
      visible: true,
      covered: false,
      drawn: undefined,
      shown: undefined,
      layer: undefined,
      showing: undefined,
      handoff: undefined,
      entering: false,
    };
  },
  live: [
    "onScreen",
    "visible",
    "covered",
    "drawn",
    "shown",
    "layer",
    "showing",
    "handoff",
    "entering",
  ],
  sync: settings,
  controlled: [],
  api: () => {
    return {};
  },
  agent: { actions: [] },
  slots: (slot) => {
    return {
      root: slot({
        attrs: (state) => {
          const outcome = patternOf(state.pattern).outcome ?? "loading";
          const box = boxOf(latticeOfSettings(state), state.size);
          return {
            "aria-label": state.messages[outcome],
            "data-pattern": patternKey(state.pattern),
            "data-state": state.status,
            style: css({
              position: "relative",
              display: "inline-block",
              "flex-shrink": "0",
              "vertical-align": "middle",
              contain: "layout",
              width: `${box.width.toFixed(2)}px`,
              height: `${box.height}px`,
            }),
          };
        },
        bind: (el, part) => {
          const doc = el.ownerDocument;
          const life = { alive: true };
          const running = () => {
            const state = part.store.get();
            return state.onScreen && state.visible && !state.covered && state.status === "running";
          };
          const play = () => {
            const { layer, speed, input, entering } = part.store.get();
            layer?.player.setSpeed(speed);
            layer?.player.setInput(input);
            if (entering && running()) {
              part.store.set({ entering: false });
              swap();
              return;
            }
            if (running()) {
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
          ) => {
            const state = part.store.get();
            const previous = state.layer;
            const layer = mountLayer(el, state, track, from);
            removeLayer(previous);
            part.store.set({
              layer,
              showing: { track, start, input: state.input },
              shown,
              mounted: true,
            });
            play();
          };
          const arrive = (target: DotMatrixTrack, drawn: Drawn) => {
            const state = part.store.get();
            const { morph, showing, shown } = state;
            const now = pageTime(doc);
            if (
              morph === "none" ||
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
              part.store.set({
                handoff: setTimeout(() => {
                  part.store.set({ handoff: undefined });
                  show(target, undefined, drawn);
                }, MORPH_MS),
              });
            }
          };
          function swap(): void {
            const state = part.store.get();
            clearTimeout(state.handoff);
            const pattern = patternOf(state.pattern);
            const lattice = latticeOfSettings(state);
            const drawn = drawnOf(state);
            part.store.set({ drawn, handoff: undefined });
            if (state.enter && state.showing === undefined) {
              show(darkTrack(lattice, pattern.duration), pageTime(doc), {
                ...drawn,
                content: "dark",
              });
              part.store.set({ entering: true });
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
                const { drawn: wanted } = part.store.get();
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
          const observer = new IntersectionObserver((entries) => {
            part.store.set({ onScreen: entries.at(-1)?.isIntersecting ?? false });
          });
          observer.observe(el);
          const onVisibility = () => {
            part.store.set({ visible: doc.visibilityState === "visible" });
          };
          doc.addEventListener("visibilitychange", onVisibility);
          onVisibility();
          watchCover(el, (covered) => {
            part.store.set({ covered });
          });
          if (heard(el)) {
            prepareAnnouncements(doc);
          }
          const unsubscribe = part.store.subscribe((_liveOnly, _delivered, changed) => {
            const next = part.store.get();
            const { outcome } = patternOf(next.pattern);
            if (changed.includes("pattern") && outcome !== undefined && heard(el)) {
              announce(next.messages[outcome], { doc });
            }
            if (next.drawn !== undefined && sameDrawn(drawnOf(next), next.drawn)) {
              play();
            } else {
              swap();
            }
          });
          swap();
          return () => {
            life.alive = false;
            unsubscribe();
            observer.disconnect();
            doc.removeEventListener("visibilitychange", onVisibility);
            unwatchCover(el);
            const { layer, handoff } = part.store.get();
            clearTimeout(handoff);
            removeLayer(layer);
          };
        },
      }),
      stage: slot<object, StageFrame>({
        present: (state) => {
          return !state.mounted;
        },
        state: (state) => {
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
        },
        attrs: (state) => {
          return {
            "aria-hidden": "true",
            style: css({ position: "absolute", inset: "0", color: state.color }),
          };
        },
      }),
    };
  },
});
