// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { DotMatrix } from "./dot-matrix";
import type { DotMatrixPlayer, DotMatrixRenderer, DotMatrixScene } from "./dot-matrix-renderer";
import { bakeTrack } from "./dot-matrix-track";
import { latticeFor } from "./dot-matrix-lattice";
import { patternOf } from "./dot-matrix-patterns";

type MountedCall = {
  layer: HTMLElement;
  scene: DotMatrixScene;
  play: Mock<() => void>;
  pause: Mock<() => void>;
  setSpeed: Mock<(speed: number) => void>;
  setInput: Mock<(input: number) => void>;
  destroy: Mock<() => void>;
};

function createStubRenderer(name = "stub") {
  const calls: MountedCall[] = [];
  const renderer: DotMatrixRenderer = {
    name,
    mount(layer, scene): DotMatrixPlayer {
      const call: MountedCall = {
        layer,
        scene,
        play: vi.fn<() => void>(),
        pause: vi.fn<() => void>(),
        setSpeed: vi.fn<(speed: number) => void>(),
        setInput: vi.fn<(input: number) => void>(),
        destroy: vi.fn<() => void>(),
      };
      calls.push(call);
      return {
        play: call.play,
        pause: call.pause,
        setSpeed: call.setSpeed,
        setInput: call.setInput,
        destroy: call.destroy,
      };
    },
  };
  return { renderer, calls };
}

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  private readonly callback: IntersectionObserverCallback;
  observed: Element[] = [];
  disconnected = false;

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }

  observe(el: Element) {
    this.observed.push(el);
  }

  unobserve() {}

  disconnect() {
    this.disconnected = true;
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  trigger(isIntersecting: boolean) {
    const entries = this.observed.map(
      (target) =>
        ({
          target,
          isIntersecting,
        }) as IntersectionObserverEntry,
    );
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

describe("DotMatrix (first-party primitive)", () => {
  const originalIO = globalThis.IntersectionObserver;
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    FakeIntersectionObserver.instances = [];
    globalThis.IntersectionObserver =
      FakeIntersectionObserver as unknown as typeof IntersectionObserver;
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    globalThis.IntersectionObserver = originalIO;
    window.matchMedia = originalMatchMedia;
    for (const node of document.querySelectorAll("[data-dot-matrix-announcer]")) {
      node.remove();
    }
  });

  it("renders root attributes, ref, style merge, and floor propagation", () => {
    bakeTrack(patternOf("orbit"), latticeFor("circle", 5));
    const { renderer, calls } = createStubRenderer();
    const ref = createRef<HTMLOutputElement>();

    const { container, unmount } = render(
      <DotMatrix
        ref={ref}
        pattern="orbit"
        lattice="circle"
        size={24}
        color="rgb(59, 130, 246)"
        value={0.4}
        look={{ grid: 5, floor: 0.85, glow: 0.24, dot: "square", speed: 1.5, morph: "wave" }}
        style={{ opacity: 0.75 }}
        aria-hidden="true"
        renderer={renderer}
      />,
    );

    const output = container.querySelector("output");
    expect(output).not.toBeNull();
    expect(ref.current).toBe(output);
    expect(output?.getAttribute("data-slot")).toBe("dot-matrix");
    expect(output?.getAttribute("data-pattern")).toBe("orbit");
    expect(output?.getAttribute("data-state")).toBe("running");
    expect(output?.getAttribute("aria-label")).toBe("Loading");
    expect(output?.getAttribute("aria-hidden")).toBe("true");
    expect(output?.style.opacity).toBe("0.75");
    expect(output?.style.width).toBe("24px");
    expect(output?.style.height).toBe("24px");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.scene.floor).toBe(0.85);
    expect(calls[0]?.scene.glow).toBe(0.24);
    expect(calls[0]?.scene.dot).toBe("square");
    expect(calls[0]?.scene.speed).toBe(1.5);
    expect(calls[0]?.scene.input).toBe(0.4);
    expect(calls[0]?.layer.dataset.slot).toBe("dot-matrix-layer");
    expect(calls[0]?.layer.style.color).toBe("rgb(59, 130, 246)");

    // Because aria-hidden="true", no announcer region is created.
    expect(document.querySelector("[data-dot-matrix-announcer]")).toBeNull();

    // IntersectionObserver controls playback.
    expect(calls[0]?.pause).toHaveBeenCalled();
    FakeIntersectionObserver.instances[0]?.trigger(true);
    expect(calls[0]?.play).toHaveBeenCalled();

    unmount();
    expect(calls[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(FakeIntersectionObserver.instances[0]?.disconnected).toBe(true);
  });

  it("updates input/speed in place without remounting layer, and swaps on floor change", () => {
    bakeTrack(patternOf("progressRing"), latticeFor("ring", 5));
    const { renderer, calls } = createStubRenderer();

    const { rerender } = render(
      <DotMatrix
        pattern="progressRing"
        lattice="ring"
        size={24}
        value={0.25}
        look={{ grid: 5, floor: 0.5, glow: 0.22, dot: "square", speed: 0.9, morph: "none" }}
        aria-hidden="true"
        renderer={renderer}
      />,
    );

    expect(calls).toHaveLength(1);
    rerender(
      <DotMatrix
        pattern="progressRing"
        lattice="ring"
        size={24}
        value={0.75}
        look={{ grid: 5, floor: 0.5, glow: 0.22, dot: "square", speed: 1.2, morph: "none" }}
        aria-hidden="true"
        renderer={renderer}
      />,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.setInput).toHaveBeenLastCalledWith(0.75);
    expect(calls[0]?.setSpeed).toHaveBeenLastCalledWith(1.2);

    rerender(
      <DotMatrix
        pattern="progressRing"
        lattice="ring"
        size={24}
        value={0.75}
        look={{ grid: 5, floor: 1, glow: 0.22, dot: "square", speed: 1.2, morph: "none" }}
        aria-hidden="true"
        renderer={renderer}
      />,
    );

    expect(calls).toHaveLength(2);
    expect(calls[0]?.destroy).toHaveBeenCalledTimes(1);
    expect(calls[1]?.scene.floor).toBe(1);
  });

  it("announces outcome pattern transitions when not aria-hidden and respects custom aria-label", () => {
    bakeTrack(patternOf("orbit"), latticeFor("square", 5));
    bakeTrack(patternOf("check"), latticeFor("square", 5));
    const { renderer } = createStubRenderer();

    const { container, rerender } = render(
      <DotMatrix
        pattern="orbit"
        lattice="square"
        size={20}
        look={{ grid: 5, morph: "none" }}
        aria-label="Custom status"
        renderer={renderer}
      />,
    );

    const output = container.querySelector("output");
    expect(output?.getAttribute("aria-label")).toBe("Custom status");
    const announcer = document.querySelector("[data-dot-matrix-announcer]");
    expect(announcer).not.toBeNull();
    expect(announcer?.getAttribute("aria-live")).toBe("polite");

    rerender(
      <DotMatrix
        pattern="check"
        lattice="square"
        size={20}
        look={{ grid: 5, morph: "none" }}
        aria-label="Custom status"
        renderer={renderer}
      />,
    );

    vi.advanceTimersByTime(100);
    expect(announcer?.textContent).toBe("Done");
  });

  it("pauses continuous loops under prefers-reduced-motion while allowing once:true outcomes to finish", () => {
    bakeTrack(patternOf("orbit"), latticeFor("circle", 5));
    bakeTrack(patternOf("check"), latticeFor("circle", 5));

    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    window.matchMedia = ((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;

    const { renderer, calls } = createStubRenderer();
    const { rerender } = render(
      <DotMatrix
        pattern="orbit"
        lattice="circle"
        size={24}
        look={{ grid: 5, morph: "wave" }}
        aria-hidden="true"
        renderer={renderer}
      />,
    );

    FakeIntersectionObserver.instances[0]?.trigger(true);
    // Continuous loop stays paused under reduced motion.
    expect(calls[0]?.play).not.toHaveBeenCalled();
    expect(calls[0]?.pause).toHaveBeenCalled();

    // Switching to one-shot outcome (`check`) skips morph and plays to completion.
    rerender(
      <DotMatrix
        pattern="check"
        lattice="circle"
        size={24}
        look={{ grid: 5, morph: "wave" }}
        aria-hidden="true"
        renderer={renderer}
      />,
    );

    expect(calls).toHaveLength(2);
    expect(calls[1]?.scene.track.once).toBe(true);
    expect(calls[1]?.play).toHaveBeenCalled();
  });

  it("renders static SSR stage markup on server render", () => {
    const html = renderToStaticMarkup(
      <DotMatrix
        pattern="orbit"
        lattice="circle"
        size={24}
        color="#3b82f6"
        look={{ grid: 5, floor: 1, glow: 0.24, dot: "square" }}
      />,
    );

    expect(html).toContain('data-slot="dot-matrix"');
    expect(html).toContain('data-pattern="orbit"');
    expect(html).toContain('data-slot="dot-matrix-stage"');
  });
});
