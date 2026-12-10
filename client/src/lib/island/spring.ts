export interface SpringConfig { response: number; dampingFraction: number; blendDuration?: number; }
export const solveSpring = (config: SpringConfig, x0: number, v0: number, t: number): { x: number; v: number } => {
  const w0 = (2 * Math.PI) / Math.max(config.response, 1e-4);
  const zeta = Math.max(config.dampingFraction, 0);
  if (t <= 0) return { x: x0, v: v0 };
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta), decay = Math.exp(-zeta * w0 * t), b = (v0 + zeta * w0 * x0) / wd;
    const cos = Math.cos(wd * t), sin = Math.sin(wd * t), inner = x0 * cos + b * sin;
    return { x: decay * inner, v: decay * (-zeta * w0 * inner + (-x0 * wd * sin + b * wd * cos)) };
  }
  if (zeta === 1) {
    const decay = Math.exp(-w0 * t), b = v0 + w0 * x0, x = decay * (x0 + b * t);
    return { x, v: decay * (b - w0 * (x0 + b * t)) };
  }
  const root = Math.sqrt(zeta * zeta - 1), r1 = -w0 * (zeta - root), r2 = -w0 * (zeta + root);
  const c2 = (v0 - r1 * x0) / (r2 - r1), c1 = x0 - c2, e1 = Math.exp(r1 * t), e2 = Math.exp(r2 * t);
  return { x: c1 * e1 + c2 * e2, v: c1 * r1 * e1 + c2 * r2 * e2 };
};
export type Transition = { kind: "spring"; spring: SpringConfig; delay?: number } | { kind: "tween"; duration: number; delay?: number } | { kind: "instant" };
type Segment =
  | { kind: "static"; value: number }
  | { kind: "spring"; start: number; from: number; to: number; v0: number; spring: SpringConfig; previous: Segment | null; issued: number }
  | { kind: "tween"; start: number; from: number; to: number; duration: number; previous: Segment | null; issued: number };
const sample = (seg: Segment, t: number): { value: number; velocity: number } => {
  if (seg.kind === "static") return { value: seg.value, velocity: 0 };
  if (t < seg.start) return seg.previous ? sample(seg.previous, t) : { value: seg.from, velocity: 0 };
  if (seg.kind === "tween") {
    if (seg.duration <= 0) return { value: seg.to, velocity: 0 };
    const u = Math.min(1, (t - seg.start) / Math.max(seg.duration, 1e-4));
    return { value: seg.from + (seg.to - seg.from) * (1 - (1 - u) ** 3), velocity: u >= 1 ? 0 : ((seg.to - seg.from) * 3 * (1 - u) ** 2) / seg.duration };
  }
  const elapsed = t - seg.start, { x, v } = solveSpring(seg.spring, seg.from - seg.to, seg.v0, elapsed);
  const next = { value: seg.to + x, velocity: v }, blend = seg.spring.blendDuration ?? 0;
  if (blend <= 0 || !seg.previous || elapsed >= blend) return next;
  const old = sample(seg.previous, t), u = elapsed / blend, w = u * u * (3 - 2 * u), dw = (6 * u * (1 - u)) / blend;
  return { value: old.value + (next.value - old.value) * w, velocity: old.velocity + (next.velocity - old.velocity) * w + (next.value - old.value) * dw };
};
export class AnimatedValue {
  private segment: Segment;
  private readonly precision: number;
  constructor(value: number, precision = 0.01) { this.segment = { kind: "static", value }; this.precision = precision; }
  get target(): number { return this.segment.kind === "static" ? this.segment.value : this.segment.to; }
  valueAt(t: number): number { return sample(this.segment, t).value; }
  velocityAt(t: number): number { return sample(this.segment, t).velocity; }
  set(to: number, t: number, transition: Transition, from?: { value: number; velocity: number }): void {
    if (transition.kind === "instant") { this.segment = { kind: "static", value: to }; return; }
    const start = t + (transition.delay ?? 0);
    const pending = this.segment.kind !== "static" && this.segment.start > t;
    const queued = pending && this.segment.kind !== "static" && this.segment.issued === t && start >= this.segment.start;
    const prev: Segment = !queued && this.segment.kind !== "static" && this.segment.start > t
      ? (this.segment.previous ?? (this.segment.issued !== t ? { kind: "static", value: this.segment.from } : this.segment))
      : this.segment;
    const flying = sample(prev, t), restAt = prev.kind === "static" ? prev.value : prev.to;
    const moving = Math.abs(flying.value - restAt) >= this.precision || Math.abs(flying.velocity) >= this.precision * 10;
    const handOff = from !== undefined && start > t && moving && (Math.abs(from.value - flying.value) >= this.precision || Math.abs(from.velocity - flying.velocity) >= this.precision * 10);
    const inFlight: Segment = handOff
      ? {
          kind: "spring", start: t, from: from.value, to: restAt, v0: from.velocity, previous: null, issued: t,
          spring: prev.kind === "spring" ? prev.spring : transition.kind === "spring" ? transition.spring : { response: Math.max(transition.duration, 1e-3), dampingFraction: 1 },
        }
      : prev;
    const now = handOff ? sample(inFlight, start) : (from ?? sample(inFlight, start));
    if (to === this.target && Math.abs(now.value - to) < this.precision && Math.abs(now.velocity) < this.precision) return;
    if (transition.kind === "tween") {
      this.segment = { kind: "tween", start, from: now.value, to, duration: transition.duration, previous: inFlight, issued: t };
      return;
    }
    this.segment = {
      kind: "spring", start, from: now.value, to, v0: now.velocity, spring: transition.spring, issued: t,
      previous: inFlight.kind === "static" ? null : queued || inFlight.start >= t ? inFlight : { ...inFlight, previous: null },
    };
  }
  isAtRest(t: number): boolean {
    if (this.segment.kind === "static") return true;
    const after = this.segment.kind === "tween" ? this.segment.start + this.segment.duration : this.segment.start + (this.segment.spring.blendDuration ?? 0);
    if (t < after) return false;
    const { value, velocity } = sample(this.segment, t);
    const rest = Math.abs(value - this.segment.to) < this.precision && Math.abs(velocity) < this.precision * 10;
    if (rest) this.segment = { kind: "static", value: this.segment.to };
    return rest;
  }
}
