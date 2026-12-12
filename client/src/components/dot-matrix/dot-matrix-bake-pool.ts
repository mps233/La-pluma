import type { BakeReply, BakeRequest } from "./dot-matrix-bake-worker";
import type { DotMatrixLattice } from "./dot-matrix-lattice";
import type { ScenePattern } from "./dot-matrix-scene";
import { bakeOf, bakeUnit, finished, type Bake, type DotMatrixTrack } from "./dot-matrix-track";


const SLICE_MS = 4;

function whenIdle(step: () => void): void {
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(step, { timeout: 100 });
  } else {
    setTimeout(step, 0);
  }
}

function bakeSlices(bake: Bake, resolve: (track: DotMatrixTrack) => void): void {
  const until = performance.now() + SLICE_MS;
  while (!finished(bake) && performance.now() < until) {
    bakeUnit(bake);
  }
  if (finished(bake)) {
    resolve(bake.track);
  } else {
    whenIdle(() => {
      bakeSlices(bake, resolve);
    });
  }
}

function bakeIdle(bake: Bake): Promise<DotMatrixTrack> {
  return bake.program.ready.then(() => {
    return new Promise<DotMatrixTrack>((resolve) => {
      bakeSlices(bake, resolve);
    });
  });
}

type Waiter = Readonly<{
  bake: Bake;
  resolve: (track: DotMatrixTrack) => void;
  fail: (cause: Error) => void;
}>;

type WorkerPool = {
  worker: Worker | undefined;
  broken: boolean;
  next: number;
  waiting: Map<number, Waiter>;
};

const WORKER: WorkerPool = {
  worker: undefined,
  broken: typeof Worker !== "function",
  next: 0,
  waiting: new Map(),
};

function onReply(reply: BakeReply): void {
  const waiter = WORKER.waiting.get(reply.id);
  WORKER.waiting.delete(reply.id);
  if (waiter === undefined) {
    return;
  }
  if ("problem" in reply) {
    waiter.fail(new Error(`Dot Matrix: a pattern failed to bake in the worker: ${reply.problem}`));
    return;
  }
  const { track } = waiter.bake;
  track.light.set(reply.light);
  for (const channel of ["scale", "angle", "tint"] as const) {
    const data = reply[channel];
    if (data !== undefined) {
      track[channel]?.set(data);
    }
  }
  waiter.bake.next = track.steps * track.lattice.count;
  waiter.resolve(track);
}

function workerOf(): Worker | undefined {
  if (WORKER.broken) {
    return undefined;
  }
  if (WORKER.worker !== undefined) {
    return WORKER.worker;
  }
  try {
    const worker = new Worker(new URL("./dot-matrix-bake-worker.ts", import.meta.url), {
      type: "module",
    });
    worker.addEventListener("message", (event: MessageEvent<BakeReply>) => {
      onReply(event.data);
    });
    worker.addEventListener("error", () => {
      WORKER.broken = true;
      WORKER.worker = undefined;
      for (const waiter of WORKER.waiting.values()) {
        void bakeIdle(waiter.bake).then(waiter.resolve);
      }
      WORKER.waiting.clear();
    });
    WORKER.worker = worker;
    return worker;
  } catch (cause) {
    WORKER.broken = true;
    reportError(
      new Error("Dot Matrix: the bake worker did not start; baking on the page in idle time.", {
        cause,
      }),
    );
    return undefined;
  }
}

export function bakeSoon(scene: ScenePattern, lattice: DotMatrixLattice): Promise<DotMatrixTrack> {
  const bake = bakeOf(scene, lattice);
  if (bake.done !== undefined) {
    return bake.done;
  }
  const worker = workerOf();
  if (worker === undefined) {
    bake.done = bakeIdle(bake);
    return bake.done;
  }
  bake.done = new Promise<DotMatrixTrack>((resolve, reject) => {
    WORKER.next += 1;
    WORKER.waiting.set(WORKER.next, { bake, resolve, fail: reject });
    const request: BakeRequest = {
      id: WORKER.next,
      scene,
      lattice: { cols: lattice.cols, rows: lattice.rows, mask: lattice.mask, hex: lattice.hex },
    };
    worker.postMessage(request, []);
  });
  return bake.done;
}
