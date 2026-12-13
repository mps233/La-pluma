import { useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react'

const FALLBACK = 'minmax(0, 1.2fr) minmax(0, 1fr)'
const COLUMN_CHANGE_THRESHOLD_PX = 2
let cachedColumns: string | null = null

export function useDashboardFlowLayout(enabled = true) {
  const flowGridRef = useRef<HTMLDivElement | null>(null)
  const flowCardRef = useRef<HTMLDivElement | null>(null)
  const flowPreviewRef = useRef<HTMLDivElement | null>(null)
  const flowGridStyle = useMemo<CSSProperties>(
    () => ({ '--dashboard-flow-columns': cachedColumns ?? FALLBACK } as CSSProperties),
    [],
  )

  useLayoutEffect(() => {
    if (!enabled) return
    const grid = flowGridRef.current
    const flowCard = flowCardRef.current
    const previewShell = flowPreviewRef.current
    const flowSurface = flowCard?.querySelector<HTMLElement>('.dashboard-flow-card') ?? flowCard
    if (!grid || !flowCard || !flowSurface || !previewShell) return

    const mq = window.matchMedia('(min-width: 960px)')
    let frameId = 0
    let scheduled = false
    let lastApplied: string | null = null
    let lastLeftW: number | null = null
    let lastPrevW: number | null = null

    const applyCols = (v: string, persist = false, nextLeftW: number | null = null, nextPrevW: number | null = null) => {
      if (
        nextLeftW !== null
        && nextPrevW !== null
        && lastLeftW !== null
        && lastPrevW !== null
        && Math.abs(nextLeftW - lastLeftW) < COLUMN_CHANGE_THRESHOLD_PX
        && Math.abs(nextPrevW - lastPrevW) < COLUMN_CHANGE_THRESHOLD_PX
      ) {
        return
      }
      if (lastApplied === v) return
      lastApplied = v
      lastLeftW = nextLeftW
      lastPrevW = nextPrevW
      if (persist) cachedColumns = v
      grid.style.setProperty('--dashboard-flow-columns', v)
    }

    const measure = () => {
      if (!mq.matches) {
        applyCols(FALLBACK)
        return
      }
      const card = previewShell.querySelector<HTMLElement>('[data-dashboard-preview-card]')
      const frame = previewShell.querySelector<HTMLElement>('[data-dashboard-preview-frame]')
      if (!card || !frame) {
        applyCols(FALLBACK)
        return
      }

      const gR = grid.getBoundingClientRect()
      const fR = flowSurface.getBoundingClientRect()
      const cR = card.getBoundingClientRect()
      const frR = frame.getBoundingClientRect()
      if (gR.width <= 0 || fR.height <= 0 || cR.width <= 0 || frR.width <= 0) return

      const gap = Number.parseFloat(window.getComputedStyle(grid).columnGap) || 20
      // The frame is centered when the flow needs more height than a 16:9 preview.
      // Only the surrounding controls (including the bottom nav chin) count towards fixed preview height.
      const slot = previewShell.querySelector<HTMLElement>('.dashboard-preview-viewport') ?? frame
      const navH = previewShell.querySelector<HTMLElement>('.dashboard-preview-nav-bar')?.getBoundingClientRect().height ?? 0
      const chromeH = Math.max(0, cR.height - Math.max(0, slot.getBoundingClientRect().height - navH))
      const chromeW = Math.max(0, cR.width - frR.width)
      const feedbackH = flowSurface.querySelector<HTMLElement>('[data-dashboard-flow-feedback]')?.getBoundingClientRect().height ?? 0
      const available = gR.width - gap
      const minPrev = Math.min(available * 0.46, gR.width < 1020 ? 320 : 360)
      const minLeft = Math.min(540, Math.max(456, available * 0.5))
      const maxPrev = Math.max(minPrev, available - minLeft)
      // Size the preview from the flow, never cap the natural height of the flow.
      const targetH = Math.max(165, fR.height - feedbackH - chromeH)
      const desiredW = targetH * (16 / 9) + chromeW
      const prevW = Math.round(Math.min(Math.max(desiredW, minPrev), maxPrev))
      const leftW = Math.max(0, Math.floor(available - prevW))
      applyCols(`minmax(0, ${leftW}px) minmax(0, ${prevW}px)`, true, leftW, prevW)
    }

    const sync = () => {
      if (scheduled) return
      scheduled = true
      frameId = window.requestAnimationFrame(() => {
        scheduled = false
        frameId = 0
        measure()
      })
    }

    const ro = new ResizeObserver(sync)
    // Observe only the outer grid and flow surface (never preview children whose widths
    // mutate when --dashboard-flow-columns updates) to prevent resize feedback loops.
    ro.observe(grid)
    if (flowSurface !== grid) ro.observe(flowSurface)

    mq.addEventListener('change', sync)
    // Measure synchronously before first paint so skeleton & loaded states start at final columns.
    measure()
    return () => {
      window.cancelAnimationFrame(frameId)
      scheduled = false
      frameId = 0
      ro.disconnect()
      mq.removeEventListener('change', sync)
    }
  }, [enabled])

  return { flowGridRef, flowCardRef, flowPreviewRef, flowGridStyle }
}
