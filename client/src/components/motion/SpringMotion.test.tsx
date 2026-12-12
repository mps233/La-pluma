// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SmoothSurface from '../common/SmoothSurface'
import {
  SpringCard,
  SpringMotionProvider,
  SpringPresence,
  SpringReflow,
} from './index'

describe('SpringMotion primitives and resize integration', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1280 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 800 })
  })

  afterEach(() => {
    cleanup()
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete document.documentElement.dataset.windowResizing
  })

  it('activates global resize tracking inside SpringMotionProvider', () => {
    const { unmount } = render(
      <SpringMotionProvider resizeSettleMs={120}>
        <div>workspace</div>
      </SpringMotionProvider>,
    )

    expect(document.documentElement.dataset.windowResizing).toBeUndefined()

    act(() => {
      window.innerWidth = 1080
      window.dispatchEvent(new Event('resize'))
    })
    expect(document.documentElement.dataset.windowResizing).toBe('true')

    act(() => {
      vi.advanceTimersByTime(140)
    })
    expect(document.documentElement.dataset.windowResizing).toBeUndefined()

    unmount()
  })

  it('animates inline labels into collapsed exit state through SpringPresence', () => {
    const { rerender } = render(
      <SpringMotionProvider>
        <SpringPresence show preset="inlineLabel" as="span">
          控制台
        </SpringPresence>
      </SpringMotionProvider>,
    )

    const label = screen.getByText('控制台')
    expect(label).toBeTruthy()
    expect(label.style.display).toBe('inline-block')
    expect(label.style.overflow).toBe('hidden')

    rerender(
      <SpringMotionProvider>
        <SpringPresence show={false} preset="inlineLabel" as="span">
          控制台
        </SpringPresence>
      </SpringMotionProvider>,
    )

    act(() => {
      vi.advanceTimersByTime(600)
    })

    const exiting = screen.queryByText('控制台')
    if (exiting) {
      expect(exiting.hasAttribute('inert')).toBe(true)
      expect(exiting.style.opacity).toBe('0')
      expect(exiting.style.width).toBe('0px')
    }
  })

  it('keeps SpringReflow transform-free during small continuous drags and FLIPs on breakpoint jumps', () => {
    let rect = { left: 400, top: 100, width: 320, height: 180 }
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }))

    const { container } = render(
      <SpringCard jumpThreshold={40}>
        <div>Card Body</div>
      </SpringCard>,
    )
    const card = container.querySelector<HTMLElement>('.spring-reflow-item')!
    expect(card.style.transform).toBe('')

    // Small 10px continuous width drag should NOT trigger FLIP transform.
    act(() => {
      rect = { left: 392, top: 100, width: 310, height: 180 }
      window.innerWidth = 1240
      window.dispatchEvent(new Event('resize'))
      vi.advanceTimersByTime(20)
    })
    expect(card.style.transform).toBe('')

    // Discontinuous column jump (e.g. 4-col -> 2x2 wrap) triggers GPU translate3d spring FLIP.
    act(() => {
      rect = { left: 20, top: 260, width: 420, height: 180 }
      window.innerWidth = 940
      window.dispatchEvent(new Event('resize'))
      vi.advanceTimersByTime(20)
    })
    expect(card.style.transform).toContain('translate3d(')
    expect(card.dataset.springMoving).toBe('true')

    rectSpy.mockRestore()
  })

  it('triggers SpringReflow FLIP when layoutDependency changes', () => {
    let rect = { left: 260, top: 64, width: 480, height: 220 }
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }))

    const { container, rerender } = render(
      <SpringReflow layoutDependency="expanded">
        <div>Panel</div>
      </SpringReflow>,
    )
    const el = container.querySelector<HTMLElement>('.spring-reflow-item')!

    act(() => {
      rect = { left: 96, top: 64, width: 644, height: 220 }
      rerender(
        <SpringReflow layoutDependency="collapsed">
          <div>Panel</div>
        </SpringReflow>,
      )
      vi.advanceTimersByTime(20)
    })

    expect(el.style.transform).toContain('translate3d(')
    rectSpy.mockRestore()
  })

  it('falls back to native border-radius on SmoothSurface during active window resize', () => {
    const { container } = render(
      <SmoothSurface radius={16} className="smooth-panel-surface">
        <span>surface</span>
      </SmoothSurface>,
    )
    const surface = container.querySelector<HTMLElement>('[data-slot="smooth-corners"]')!
    expect(surface).not.toBeNull()

    act(() => {
      window.innerWidth = 1020
      window.dispatchEvent(new Event('resize'))
    })
    expect(surface.style.borderRadius).toBe('16px')
    expect(surface.getAttribute('data-slot')).toBe('smooth-corners')

    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(surface.getAttribute('data-slot')).toBe('smooth-corners')
  })
})
