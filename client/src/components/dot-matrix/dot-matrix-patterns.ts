import type { SceneField, SceneForm, ScenePattern, SceneRef, SceneValue } from "./dot-matrix-scene";


const TAU = Math.PI * 2;

function ref(name: SceneRef): SceneValue {
  return { fn: "ref", name };
}

const T = ref("t");
const UNIT = ref("unit");
const WIDTH = ref("width");
const HEIGHT = ref("height");

function add(...of: SceneValue[]): SceneValue {
  return { fn: "add", of };
}
function mul(...of: SceneValue[]): SceneValue {
  return { fn: "mul", of };
}
function sub(a: SceneValue, b: SceneValue): SceneValue {
  return { fn: "sub", a, b };
}
function div(a: SceneValue, b: SceneValue): SceneValue {
  return { fn: "div", a, b };
}
function sin(of: SceneValue): SceneValue {
  return { fn: "sin", of };
}
function cos(of: SceneValue): SceneValue {
  return { fn: "cos", of };
}
function keys(
  stops: readonly (readonly [number, number])[],
  ease: "inOut" | "out" = "inOut",
): SceneValue {
  return { fn: "keys", stops, ease };
}

function disc(radius: SceneValue, x: SceneValue, y: SceneValue): SceneForm {
  return { form: "place", of: { form: "circle", radius }, x, y };
}

function orbiting(size: SceneValue, radius: SceneValue, angle: SceneValue): SceneForm {
  return disc(size, mul(sin(angle), radius), mul(-1, cos(angle), radius));
}

type PaintExtra = Omit<Extract<SceneField, { op: "paint" }>, "op" | "form">;

function fitted(form: SceneForm, extra: PaintExtra = {}): SceneField {
  return { op: "fit", of: { op: "paint", form, ...extra } };
}

function trail(of: SceneField, length: number, samples: number): SceneField {
  return { op: "trail", of, length, samples };
}

function coverage(d: SceneValue): SceneValue {
  return { fn: "clamp", of: sub(0.75, div(d, UNIT)) };
}


const orbit: ScenePattern = {
  duration: 1400,
  light: {
    op: "fit",
    of: trail(
      {
        op: "paint",
        form: {
          form: "repeat",
          count: 2,
          of: orbiting(0.17, 0.62, add({ fn: "spin", turns: 1 }, mul(ref("i"), Math.PI))),
        },
      },
      0.3,
      8,
    ),
  },
};

const GROWTH = 3.9;
const SWEEP = keys([
  [0, 0.5],
  [0.5, 0.5 + GROWTH],
  [1, 0.5],
]);
const TAIL = add(
  mul(T, TAU * 2 - GROWTH),
  keys([
    [0, 0],
    [0.5, 0],
    [1, GROWTH],
  ]),
);
const spinner: ScenePattern = {
  duration: 1600,
  light: fitted({
    form: "arc",
    radius: 0.62,
    start: add(TAIL, mul(SWEEP, 0.5)),
    sweep: SWEEP,
    width: 0.26,
  }),
};

function ringAt(offset: number): SceneField {
  const k: SceneValue = { fn: "mod", a: add(T, offset), b: 1 };
  return {
    op: "paint",
    form: { form: "arc", radius: add(0.08, mul(k, 0.92)), start: 0, sweep: TAU, width: 0.3 },
    light: { fn: "pow", a: sub(1, k), b: 0.8 },
  };
}

const pulse: ScenePattern = {
  duration: 1800,
  light: { op: "fit", of: { op: "brightest", of: [ringAt(0), ringAt(0.5)] } },
};

const breathe: ScenePattern = {
  duration: 2400,
  light: fitted(
    { form: "circle", radius: { fn: "pulse", low: 0.22, high: 0.62 } },
    { light: { fn: "pulse", low: 0.45, high: 1 }, glow: 1.2 },
  ),
};

const scan: ScenePattern = {
  duration: 1800,
  light: trail(
    {
      op: "paint",
      form: {
        form: "place",
        of: { form: "box", w: mul(UNIT, 0.45), h: add(HEIGHT, UNIT) },
        x: mul(
          keys([
            [0, -1],
            [0.5, 1],
            [1, -1],
          ]),
          add(WIDTH, UNIT),
        ),
      },
    },
    0.14,
    6,
  ),
};

const BEHIND: SceneValue = { fn: "mod", a: sub(mul(T, TAU), ref("angle")), b: TAU };

const radar: ScenePattern = {
  duration: 2000,
  light: {
    op: "fit",
    of: {
      op: "light",
      value: mul(
        { fn: "clamp", of: add(0.5, div(sub(0.95, ref("r")), UNIT)) },
        {
          fn: "max",
          of: [
            coverage(mul({ fn: "min", of: [BEHIND, sub(TAU, BEHIND)] }, ref("r"))),
            mul(0.7, {
              fn: "pow",
              a: { fn: "clamp", of: sub(1, div(BEHIND, Math.PI * 0.9)) },
              b: 3,
            }),
          ],
        },
      ),
    },
  },
};

const WIND: SceneValue = {
  fn: "ease",
  name: "inOut",
  of: sub(1, { fn: "abs", of: sub(mul(T, 2), 1) }),
};

const spiral: ScenePattern = {
  duration: 2200,
  light: {
    op: "fit",
    of: trail(
      { op: "paint", form: orbiting(0.15, add(0.15, mul(WIND, 0.62)), mul(WIND, TAU * 1.75)) },
      0.16,
      8,
    ),
  },
};

const SQUASH: SceneValue = add(
  1,
  mul(0.35, { fn: "smooth", from: 0.12, to: 0, of: { fn: "min", of: [T, sub(1, T)] } }),
);

const bounce: ScenePattern = {
  duration: 1100,
  light: fitted({
    form: "place",
    of: { form: "box", w: mul(0.24, SQUASH), h: div(0.24, SQUASH), r: div(0.24, SQUASH) },
    y: add(
      sub(HEIGHT, 0.24),
      mul(-1, { fn: "pow", a: sin(mul(T, Math.PI)), b: 0.8 }, add(sub(HEIGHT, 0.24), 0.6)),
      sub(0.24, div(0.24, SQUASH)),
    ),
  }),
};

const LEVEL: SceneValue = add(
  0.12,
  mul(0.78, {
    fn: "pow",
    a: { fn: "noise", x: mul(ref("col"), 1.7), y: 0.3, z: mul(T, 5), period: 5 },
    b: 1.6,
  }),
);

const equalizer: ScenePattern = {
  duration: 1600,
  light: {
    op: "light",
    value: add(
      0.5,
      div(sub(ref("v"), sub(HEIGHT, mul(LEVEL, 2, add(HEIGHT, mul(UNIT, 0.5))))), UNIT),
    ),
  },
};

const HOP: SceneValue = {
  fn: "pow",
  a: sin(
    mul(Math.PI, {
      fn: "min",
      of: [1, div({ fn: "mod", a: sub(T, mul(ref("i"), 0.14)), b: 1 }, 0.45)],
    }),
  ),
  b: 2,
};

const typing: ScenePattern = {
  duration: 1400,
  light: {
    op: "paint",
    form: {
      form: "repeat",
      count: 3,
      of: disc(
        0.2,
        mul(sub(ref("i"), 1), { fn: "min", of: [0.55, mul(WIDTH, 0.55)] }),
        mul(-1, HOP, { fn: "min", of: [0.42, mul(HEIGHT, 0.9)] }),
      ),
    },
  },
};

const wave: ScenePattern = {
  duration: 1800,
  light: {
    op: "light",
    value: coverage(
      sub(
        {
          fn: "abs",
          of: sub(
            ref("v"),
            mul({ fn: "max", of: [HEIGHT, UNIT] }, 0.7, sin(sub(mul(ref("u"), 2.6), mul(T, TAU)))),
          ),
        },
        mul(UNIT, 0.45),
      ),
    ),
  },
};

const DROP: SceneValue = {
  fn: "mod",
  a: add(mul(T, add(1, { fn: "floor", of: mul(ref("seed"), 2) })), ref("seed")),
  b: 1,
};

const rain: ScenePattern = {
  duration: 1600,
  light: trail(
    {
      op: "particles",
      count: 7,
      x: sub(
        mul({ fn: "floor", of: add(0.5, mul(div(ref("i"), 6), 2, div(WIDTH, UNIT))) }, UNIT),
        WIDTH,
      ),
      y: add(sub(-0.5, HEIGHT), mul(DROP, add(mul(HEIGHT, 2), 1))),
      size: mul(UNIT, 0.4),
    },
    0.08,
    5,
  ),
};

const sparkle: ScenePattern = {
  duration: 2400,
  light: { op: "sparkle", density: 0.2, speed: 2 },
};

const plasma: ScenePattern = {
  duration: 4000,
  most: 13,
  light: {
    op: "light",
    value: {
      fn: "smooth",
      from: 0.38,
      to: 0.82,
      of: {
        fn: "noise",
        x: add(mul(ref("u"), 2.2), 4),
        y: add(mul(ref("v"), 2.2), 4),
        z: mul(T, 3),
        period: 3,
      },
    },
  },
};

const ANGLE: SceneValue = mul(T, TAU);

const metaballs: ScenePattern = {
  duration: 3200,
  light: fitted(
    {
      form: "smoothUnion",
      k: 0.42,
      of: [
        disc(0.26, mul(sin(ANGLE), 0.45), mul(cos(mul(ANGLE, 2)), 0.32)),
        disc(0.22, mul(cos(ANGLE), 0.5), mul(sin(ANGLE), 0.45)),
        disc(0.2, mul(sin(mul(ANGLE, -2)), 0.35), mul(cos(mul(ANGLE, -1)), 0.5)),
      ],
    },
    { glow: 0.6 },
  ),
};

const forms: ScenePattern = {
  duration: 4800,
  light: fitted({
    form: "place",
    angle: mul(T, Math.PI),
    of: {
      form: "cycle",
      of: [
        { form: "circle", radius: 0.6 },
        { form: "box", w: 0.5, h: 0.5, r: 0.08 },
        { form: "place", of: { form: "polygon", sides: 3, radius: 0.72 }, y: 0.12 },
        { form: "star", tips: 5, radius: 0.75, depth: 0.48 },
      ],
    },
  }),
};

const RINGS: SceneField = {
  op: "fit",
  of: {
    op: "light",
    value: mul(
      { fn: "pow", a: { fn: "clamp", of: sin(sub(mul(ref("r"), 9), mul(T, TAU * 2))) }, b: 2 },
      { fn: "exp", of: mul(ref("r"), -1.4) },
    ),
  },
};

const ripple: ScenePattern = { duration: 2000, most: 13, light: RINGS };

const snake: ScenePattern = {
  duration: 2400,
  light: trail(
    {
      op: "paint",
      form: {
        form: "dot",
        radius: mul(UNIT, 0.45),
        along: [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ],
        at: T,
        closed: true,
        stretch: true,
      },
    },
    0.22,
    10,
  ),
};

const PHASE: SceneValue = add(mul(T, TAU), mul(ref("v"), 2.6));
const STRAND: SceneValue = mul(sin(PHASE), { fn: "min", of: [0.7, mul(WIDTH, 0.8)] });

function strandAt(x: SceneValue, depth: SceneValue): SceneValue {
  return mul(coverage(sub({ fn: "abs", of: sub(ref("u"), x) }, mul(UNIT, 0.3))), depth);
}

const helix: ScenePattern = {
  duration: 2000,
  light: {
    op: "light",
    value: {
      fn: "max",
      of: [
        strandAt(STRAND, add(0.55, mul(0.45, cos(PHASE)))),
        strandAt(mul(STRAND, -1), sub(0.55, mul(0.45, cos(PHASE)))),
      ],
    },
  },
};

const heartbeat: ScenePattern = {
  duration: 1800,
  light: trail(
    {
      op: "paint",
      form: {
        form: "dot",
        radius: mul(UNIT, 0.45),
        along: [
          [-1, 0],
          [-0.35, 0],
          [-0.2, -0.25],
          [-0.08, 0.75],
          [0.06, -0.95],
          [0.2, 0.3],
          [0.32, 0],
          [1, 0],
        ],
        at: T,
        stretch: true,
      },
    },
    0.3,
    12,
  ),
};

const SURFACE: SceneValue = add(
  mul(
    -1,
    keys([
      [0, -1.15],
      [0.45, 0.45],
      [0.6, 0.45],
      [1, -1.15],
    ]),
    add(HEIGHT, UNIT),
  ),
  mul(0.12, sin(add(mul(ref("u"), 3.5), mul(T, TAU * 2)))),
);

const fill: ScenePattern = {
  duration: 2800,
  light: { op: "light", value: coverage(sub(SURFACE, ref("v"))) },
};


const FILLED: SceneValue = sub(
  mul(ref("input"), add(mul(WIDTH, 2), UNIT)),
  add(WIDTH, mul(UNIT, 0.5)),
);

const progress: ScenePattern = {
  duration: 1600,
  input: 33,
  light: {
    op: "brightest",
    of: [
      { op: "light", value: coverage(sub(ref("u"), FILLED)) },
      { op: "gain", of: { op: "sparkle", density: 0.12, speed: 2 }, by: 0.35 },
    ],
  },
};

const progressRing: ScenePattern = {
  duration: 1600,
  input: 33,
  light: fitted(
    {
      form: "arc",
      radius: 0.66,
      start: mul(ref("input"), Math.PI),
      sweep: mul(ref("input"), TAU),
      width: 0.24,
    },
    { light: add(0.75, mul(0.25, { fn: "pulse", low: 0, high: 1, beats: 2 })) },
  ),
};

const LOUD: SceneValue = mul(
  add(HEIGHT, UNIT),
  add(
    0.08,
    mul(
      ref("input"),
      add(0.35, mul(0.65, { fn: "noise", x: mul(ref("col"), 1.3), y: 0, z: mul(T, 4), period: 4 })),
    ),
  ),
);

const voice: ScenePattern = {
  duration: 1200,
  input: 9,
  light: { op: "light", value: coverage(sub({ fn: "abs", of: ref("v") }, LOUD)) },
};


const marquee: ScenePattern = {
  duration: 4000,
  light: { op: "text", text: "LOADING", font: "5x7", scroll: 1 },
};

const life: ScenePattern = {
  duration: 4000,
  most: 13,
  light: { op: "life", density: 0.35, steps: 12 },
};
const sand: ScenePattern = { duration: 4000, most: 13, light: { op: "sand", rate: 0.5 } };
const flock: ScenePattern = { duration: 4000, most: 13, light: { op: "flock", count: 6 } };
const reaction: ScenePattern = { duration: 5000, most: 13, light: { op: "reaction" } };

const swell: ScenePattern = { duration: 2000, light: RINGS, scale: RINGS };

const FLIGHT: SceneValue = { fn: "mod", a: add(T, ref("seed")), b: 1 };

const confetti: ScenePattern = {
  duration: 2400,
  light: trail(
    {
      op: "particles",
      count: 8,
      x: mul(sin(mul(ref("seed"), TAU)), FLIGHT, 1.1),
      y: mul(-1, cos(mul(ref("seed"), TAU)), FLIGHT, 1.1),
      size: mul(UNIT, 0.45),
      light: sub(1, FLIGHT),
    },
    0.06,
    4,
  ),
  angle: {
    op: "light",
    value: { fn: "mod", a: add(mul(T, 2), mul(ref("index"), 0.13)), b: 1 },
  },
};

const spectrum: ScenePattern = {
  duration: 3000,
  light: {
    op: "light",
    value: add(
      0.35,
      mul(0.65, {
        fn: "pow",
        a: { fn: "clamp", of: sin(add(mul(ref("u"), 3), mul(T, TAU))) },
        b: 1.5,
      }),
    ),
  },
  tint: {
    op: "light",
    value: { fn: "mod", a: add(mul(ref("u"), 0.25), mul(ref("v"), 0.15), T), b: 1 },
  },
};


const check: ScenePattern = {
  duration: 900,
  once: true,
  outcome: "success",
  light: fitted(
    {
      form: "polyline",
      points: [
        [-0.58, 0.02],
        [-0.16, 0.44],
        [0.6, -0.42],
      ],
      width: 0.27,
      upTo: keys(
        [
          [0.05, 0],
          [0.55, 1],
        ],
        "out",
      ),
    },
    {
      light: keys([
        [0, 0.75],
        [0.55, 1],
        [1, 0.92],
      ]),
      glow: 0.5,
    },
  ),
};

const LATE: SceneValue = { fn: "max", of: [0, sub(T, 0.6)] };

function stroke(
  a: readonly [number, number],
  b: readonly [number, number],
  from: number,
  to: number,
): SceneForm {
  return {
    form: "polyline",
    points: [a, b],
    width: 0.27,
    upTo: keys(
      [
        [from, 0],
        [to, 1],
      ],
      "out",
    ),
  };
}

const cross: ScenePattern = {
  duration: 900,
  once: true,
  outcome: "failure",
  light: fitted(
    {
      form: "place",
      x: mul(sin(mul(LATE, 40)), 0.12, sub(1, { fn: "ease", name: "out", of: div(LATE, 0.4) })),
      of: {
        form: "union",
        of: [
          stroke([-0.5, -0.5], [0.5, 0.5], 0.05, 0.35),
          stroke([0.5, -0.5], [-0.5, 0.5], 0.3, 0.6),
        ],
      },
    },
    { glow: 0.5 },
  ),
};

export const DOT_MATRIX_PATTERNS = {
  orbit,
  spinner,
  pulse,
  breathe,
  scan,
  radar,
  spiral,
  bounce,
  equalizer,
  typing,
  wave,
  rain,
  sparkle,
  plasma,
  metaballs,
  forms,
  ripple,
  snake,
  helix,
  heartbeat,
  fill,
  progress,
  progressRing,
  voice,
  marquee,
  life,
  sand,
  flock,
  reaction,
  swell,
  confetti,
  spectrum,
  check,
  cross,
} as const satisfies Readonly<Record<string, ScenePattern>>;

export type DotMatrixPatternName = keyof typeof DOT_MATRIX_PATTERNS;

export const DOT_MATRIX_PATTERN_NAMES = Object.keys(DOT_MATRIX_PATTERNS).filter(
  (name): name is DotMatrixPatternName => {
    return name in DOT_MATRIX_PATTERNS;
  },
);

export function patternOf(pattern: DotMatrixPatternName | ScenePattern): ScenePattern {
  return typeof pattern === "string" ? DOT_MATRIX_PATTERNS[pattern] : pattern;
}
