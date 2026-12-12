export type ClockClient = Readonly<{ frame: (now: number) => void }>;

type Clock = {
  clients: Set<ClockClient>;
  request: number;
};

const CLOCK: Clock = { clients: new Set(), request: 0 };

function tick(now: number): void {
  CLOCK.request = 0;
  for (const client of CLOCK.clients) {
    client.frame(now);
  }
  if (CLOCK.clients.size > 0 && CLOCK.request === 0) {
    CLOCK.request = requestAnimationFrame(tick);
  }
}

export function joinClock(client: ClockClient): void {
  CLOCK.clients.add(client);
  if (CLOCK.request === 0) {
    CLOCK.request = requestAnimationFrame(tick);
  }
}

export function leaveClock(client: ClockClient): void {
  CLOCK.clients.delete(client);
  if (CLOCK.clients.size === 0 && CLOCK.request !== 0) {
    cancelAnimationFrame(CLOCK.request);
    CLOCK.request = 0;
  }
}
