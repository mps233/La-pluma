import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

const FALLBACK = 'minmax(0, 1.2fr) minmax(0, 1fr)'
let cachedColumns: string | null = null

export function useDashboardFlowLayout(enabled = true) {
  const flowGridRef = useRef<HTMLDivElement | null>(null)
  const flowCardRef = useRef<HTMLDivElement | null>(null)
  const flowPreviewRef = useRef<HTMLDivElement | null>(null)
  const [columns, setColumns] = useState(() => cachedColumns ?? FALLBACK)

  useLayoutEffect(() => {
    if (!enabled) return
    const grid = flowGridRef.current, flowCard = flowCardRef.current, previewShell = flowPreviewRef.current
    const flowSurface = flowCard?.querySelector<HTMLElement>('.dashboard-flow-card') ?? flowCard
    if (!grid || !flowCard || !flowSurface || !previewShell) return

    const mq = window.matchMedia('(min-width: 960px)')
    let frameId = 0
    const applyCols = (v: string, persist = false) => {
      if (persist) cachedColumns = v
      grid.style.setProperty('--dashboard-flow-columns', v)
      setColumns(cur => cur === v ? cur : v)
    }

    const measure = () => {
      if (!mq.matches) {
        applyCols(FALLBACK)
        return
      }
      const card = previewShell.querySelector<HTMLElement>('[data-dashboard-preview-card]')
      const frame = previewShell.querySelector<HTMLElement>('[data-dashboard-preview-frame]')
      if (!card || !frame) { applyCols(FALLBACK); return }

      const gR = grid.getBoundingClientRect(), fR = flowSurface.getBoundingClientRect()
      const cR = card.getBoundingClientRect(), frR = frame.getBoundingClientRect()
      if (gR.width <= 0 || fR.height <= 0 || cR.width <= 0 || frR.width <= 0) return

      const gap = Number.parseFloat(window.getComputedStyle(grid).columnGap) || 20
      // The frame is centered when the flow needs more height than a 16:9 preview.
      // Only the surrounding controls count towards the fixed preview height.
      const slot = previewShell.querySelector<HTMLElement>('.dashboard-preview-viewport') ?? frame
      const chromeH = Math.max(0, cR.height - slot.getBoundingClientRect().height)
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
      applyCols(`minmax(0, ${leftW}px) minmax(0, ${prevW}px)`, true)
    }

    const sync = () => {
      window.cancelAnimationFrame(frameId)
      frameId = window.requestAnimationFrame(measure)
    }

    const ro = new ResizeObserver(sync)
    for (const el of [grid, flowCard, flowSurface, previewShell, previewShell.querySelector<HTMLElement>('.dashboard-preview-viewport'), previewShell.querySelector<HTMLElement>('[data-dashboard-preview-card]'), previewShell.querySelector<HTMLElement>('[data-dashboard-preview-frame]')]) {
      if (el) ro.observe(el)
    }
    mq.addEventListener('change', sync)
    // Measure synchronously before first paint so skeleton & loaded states start at final columns.
    measure()
    return () => { window.cancelAnimationFrame(frameId); ro.disconnect(); mq.removeEventListener('change', sync) }
  }, [enabled])

  return { flowGridRef, flowCardRef, flowPreviewRef, flowGridStyle: { '--dashboard-flow-columns': columns } as CSSProperties }
}
