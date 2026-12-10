export interface IslandClock {
  now(): number;
  onFrame(onFrame: (now: number) => void): () => void;
  at(at: number, run: (due: number) => void): () => void;
}
export interface ControllableClock extends IslandClock {
  readonly paused: boolean; pause(): void; resume(): void; step(ms: number): void; setTime(ms: number): void; timeScale: number;
}
const hasWindow = () => typeof window !== "undefined" && typeof window.requestAnimationFrame === "function";
export const createFrameClock = (options: { wrapTimer?: (run: () => void) => void } = {}): ControllableClock => {
  const frameListeners = new Set<(now: number) => void>();
  let timers: { id: number; at: number; run: (due: number) => void }[] = [];
  let nextTimerId = 1, raf = 0, paused = false, frozenAt = 0, base = 0, origin = 0, scale = 1;
  const wrap = options.wrapTimer ?? ((run: () => void) => run());
  const wall = () => (typeof performance === "undefined" ? Date.now() : performance.now());
  const now = () => (paused ? frozenAt : (wall() - origin) * scale + base);
  const runTimersUntil = (time: number, setNow: (t: number) => void) => {
    for (;;) {
      const due = timers.filter((t) => t.at <= time).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) return;
      timers = timers.filter((t) => t.id !== due.id);
      setNow(due.at);
      wrap(() => due.run(due.at));
    }
  };
  const emitFrame = (time: number) => { for (const fn of [...frameListeners]) fn(time); };
  const loop = () => {
    raf = 0;
    if (paused) return;
    const t = now();
    runTimersUntil(t, () => undefined);
    emitFrame(t);
    schedule();
  };
  const schedule = () => {
    if (!raf && !paused && hasWindow() && (frameListeners.size > 0 || timers.length > 0)) raf = window.requestAnimationFrame(loop);
  };
  return {
    now,
    onFrame(fn) { frameListeners.add(fn); schedule(); return () => { frameListeners.delete(fn); }; },
    at(at, run) { const id = nextTimerId++; timers.push({ id, at, run }); schedule(); return () => { timers = timers.filter((t) => t.id !== id); }; },
    get paused() { return paused; },
    pause() { if (paused) return; frozenAt = now(); paused = true; if (raf && hasWindow()) window.cancelAnimationFrame(raf); raf = 0; },
    resume() { if (!paused) return; base = frozenAt; origin = wall(); paused = false; schedule(); },
    step(ms) {
      if (!paused) { frozenAt = now(); paused = true; }
      const target = frozenAt + ms;
      runTimersUntil(target, (t) => { frozenAt = t; });
      frozenAt = target;
      emitFrame(target);
    },
    setTime(ms) { if (paused) frozenAt = ms; else { base = ms; origin = wall(); } schedule(); },
    get timeScale() { return scale; },
    set timeScale(v) { base = now(); origin = wall(); scale = v; },
  };
};
let sharedClock: ControllableClock | null = null;
export const defaultClock = (): ControllableClock => (sharedClock ??= createFrameClock());
