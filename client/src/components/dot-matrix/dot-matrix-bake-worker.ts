import { programOf } from "./dot-matrix-compile";
import { latticeOf, type DotMatrixLatticeSpec } from "./dot-matrix-lattice";
import type { ScenePattern } from "./dot-matrix-scene";
import { bakeTrack } from "./dot-matrix-track";

export type BakeRequest = Readonly<{
  id: number;
  scene: ScenePattern;
  lattice: DotMatrixLatticeSpec;
}>;

export type BakeReply =
  | Readonly<{
      id: number;
      light: Uint8Array;
      scale: Uint8Array | undefined;
      angle: Uint8Array | undefined;
      tint: Uint8Array | undefined;
    }>
  | Readonly<{ id: number; problem: string }>;

globalThis.addEventListener("message", (event: MessageEvent<BakeRequest>) => {
  void bakeAndReply(event.data);
});

async function bakeAndReply({ id, scene, lattice }: BakeRequest): Promise<void> {
  try {
    await programOf(scene).ready;
    const track = bakeTrack(scene, latticeOf(lattice));
    const reply: BakeReply = {
      id,
      light: track.light,
      scale: track.scale,
      angle: track.angle,
      tint: track.tint,
    };
    const moved = [track.light, track.scale, track.angle, track.tint].flatMap((data) => {
      return data === undefined ? [] : [data.buffer];
    });
    globalThis.postMessage(reply, { transfer: moved });
  } catch (cause) {
    const reply: BakeReply = {
      id,
      problem: cause instanceof Error ? cause.message : String(cause),
    };
    globalThis.postMessage(reply, { transfer: [] });
  }
}
