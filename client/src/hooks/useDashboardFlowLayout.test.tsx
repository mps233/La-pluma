// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDashboardFlowLayout } from './useDashboardFlowLayout'

let resizeCallback: ResizeObserverCallback | null = null
let observedElements: Element[] = []
let flowHeight = 474
let desktop = true

const rect = (width: number, height: number): DOMRect => ({
  x: 0,
  y: 0,
  top: 0,
  right: width,
  bottom: height,
  left: 0,
  width,
  height,
  toJSON: () => ({}),
})

function Harness({ showFeedback, onRender }: { showFeedback: boolean; onRender?: () => void }) {
  onRender?.()
  const {
    flowGridRef,
    flowCardRef,
    flowPreviewRef,
    flowGridStyle,
  } = useDashboardFlowLayout()

  return (
    <div ref={flowGridRef} data-testid="grid" style={flowGridStyle}>
      <div ref={flowCardRef} data-testid="flow">
        {showFeedback && <div data-dashboard-flow-feedback />}
      </div>
      <div ref={flowPreviewRef}>
        <div data-dashboard-preview-card>
          <div data-dashboard-preview-frame />
        </div>
      </div>
    </div>
  )
}

describe('useDashboardFlowLayout', () => {
  beforeEach(() => {
    flowHeight = 474
    desktop = true
    resizeCallback = null
    observedElements = []

    vi.stubGlobal('matchMedia', () => ({
      get matches() { return desktop },
      media: '(min-width: 960px)',
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0)
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback
      }

      observe(el: Element) {
        observedElements.push(el)
      }
      disconnect() {}
      unobserve() {}
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('reserves space for the flow without limiting its height to the preview', async () => {
    render(<Harness showFeedback={false} />)
    const grid = screen.getByTestId('grid')
    const flow = screen.getByTestId('flow')
    const card = document.querySelector<HTMLElement>('[data-dashboard-preview-card]')!
    const frame = document.querySelector<HTMLElement>('[data-dashboard-preview-frame]')!
    let gridWidth = 821
    grid.style.columnGap = '9px'
    grid.getBoundingClientRect = () => rect(gridWidth, 394)
    flow.getBoundingClientRect = () => rect(456, 394)
    card.getBoundingClientRect = () => rect(356, 394)
    frame.getBoundingClientRect = () => rect(332, 187)

    const measure = async () => {
      await act(async () => resizeCallback?.([], {} as ResizeObserver))
      return grid.style.getPropertyValue('--dashboard-flow-columns')
    }
    expect(await measure()).toBe('minmax(0, 456px) minmax(0, 356px)')
    expect(grid.style.getPropertyValue('--dashboard-flow-max-height')).toBe('')

    // An expanded sidebar takes a larger share of a compact desktop.
    gridWidth = 720.5
    expect(await measure()).toBe('minmax(0, 391px) minmax(0, 320px)')
    desktop = false
    expect(await measure()).not.toContain('px')
    desktop = true
    gridWidth = 821
    expect(await measure()).toBe('minmax(0, 456px) minmax(0, 356px)')
  })

  it('ignores the empty space above and below a centered preview when widening', async () => {
    render(<Harness showFeedback={false} />)
    const grid = screen.getByTestId('grid')
    const card = document.querySelector<HTMLElement>('[data-dashboard-preview-card]')!
    const frame = document.querySelector<HTMLElement>('[data-dashboard-preview-frame]')!
    const slot = document.createElement('div')
    slot.className = 'dashboard-preview-viewport'
    card.append(slot)
    slot.append(frame)
    grid.getBoundingClientRect = () => rect(1400, 500)
    screen.getByTestId('flow').getBoundingClientRect = () => rect(456, 500)
    card.getBoundingClientRect = () => rect(356, 500)
    slot.getBoundingClientRect = () => rect(332, 360)
    frame.getBoundingClientRect = () => rect(332, 187)
    await act(async () => resizeCallback?.([], {} as ResizeObserver))
    expect(grid.style.getPropertyValue('--dashboard-flow-columns')).toBe('minmax(0, 716px) minmax(0, 664px)')
  })

  it('keeps the columns stable when transient feedback is removed', async () => {
    const { rerender } = render(<Harness showFeedback />)

    const grid = screen.getByTestId('grid')
    const flow = screen.getByTestId('flow')
    const feedback = document.querySelector<HTMLElement>('[data-dashboard-flow-feedback]')!
    const previewCard = document.querySelector<HTMLElement>('[data-dashboard-preview-card]')!
    const previewFrame = document.querySelector<HTMLElement>('[data-dashboard-preview-frame]')!

    grid.getBoundingClientRect = () => rect(1600, flowHeight)
    flow.getBoundingClientRect = () => rect(390, flowHeight)
    feedback.getBoundingClientRect = () => rect(390, 37)
    previewCard.getBoundingClientRect = () => rect(706, 437)
    previewFrame.getBoundingClientRect = () => rect(706, 397)

    await act(async () => resizeCallback?.([], {} as ResizeObserver))

    const stableColumns = 'minmax(0, 874px) minmax(0, 706px)'
    expect(grid.style.getPropertyValue('--dashboard-flow-columns')).toBe(stableColumns)

    flowHeight = 437
    rerender(<Harness showFeedback={false} />)
    await act(async () => resizeCallback?.([], {} as ResizeObserver))

    expect(grid.style.getPropertyValue('--dashboard-flow-columns')).toBe(stableColumns)
  })

  it('observes only grid and flowSurface and avoids per-pixel React re-renders', async () => {
    const onRender = vi.fn()
    render(<Harness showFeedback={false} onRender={onRender} />)
    expect(onRender).toHaveBeenCalledTimes(1)

    const grid = screen.getByTestId('grid')
    const flow = screen.getByTestId('flow')
    const card = document.querySelector<HTMLElement>('[data-dashboard-preview-card]')!
    const frame = document.querySelector<HTMLElement>('[data-dashboard-preview-frame]')!

    expect(observedElements).toEqual([grid, flow])
    expect(observedElements).not.toContain(card)
    expect(observedElements).not.toContain(frame)

    let gridWidth = 1000
    grid.style.columnGap = '20px'
    grid.getBoundingClientRect = () => rect(gridWidth, 420)
    flow.getBoundingClientRect = () => rect(500, 420)
    card.getBoundingClientRect = () => rect(420, 420)
    frame.getBoundingClientRect = () => rect(396, 223)

    const setPropSpy = vi.spyOn(grid.style, 'setProperty')

    await act(async () => resizeCallback?.([], {} as ResizeObserver))
    expect(setPropSpy).toHaveBeenCalledTimes(1)
    const initialCols = grid.style.getPropertyValue('--dashboard-flow-columns')

    // Sub-2px width jitter is ignored without mutating grid.style or re-rendering React.
    gridWidth = 1001
    await act(async () => resizeCallback?.([], {} as ResizeObserver))
    expect(setPropSpy).toHaveBeenCalledTimes(1)
    expect(grid.style.getPropertyValue('--dashboard-flow-columns')).toBe(initialCols)

    // >= 2px width change updates grid.style directly with zero React re-renders.
    gridWidth = 1080
    await act(async () => resizeCallback?.([], {} as ResizeObserver))
    expect(setPropSpy).toHaveBeenCalledTimes(2)
    expect(grid.style.getPropertyValue('--dashboard-flow-columns')).not.toBe(initialCols)
    expect(onRender).toHaveBeenCalledTimes(1)
  })
})
