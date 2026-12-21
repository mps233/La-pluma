// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sweepThemeChange } from './themeSweep'

describe('themeSweep', () => {
  let reducedMotion = false
  let control: HTMLButtonElement
  const originalStartViewTransition = document.startViewTransition

  beforeEach(() => {
    reducedMotion = false

    control = document.createElement('button')
    document.body.appendChild(control)
    vi.spyOn(control, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 20,
      width: 40,
      height: 40,
      top: 20,
      left: 100,
      right: 140,
      bottom: 60,
      toJSON: () => ({}),
    })

    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' && reducedMotion,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  })

  afterEach(() => {
    control.remove()
    delete document.documentElement.dataset.themeSweep
    document.documentElement.style.removeProperty('--lg-sweep-x')
    document.documentElement.style.removeProperty('--lg-sweep-y')
    document.documentElement.style.removeProperty('--lg-sweep-radius')
    vi.unstubAllGlobals()
    if (originalStartViewTransition) {
      document.startViewTransition = originalStartViewTransition
    } else {
      Reflect.deleteProperty(document, 'startViewTransition')
    }
    vi.restoreAllMocks()
  })

  it('applies immediately when View Transitions are unavailable', () => {
    Reflect.deleteProperty(document, 'startViewTransition')
    const apply = vi.fn()

    sweepThemeChange({ nextAppearance: 'light', control, apply })

    expect(apply).toHaveBeenCalledOnce()
    expect(document.documentElement.dataset.themeSweep).toBeUndefined()
  })

  it('applies immediately when reduced motion is preferred', () => {
    const startViewTransition = vi.fn()
    reducedMotion = true
    document.startViewTransition = startViewTransition as unknown as typeof document.startViewTransition
    const apply = vi.fn()

    sweepThemeChange({ nextAppearance: 'dark', control, apply })

    expect(apply).toHaveBeenCalledOnce()
    expect(startViewTransition).not.toHaveBeenCalled()
  })

  it('runs a native View Transition radial optical sweep and finishes swap CSS transitions', async () => {
    let observed: Element | null = null
    let observerCallback: ResizeObserverCallback = () => {}
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        observerCallback = callback
      }
      observe(element: Element) {
        observed = element
      }
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver)

    class MockCSSTransition {
      finish = vi.fn()
    }
    vi.stubGlobal('CSSTransition', MockCSSTransition)
    const cssTransition = new MockCSSTransition()
    document.getAnimations = vi.fn().mockReturnValue([cssTransition]) as unknown as typeof document.getAnimations

    const animateSpy = vi.fn()
    document.documentElement.animate = animateSpy as unknown as typeof document.documentElement.animate

    let resolveReady!: () => void
    let resolveFinished!: () => void
    const ready = new Promise<void>((r) => { resolveReady = r })
    const finished = new Promise<void>((r) => { resolveFinished = r })

    let capturedCallback: (() => void) | undefined
    document.startViewTransition = vi.fn((cb: () => void) => {
      capturedCallback = cb
      return { ready, finished, updateCallbackDone: Promise.resolve(), skipTransition: vi.fn() }
    }) as unknown as typeof document.startViewTransition

    const apply = vi.fn()
    sweepThemeChange({ nextAppearance: 'light', control, apply })

    expect(document.documentElement.dataset.themeSweep).toBe('light')
    expect(document.documentElement.style.getPropertyValue('--lg-sweep-x')).toBe('120.0px')
    expect(document.documentElement.style.getPropertyValue('--lg-sweep-y')).toBe('40.0px')
    expect(apply).not.toHaveBeenCalled()

    capturedCallback?.()
    expect(apply).toHaveBeenCalledOnce()
    expect(observed).toBe(document.documentElement)
    observerCallback([], {} as ResizeObserver)
    expect(cssTransition.finish).toHaveBeenCalledOnce()

    resolveReady()
    await Promise.resolve()
    expect(animateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        clipPath: [
          expect.stringContaining('circle(0px at 120.0px 40.0px)'),
          expect.stringContaining('at 120.0px 40.0px)'),
        ],
      }),
      expect.objectContaining({
        pseudoElement: '::view-transition-new(root)',
      }),
    )

    resolveFinished()
    await finished
    await Promise.resolve()
    expect(document.documentElement.dataset.themeSweep).toBeUndefined()
  })

  it('falls back cleanly when startViewTransition throws synchronously', () => {
    document.startViewTransition = vi.fn(() => {
      throw new Error('unsupported')
    }) as unknown as typeof document.startViewTransition
    const apply = vi.fn()

    sweepThemeChange({ nextAppearance: 'dark', control, apply })

    expect(apply).toHaveBeenCalledOnce()
    expect(document.documentElement.dataset.themeSweep).toBeUndefined()
  })

  it('applies immediately when control is null or disconnected', () => {
    const startViewTransition = vi.fn()
    document.startViewTransition = startViewTransition as unknown as typeof document.startViewTransition
    const apply = vi.fn()

    sweepThemeChange({ nextAppearance: 'dark', control: null, apply })

    expect(apply).toHaveBeenCalledOnce()
    expect(startViewTransition).not.toHaveBeenCalled()
  })
})
