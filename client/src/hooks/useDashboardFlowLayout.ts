import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

const FALLBACK = 'minmax(0, 1.7fr) minmax(0, 1fr)'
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

    const mq = window.matchMedia('(min-width: 1280px)')
    let frameId = 0
    const applyCols = (v: string, persist = false) => {
      if (persist) cachedColumns = v
      grid.style.setProperty('--dashboard-flow-columns', v)
      setColumns(cur => cur === v ? cur : v)
    }

    const measure = () => {
      if (!mq.matches) {
        grid.style.removeProperty('--dashboard-flow-max-height')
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
      const chromeH = Math.max(0, (frR.top - cR.top) + (cR.bottom - frR.bottom))
      const chromeW = Math.max(0, cR.width - frR.width)
      const feedbackH = flowSurface.querySelector<HTMLElement>('[data-dashboard-flow-feedback]')?.getBoundingClientRect().height ?? 0
      const minLeft = Math.min(540, Math.max(400, gR.width * 0.36))
      const maxPrev = Math.max(360, gR.width - gap - minLeft)
      // Cap the top row height so the emulator preview frame stays strictly 16:9
      // even on tall/narrower windows instead of stretching into a square.
      const max16by9Height = Math.round(Math.max(180, (maxPrev - chromeW) * (9 / 16)) + chromeH + feedbackH)
      grid.style.setProperty('--dashboard-flow-max-height', `${max16by9Height}px`)
      const effectiveRowH = Math.min(fR.height, max16by9Height)
      const targetH = Math.max(180, Math.max(0, effectiveRowH - feedbackH) - chromeH)
      const desiredW = targetH * (16 / 9) + chromeW
      const prevW = Math.round(Math.min(Math.max(desiredW, 360), maxPrev))
      const leftW = Math.max(0, Math.round(gR.width - gap - prevW))
      applyCols(`minmax(0, ${leftW}px) minmax(0, ${prevW}px)`, true)
    }

    const sync = () => {
      window.cancelAnimationFrame(frameId)
      frameId = window.requestAnimationFrame(measure)
    }

    const ro = new ResizeObserver(sync)
    for (const el of [grid, flowCard, flowSurface, previewShell, previewShell.querySelector<HTMLElement>('[data-dashboard-preview-card]'), previewShell.querySelector<HTMLElement>('[data-dashboard-preview-frame]')]) {
      if (el) ro.observe(el)
    }
    mq.addEventListener('change', sync)
    // Measure synchronously before first paint so skeleton & loaded states start at final columns.
    measure()
    return () => { window.cancelAnimationFrame(frameId); ro.disconnect(); mq.removeEventListener('change', sync) }
  }, [enabled])

  return { flowGridRef, flowCardRef, flowPreviewRef, flowGridStyle: { '--dashboard-flow-columns': columns } as CSSProperties }
}
