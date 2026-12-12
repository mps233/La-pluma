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

  it('skips continuous rAF polling during drag and FLIPs on post-settle breakpoint jumps', async () => {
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
    await act(async () => {
      await Promise.resolve()
    })
    rectSpy.mockClear()
    expect(card.style.transform).toBe('')

    // Continuous active drag within the same breakpoint does ZERO getBoundingClientRect() polling.
    await act(async () => {
      rect = { left: 392, top: 100, width: 310, height: 180 }
      window.innerWidth = 1240
      window.dispatchEvent(new Event('resize'))
      vi.advanceTimersByTime(60)
      await Promise.resolve()
    })
    expect(rectSpy).not.toHaveBeenCalled()
    expect(card.style.transform).toBe('')

    // Discontinuous column jump (e.g. 4-col -> 2x2 wrap) triggers GPU translate3d spring FLIP on settle.
    await act(async () => {
      rect = { left: 20, top: 260, width: 420, height: 180 }
      window.innerWidth = 940
      window.dispatchEvent(new Event('resize'))
      vi.advanceTimersByTime(160)
      await Promise.resolve()
    })
    expect(card.style.transform).toContain('translate3d(')
    expect(card.dataset.springMoving).toBe('true')

    rectSpy.mockRestore()
  })

  it('triggers SpringReflow FLIP when layoutDependency changes', async () => {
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
    await act(async () => {
      await Promise.resolve()
    })

    rect = { left: 96, top: 64, width: 644, height: 220 }
    rerender(
      <SpringReflow layoutDependency="collapsed">
        <div>Panel</div>
      </SpringReflow>,
    )
    await act(async () => {
      await Promise.resolve()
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

  it('batches N simultaneous SpringCard breakpoint triggers into a single read-then-write pass', async () => {
    let shiftX = 0
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const idx = Number(this.getAttribute('data-idx') ?? '0')
      const left = idx * 120 + shiftX
      return {
        left,
        top: 40,
        width: 100,
        height: 80,
        right: left + 100,
        bottom: 120,
        x: left,
        y: 40,
        toJSON: () => ({}),
      }
    })

    const count = 10
    const renderCards = (dep: string) => (
      <div>
        {Array.from({ length: count }, (_, idx) => (
          <SpringCard key={idx} data-idx={String(idx)} layoutDependency={dep}>
            {idx}
          </SpringCard>
        ))}
      </div>
    )

    const { container, rerender } = render(renderCards('tier-a'))
    await act(async () => {
      await Promise.resolve()
    })
    rectSpy.mockClear()

    shiftX = 180
    rerender(renderCards('tier-b'))
    await act(async () => {
      await Promise.resolve()
    })

    // Strictly O(N): 1 batched read pass across 10 cards (10 reads, NOT 100 interleaved reads).
    expect(rectSpy).toHaveBeenCalledTimes(count)
    const items = container.querySelectorAll<HTMLElement>('.spring-reflow-item')
    expect(items).toHaveLength(count)
    for (const item of items) {
      expect(item.style.transform).toContain('translate3d(')
    }

    rectSpy.mockRestore()
  })

  it('avoids double-offsetting nested SpringCard children when their parent SpringReflow moves', async () => {
    let parentLeft = 400
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      left: parentLeft,
      top: 80,
      width: 300,
      height: 200,
      right: parentLeft + 300,
      bottom: 280,
      x: parentLeft,
      y: 80,
      toJSON: () => ({}),
    }))

    const renderNested = (dep: string) => (
      <SpringReflow className="outer-col" layoutDependency={dep}>
        <SpringCard className="inner-card" layoutDependency={dep}>
          Nested
        </SpringCard>
      </SpringReflow>
    )

    const { container, rerender } = render(renderNested('wide'))
    await act(async () => {
      await Promise.resolve()
    })

    parentLeft = 80
    rerender(renderNested('narrow'))
    await act(async () => {
      await Promise.resolve()
    })

    const outer = container.querySelector<HTMLElement>('.outer-col')!
    const inner = container.querySelector<HTMLElement>('.inner-card')!
    expect(outer.style.transform).toContain('translate3d(')
    expect(inner.style.transform).toBe('')

    rectSpy.mockRestore()
  })
})
