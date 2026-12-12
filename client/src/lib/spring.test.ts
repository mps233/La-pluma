// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SPRING_COLLAPSE,
  SPRING_PRESENCE,
  SPRING_REDUCED,
  SPRING_REFLOW,
  SPRING_SHELL,
  SPRING_SNAPPY,
  createSpring,
  ensureWindowResizeTracker,
  getViewportTier,
  isWindowResizing,
  resolveSpringTransition,
  springFrom,
  subscribeWindowResizing,
} from './spring'

describe('spring physics presets and resize controller', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1280 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 800 })
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete document.documentElement.dataset.windowResizing
  })

  it('exposes tuned damped spring presets and honors reduced motion', () => {
    for (const preset of [SPRING_SHELL, SPRING_REFLOW, SPRING_PRESENCE, SPRING_SNAPPY, SPRING_COLLAPSE]) {
      expect(preset.type).toBe('spring')
      expect(preset.stiffness).toBeGreaterThan(200)
      expect(preset.damping).toBeGreaterThan(20)
      expect(preset.mass).toBeGreaterThan(0)
    }

    expect(resolveSpringTransition('shell', false)).toEqual(SPRING_SHELL)
    expect(resolveSpringTransition('presence', false)).toEqual(SPRING_PRESENCE)
    expect(resolveSpringTransition('shell', true)).toEqual(SPRING_REDUCED)
    expect(resolveSpringTransition(SPRING_SNAPPY, true)).toEqual(SPRING_REDUCED)

    const derived = springFrom(0.35, 0.85)
    expect(derived.stiffness).toBeGreaterThan(300)
    expect(derived.damping).toBeGreaterThan(25)
  })

  it('supports mass-normalized spring physics and velocity-preserving shift()', () => {
    const updates: number[] = []
    const spring = createSpring(0, SPRING_REFLOW, (v) => {
      updates.push(v)
    })

    spring.shift(120)
    expect(spring.value).toBe(120)
    expect(spring.target).toBe(0)
    expect(spring.active).toBe(true)
    expect(updates.at(-1)).toBe(120)

    spring.jump(40, true)
    expect(spring.value).toBe(40)

    spring.set(0, true)
    expect(spring.value).toBe(0)
    expect(spring.velocity).toBe(0)
    expect(spring.active).toBe(false)
  })

  it('tracks live window resize via singleton html data attribute and settles cleanly', () => {
    const listener = vi.fn()
    const unsub = subscribeWindowResizing(listener, 120)

    expect(isWindowResizing()).toBe(false)
    expect(document.documentElement.dataset.windowResizing).toBeUndefined()

    window.innerWidth = 1120
    window.dispatchEvent(new Event('resize'))

    expect(isWindowResizing()).toBe(true)
    expect(document.documentElement.dataset.windowResizing).toBe('true')
    expect(listener).toHaveBeenCalledTimes(1)

    // Further drag frames extend debounce without re-notifying subscribers.
    vi.advanceTimersByTime(80)
    window.innerWidth = 1040
    window.dispatchEvent(new Event('resize'))
    expect(isWindowResizing()).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)

    // After settle window expires, clears attribute and notifies once.
    vi.advanceTimersByTime(125)
    expect(isWindowResizing()).toBe(false)
    expect(document.documentElement.dataset.windowResizing).toBeUndefined()
    expect(listener).toHaveBeenCalledTimes(2)

    unsub()
  })

  it('cleans up the document marker if unsubscribed mid-resize', () => {
    const dispose = ensureWindowResizeTracker(140)
    window.innerWidth = 980
    window.dispatchEvent(new Event('resize'))
    expect(document.documentElement.dataset.windowResizing).toBe('true')

    dispose()
    expect(isWindowResizing()).toBe(false)
    expect(document.documentElement.dataset.windowResizing).toBeUndefined()
  })

  it('maps discrete matchMedia thresholds to viewport tiers', () => {
    const mockWidth = (w: number) => {
      vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
        const match = query.match(/min-width:\s*(\d+)px/)
        const minW = match ? Number(match[1]) : 0
        return {
          matches: minW > 0 ? w >= minW : false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        } as unknown as MediaQueryList
      })
    }

    mockWidth(390)
    expect(getViewportTier()).toBe('mobile')
    mockWidth(768)
    expect(getViewportTier()).toBe('tablet')
    mockWidth(980)
    expect(getViewportTier()).toBe('rail')
    mockWidth(1180)
    expect(getViewportTier()).toBe('compact')
    mockWidth(1360)
    expect(getViewportTier()).toBe('standard')
    mockWidth(1500)
    expect(getViewportTier()).toBe('wide')
    mockWidth(1720)
    expect(getViewportTier()).toBe('ultrawide')
  })
})
