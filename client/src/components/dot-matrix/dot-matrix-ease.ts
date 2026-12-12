
export type Ease = (k: number) => number;

export const EASE = {
  linear: (k: number) => {
    return k;
  },
  in: (k: number) => {
    return k * k * k;
  },
  out: (k: number) => {
    return 1 - (1 - k) ** 3;
  },
  inOut: (k: number) => {
    return k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
  },
  sine: (k: number) => {
    return 0.5 - Math.cos(Math.PI * k) / 2;
  },
  outBack: (k: number) => {
    return 1 + 2.70158 * (k - 1) ** 3 + 1.70158 * (k - 1) ** 2;
  },
  spring: (k: number) => {
    return 1 - Math.cos(k * Math.PI * 4.5) * Math.exp(-k * 6);
  },
} as const satisfies Record<string, Ease>;

export type EaseName = keyof typeof EASE;

export const EASE_NAMES = Object.keys(EASE).filter((name): name is EaseName => {
  return name in EASE;
});

export function valueAtStops(
  stops: readonly (readonly [number, number])[],
  ease: Ease,
  t: number,
): number {
  const [first] = stops;
  if (first === undefined || t <= first[0]) {
    return first?.[1] ?? 0;
  }
  for (let index = 1; index < stops.length; index += 1) {
    const to = stops[index];
    const from = stops[index - 1];
    if (to !== undefined && from !== undefined && t <= to[0]) {
      return from[1] + (to[1] - from[1]) * ease((t - from[0]) / (to[0] - from[0] || 1));
    }
  }
  return stops.at(-1)?.[1] ?? first[1];
}
