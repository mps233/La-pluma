export interface SpringConfig { stiffness: number; damping: number }
export interface Spring {
  readonly value: number; readonly velocity: number; readonly target: number
  set: (target: number, instant?: boolean) => void; tune: (next: SpringConfig) => void
  impulse: (velocity: number) => void; stop: () => void
}
type Internal = { value: number; target: number; velocity: number; k: number; c: number; onUpdate: (v: number, vel: number) => void }

const active = new Set<Internal>()
let frame = 0, last = 0

function step(s: Internal, dt: number) {
  const x = s.value - s.target, v = s.velocity, half = s.c / 2, disc = half * half - s.k
  if (Math.abs(disc) < 1e-6) {
    const decay = Math.exp(-half * dt), b = v + half * x
    s.value = s.target + decay * (x + b * dt)
    s.velocity = decay * (v - half * b * dt)
  } else if (disc > 0) {
    const r = Math.sqrt(disc), r1 = -half + r, r2 = -half - r
    const a = (v - r2 * x) / (r1 - r2), b = x - a, e1 = Math.exp(r1 * dt), e2 = Math.exp(r2 * dt)
    s.value = s.target + a * e1 + b * e2
    s.velocity = a * r1 * e1 + b * r2 * e2
  } else {
    const w = Math.sqrt(-disc), decay = Math.exp(-half * dt), cos = Math.cos(w * dt), sin = Math.sin(w * dt)
    s.value = s.target + decay * (x * cos + ((v + half * x) / w) * sin)
    s.velocity = decay * (v * cos - ((half * v + s.k * x) / w) * sin)
  }
}

function loop(time: number) {
  frame = 0
  const dt = Math.min(0.064, Math.max(0, (time - last) / 1000))
  last = time
  for (const s of [...active]) {
    step(s, dt)
    if (Math.abs(s.value - s.target) < 1e-4 && Math.abs(s.velocity) < 1e-3) { s.value = s.target; s.velocity = 0; active.delete(s) }
    s.onUpdate(s.value, s.velocity)
  }
  if (active.size && !frame) frame = requestAnimationFrame(loop)
}

const wake = () => { if (!frame) { last = performance.now(); frame = requestAnimationFrame(loop) } }
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export function createSpring(initial: number, config: SpringConfig, onUpdate: (v: number, vel: number) => void): Spring {
  const s: Internal = { value: initial, target: initial, velocity: 0, k: config.stiffness, c: config.damping, onUpdate }
  return {
    get value() { return s.value },
    get velocity() { return s.velocity },
    get target() { return s.target },
    set(target, instant = false) {
      s.target = target
      if (instant || reduced() || (typeof document !== 'undefined' && document.hidden)) {
        s.value = target; s.velocity = 0; active.delete(s); onUpdate(s.value, 0); return
      }
      active.add(s); wake()
    },
    tune(next) { s.k = next.stiffness; s.c = next.damping },
    impulse(vel) { s.velocity += vel; active.add(s); wake() },
    stop() { active.delete(s) },
  }
}

export function springFrom(response: number, dampingFraction: number): SpringConfig {
  const w = 2 * Math.PI / response
  return { stiffness: w * w, damping: 2 * dampingFraction * w }
}
