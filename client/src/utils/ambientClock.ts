export type AmbientClockClient = Readonly<{ frame: (now: number) => void; once?: boolean }>;

const LOOP_INTERVAL_MS = 1000 / 24; // 24 FPS (120Hz / 5): cinema-smooth, VSync-aligned, 5x fewer GPU commits than 120Hz
const ONCE_INTERVAL_MS = 1000 / 30; // 30 FPS (matches BAKE_FPS) for short one-shot transitions/outcomes
const VSYNC_LEAD_MS = 8;

type ClockState = {
  clients: Set<AmbientClockClient>;
  timer: ReturnType<typeof setTimeout> | undefined;
  raf: number;
  nextAt: number;
};

const CLOCK: ClockState = { clients: new Set(), timer: undefined, raf: 0, nextAt: 0 };

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function intervalFor(clients: Set<AmbientClockClient>): number {
  for (const client of clients) {
    if (client.once) return ONCE_INTERVAL_MS;
  }
  return LOOP_INTERVAL_MS;
}

function cancelPending(): void {
  if (CLOCK.timer !== undefined) {
    clearTimeout(CLOCK.timer);
    CLOCK.timer = undefined;
  }
  if (CLOCK.raf !== 0 && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(CLOCK.raf);
    CLOCK.raf = 0;
  }
}

function runFrame(now: number): void {
  CLOCK.raf = 0;
  CLOCK.timer = undefined;
  if (CLOCK.clients.size === 0) return;
  if (typeof document === 'undefined' || !document.hidden) {
    for (const client of [...CLOCK.clients]) {
      client.frame(now);
    }
  }
  const interval = intervalFor(CLOCK.clients);
  CLOCK.nextAt = CLOCK.nextAt > 0 && now - CLOCK.nextAt < interval * 2
    ? CLOCK.nextAt + interval
    : now + interval;
  schedule();
}

function schedule(): void {
  if (CLOCK.clients.size === 0 || CLOCK.timer !== undefined || CLOCK.raf !== 0) return;
  const interval = intervalFor(CLOCK.clients);
  const now = nowMs();
  if (CLOCK.nextAt <= 0) CLOCK.nextAt = now + interval;
  const remaining = CLOCK.nextAt - now;
  const hasRaf = typeof requestAnimationFrame === 'function';
  if (hasRaf && remaining <= VSYNC_LEAD_MS) {
    CLOCK.raf = requestAnimationFrame(runFrame);
    return;
  }
  const delay = Math.max(0, Math.round(hasRaf ? remaining - VSYNC_LEAD_MS : remaining));
  CLOCK.timer = setTimeout(() => {
    CLOCK.timer = undefined;
    if (CLOCK.clients.size === 0) return;
    if (typeof requestAnimationFrame === 'function') {
      CLOCK.raf = requestAnimationFrame(runFrame);
    } else {
      runFrame(nowMs());
    }
  }, delay);
}

export function joinAmbientClock(client: AmbientClockClient): void {
  const needsFaster = Boolean(client.once) && (CLOCK.timer !== undefined || CLOCK.raf !== 0);
  CLOCK.clients.add(client);
  if (needsFaster) {
    cancelPending();
    CLOCK.nextAt = 0;
  }
  schedule();
}

export function leaveAmbientClock(client: AmbientClockClient): void {
  CLOCK.clients.delete(client);
  if (CLOCK.clients.size === 0) {
    cancelPending();
    CLOCK.nextAt = 0;
  }
}
