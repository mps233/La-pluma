// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement, createRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GLASS_SPRINGS,
  computeDropletSquashStretch,
  computeMilkyFrost,
  usePopupMorph,
  usePressBloom,
  useSlidingDroplet,
  type DropletRect,
  type GlassInteractiveMode,
} from './liquidPhysics'
import {
  acquireOpticsFilter,
  getRegisteredGlassLightSurfaceCount,
  isWebKitEngine,
  registerGlassLightSurface,
  supportsBackdropSvgFilter,
} from './opticsEngine'

let reducedMotion = false

function setReducedMotion(value: boolean) {
  reducedMotion = value
}

describe('liquidPhysics & opticsEngine', () => {
  beforeEach(() => {
    reducedMotion = false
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
    cleanup()
    vi.restoreAllMocks()
  })

  it('calibrates GLASS_SPRINGS to iOS 27 empirical parameters', () => {
    const omega = Math.sqrt(GLASS_SPRINGS.dropletGlide.stiffness)
    const zeta = GLASS_SPRINGS.dropletGlide.damping / (2 * omega)
    expect(omega).toBeCloseTo(18.5, 4)
    expect(zeta).toBeCloseTo(0.82, 4)

    const openZeta = GLASS_SPRINGS.popupOpen.damping / (2 * Math.sqrt(GLASS_SPRINGS.popupOpen.stiffness))
    const closeZeta = GLASS_SPRINGS.popupClose.damping / (2 * Math.sqrt(GLASS_SPRINGS.popupClose.stiffness))
    expect(openZeta).toBeCloseTo(0.78, 3)
    expect(closeZeta).toBeCloseTo(1.0, 3)
    expect(GLASS_SPRINGS.popupClose.stiffness).toBeGreaterThan(GLASS_SPRINGS.popupOpen.stiffness)
  })

  it('computes volume-conserving velocity squash-and-stretch and milky-frost intermediate', () => {
    const rest = computeDropletSquashStretch(0, 0)
    expect(rest.scaleX).toBeCloseTo(1, 5)
    expect(rest.scaleY).toBeCloseTo(1, 5)

    const lifted = computeDropletSquashStretch(0, 1, { x: 1.32, y: 1.28 }, 1.52)
    expect(lifted.scaleX).toBeCloseTo(1.32, 5)
    expect(lifted.scaleY).toBeCloseTo(1.28, 5)

    const fast = computeDropletSquashStretch(1200, 1, { x: 1.32, y: 1.28 }, 1.52)
    expect(fast.scaleX).toBeCloseTo(1.32 * 1.52, 4)
    expect(fast.scaleY).toBeLessThan(lifted.scaleY)
    expect(fast.scaleY).toBeCloseTo(1.28 / Math.pow(1.52, 0.55), 4)

    expect(computeMilkyFrost(0.5, false)).toBe(0)
    expect(computeMilkyFrost(0, true)).toBe(0)
    expect(computeMilkyFrost(1, true)).toBe(0)
    expect(computeMilkyFrost(0.5, true)).toBeCloseTo(1, 5)
  })

  it('applies chrome radial gel-swell and card compression without hover wobble', () => {
    vi.useFakeTimers()
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const rafCallbacks: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const stepFrames = (count: number, dtMs = 16.67) => {
      for (let i = 0; i < count; i += 1) {
        now += dtMs
        const batch = rafCallbacks.splice(0, rafCallbacks.length)
        for (const cb of batch) cb(now)
      }
    }

    const buttonRef = createRef<HTMLButtonElement>()
    function PressHarness({ mode }: { mode: GlassInteractiveMode }) {
      const { pressed, handlers } = usePressBloom(buttonRef, { mode })
      return createElement(
        'button',
        {
          ref: buttonRef,
          type: 'button',
          'data-pressed': pressed ? 'true' : 'false',
          ...handlers,
        },
        mode,
      )
    }

    const { rerender } = render(createElement(PressHarness, { mode: 'chrome' }))
    const btn = screen.getByRole('button', { name: 'chrome' })

    // Hover/move must NOT trigger any scale deformation
    fireEvent.pointerMove(btn, { clientX: 20, clientY: 20 })
    stepFrames(5)
    expect(btn.style.getPropertyValue('--lg-plane-scale')).toBe('1.0000')
    expect(btn.style.getPropertyValue('--lg-press-scale')).toBe('1')

    // Press in chrome mode -> swells glass planes toward 1.26x + full bloom
    fireEvent.pointerDown(btn, { button: 0, pointerType: 'mouse', clientX: 20, clientY: 20 })
    expect(btn.dataset.pressed).toBe('true')
    stepFrames(35)
    expect(Number.parseFloat(btn.style.getPropertyValue('--lg-plane-scale'))).toBeCloseTo(1.26, 2)
    expect(Number.parseFloat(btn.style.getPropertyValue('--lg-bloom'))).toBeCloseTo(1, 2)

    fireEvent.pointerUp(btn)
    stepFrames(40)
    expect(Number.parseFloat(btn.style.getPropertyValue('--lg-plane-scale'))).toBeCloseTo(1, 2)
    expect(Number.parseFloat(btn.style.getPropertyValue('--lg-bloom'))).toBeCloseTo(0, 2)

    // Switch to card mode -> compresses toward 0.97x
    rerender(createElement(PressHarness, { mode: 'card' }))
    const cardBtn = screen.getByRole('button', { name: 'card' })
    fireEvent.pointerDown(cardBtn, { button: 0, pointerType: 'mouse' })
    stepFrames(35)
    expect(Number.parseFloat(cardBtn.style.getPropertyValue('--lg-press-scale'))).toBeCloseTo(0.97, 2)
    expect(cardBtn.style.getPropertyValue('--lg-plane-scale')).toBe('1')

    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('drives sliding droplet lift, velocity drag, and milky-frost settle CSS vars', () => {
    setReducedMotion(true)
    const initial: DropletRect = { x: 4, y: 4, width: 80, height: 32 }

    const dropletRef = createRef<HTMLDivElement>()
    function DropletHarness() {
      const [rect, setRect] = useState<DropletRect>(initial)
      const droplet = useSlidingDroplet({ target: rect, dropletRef })
      return createElement(
        'div',
        null,
        createElement('div', { ref: dropletRef, 'aria-label': 'droplet' }),
        createElement('button', { type: 'button', onClick: () => droplet.dragTo(110) }, 'drag'),
        createElement(
          'button',
          { type: 'button', onClick: () => setRect({ x: 96, y: 4, width: 84, height: 32 }) },
          'move',
        ),
        createElement('button', { type: 'button', onClick: () => droplet.settle() }, 'settle'),
      )
    }

    render(createElement(DropletHarness))
    const el = screen.getByLabelText('droplet')
    expect(el.style.getPropertyValue('--lg-x')).toBe('4.00px')
    expect(el.style.getPropertyValue('--lg-w')).toBe('80.00px')

    fireEvent.click(screen.getByRole('button', { name: 'drag' }))
    expect(el.style.getPropertyValue('--lg-x')).toBe('110.00px')

    fireEvent.click(screen.getByRole('button', { name: 'move' }))
    expect(el.style.getPropertyValue('--lg-x')).toBe('96.00px')
    expect(el.style.getPropertyValue('--lg-w')).toBe('84.00px')

    fireEvent.click(screen.getByRole('button', { name: 'settle' }))
    expect(el.style.getPropertyValue('--lg-lift')).toBe('0.000')
    expect(el.style.getPropertyValue('--lg-milky')).toBe('0.000')
  })

  it('morphs popup open/close asymmetrically and settles immediately under reduced motion', () => {
    setReducedMotion(true)
    const onExited = vi.fn()

    const panelRef = createRef<HTMLDivElement>()
    const contentRef = createRef<HTMLDivElement>()
    function PopupHarness({ open }: { open: boolean }) {
      const { mounted, phase } = usePopupMorph(open, {
        panelRef,
        contentRef,
        anchorOrigin: 'bottom right',
        onExited,
      })
      if (!mounted) {
        return createElement('span', { 'data-phase': phase }, 'unmounted')
      }
      return createElement(
        'div',
        {
          ref: panelRef,
          'data-phase': phase,
          role: 'dialog',
          'aria-label': 'morph-popup',
        },
        createElement('div', { ref: contentRef }, 'content'),
      )
    }

    const { rerender } = render(createElement(PopupHarness, { open: true }))
    const dialog = screen.getByRole('dialog', { name: 'morph-popup' })
    expect(dialog.dataset.phase).toBe('open')
    expect(dialog.style.getPropertyValue('transform-origin')).toBe('bottom right')

    rerender(createElement(PopupHarness, { open: false }))
    expect(screen.queryByRole('dialog', { name: 'morph-popup' })).toBeNull()
    expect(onExited).toHaveBeenCalledOnce()
  })

  it('blocks SVG backdrop filter on WebKit and cleanly registers/unregisters light surfaces', () => {
    const uaSpy = vi.spyOn(window.navigator, 'userAgent', 'get')
    uaSpy.mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    )
    expect(isWebKitEngine()).toBe(true)
    expect(supportsBackdropSvgFilter()).toBe(false)
    expect(acquireOpticsFilter({ width: 120, height: 44, radius: 22, kind: 'meniscus' })).toBeNull()

    const node = document.createElement('div')
    document.body.appendChild(node)
    const before = getRegisteredGlassLightSurfaceCount()
    const unregister = registerGlassLightSurface(node, { chrome: true })
    expect(getRegisteredGlassLightSurfaceCount()).toBe(before + 1)

    act(() => {
      unregister()
    })
    expect(getRegisteredGlassLightSurfaceCount()).toBe(before)
    node.remove()
  })
})
