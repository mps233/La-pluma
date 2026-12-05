// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sweepThemeChange } from './themeSweep'

const mockSweepFrom = vi.fn()
const mockSweepPage = vi.fn()

vi.mock('@/components/liquid-glass/glass-sweep', () => ({
  sweepFrom: (...args: unknown[]) => mockSweepFrom(...args),
  sweepPage: (...args: unknown[]) => mockSweepPage(...args),
}))

describe('themeSweep', () => {
  let reducedMotion = false
  let control: HTMLButtonElement
  const originalStartViewTransition = document.startViewTransition

  beforeEach(() => {
    reducedMotion = false
    mockSweepFrom.mockReset()
    mockSweepPage.mockReset()

    control = document.createElement('button')
    document.body.appendChild(control)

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

    mockSweepFrom.mockReturnValue({
      at: { x: 120, y: 24 },
      keep: control,
      above: 0,
    })
  })

  afterEach(() => {
    control.remove()
    document.head.innerHTML = ''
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
    expect(mockSweepPage).not.toHaveBeenCalled()
  })

  it('applies immediately when reduced motion is preferred', () => {
    reducedMotion = true
    document.startViewTransition = vi.fn() as unknown as typeof document.startViewTransition
    const apply = vi.fn()

    sweepThemeChange({ nextAppearance: 'dark', control, apply })

    expect(apply).toHaveBeenCalledOnce()
    expect(mockSweepPage).not.toHaveBeenCalled()
  })

  it('runs the band sweep from the top and finishes the swap transitions before a frame', () => {
    document.startViewTransition = vi.fn() as unknown as typeof document.startViewTransition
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
    const transition = new MockCSSTransition()
    document.getAnimations = vi.fn().mockReturnValue([transition]) as unknown as typeof document.getAnimations

    let capturedChange: (() => unknown) | undefined
    mockSweepPage.mockImplementation((options: { change: () => unknown }) => {
      capturedChange = options.change
      return true
    })

    const apply = vi.fn()

    sweepThemeChange({ nextAppearance: 'light', control, apply })

    expect(mockSweepFrom).toHaveBeenCalledWith(control, 'center')
    expect(mockSweepPage).toHaveBeenCalledOnce()
    const sweepArgs = mockSweepPage.mock.calls[0]?.[0] as {
      from: string
      colors: null
      tune: { look: string; gather: number; soft: number; dusk: number; palette: { a: number[] } }
    }
    expect(sweepArgs.from).toBe('top')
    expect(sweepArgs.colors).toBeNull()
    expect(sweepArgs.tune.look).toBe('band')
    expect(sweepArgs.tune.gather).toBe(620)
    expect(sweepArgs.tune.soft).toBe(1.2)
    expect(sweepArgs.tune.dusk).toBe(0.09)
    expect(sweepArgs.tune.palette.a[2]).toBeCloseTo(0.8347)

    expect(apply).not.toHaveBeenCalled()
    capturedChange?.()
    expect(apply).toHaveBeenCalledOnce()
    expect(observed).toBe(document.documentElement)
    observerCallback([], {} as ResizeObserver)
    expect(transition.finish).toHaveBeenCalledOnce()
  })

  it('falls back to apply when sweepPage declines to play', () => {
    document.startViewTransition = vi.fn() as unknown as typeof document.startViewTransition
    mockSweepPage.mockReturnValue(false)
    const apply = vi.fn()

    sweepThemeChange({ nextAppearance: 'dark', control, apply })

    expect(mockSweepPage).toHaveBeenCalledOnce()
    expect(apply).toHaveBeenCalledOnce()
  })
})
