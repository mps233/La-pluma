import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { createSpring, springFrom, type Spring } from '@/lib/spring'
import { useSwipePager, type SwipePagerCommit, type SwipePagerHandlers } from './useSwipePager'

const TRACK_SPRING = springFrom(0.36, 0.86)
const reducedMotion = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const stepOf = (track: HTMLElement) => (track.offsetWidth || window.innerWidth) + (Number.parseFloat(window.getComputedStyle(track).columnGap || '0') || 0)
const setTrackX = (track: HTMLElement, x: number) => { track.style.transition = 'none'; track.style.transform = `translate3d(${x}px, 0, 0)` }

export interface SwipeModeTrack<T extends HTMLElement = HTMLDivElement> {
  handlers: SwipePagerHandlers<T>; viewportRef: RefObject<HTMLDivElement | null>; trackRef: RefObject<HTMLDivElement | null>
  activeSlideRef: RefObject<HTMLElement | null>; viewportStyle: CSSProperties | undefined; isAnimating: () => boolean
}

export function useSwipeModeTrack<T extends HTMLElement = HTMLDivElement>(
  { count, index, onChange, extraIgnoreSelector }: { count: number; index: number; onChange: (index: number) => void; extraIgnoreSelector?: string },
): SwipeModeTrack<T> {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const activeSlideRef = useRef<HTMLElement | null>(null)
  const [activeSlideHeight, setActiveSlideHeight] = useState<number | undefined>(undefined)
  const springRef = useRef<Spring | null>(null)
  const trackXRef = useRef(0)
  const animatingRef = useRef(false)
  const initialSnapRef = useRef(true)
  const prevHeightIndexRef = useRef(index)

  const animateTrack = useCallback((to: number, immediate = false) => new Promise<void>((resolve) => {
    const track = trackRef.current
    if (!track) { resolve(); return }
    springRef.current?.stop()
    springRef.current = null
    if (immediate) { trackXRef.current = to; setTrackX(track, to); resolve(); return }

    let settled = false, timer = 0
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      if (springRef.current === spring) {
        trackXRef.current = to
        setTrackX(track, to)
        springRef.current.stop()
        springRef.current = null
      }
      resolve()
    }
    const spring = createSpring(trackXRef.current, TRACK_SPRING, (v, vel) => {
      trackXRef.current = v
      setTrackX(track, v)
      if (Math.abs(v - to) < 0.5 && Math.abs(vel) < 5) finish()
    })
    springRef.current = spring
    timer = window.setTimeout(finish, 900)
    spring.set(to)
  }), [])

  const onMove = useCallback((offsetX: number) => {
    const track = trackRef.current
    if (animatingRef.current || !track) return
    springRef.current?.stop()
    springRef.current = null
    const width = track.offsetWidth || window.innerWidth
    const resisted = ((index <= 0 && offsetX > 0) || (index >= count - 1 && offsetX < 0)) ? offsetX * 0.28 : offsetX
    trackXRef.current = -index * stepOf(track) + Math.max(-width, Math.min(width, resisted))
    setTrackX(track, trackXRef.current)
  }, [count, index])

  const onRelease = useCallback((commit: SwipePagerCommit | null) => {
    const track = trackRef.current
    if (animatingRef.current || !track) return
    const step = stepOf(track), rest = -index * step
    if (!commit) {
      if (Math.abs(trackXRef.current - rest) < 0.5) { trackXRef.current = rest; setTrackX(track, rest); return }
      animatingRef.current = true
      void animateTrack(rest).then(() => { animatingRef.current = false })
      return
    }
    const target = -commit.nextIndex * step
    if (!track.offsetWidth || reducedMotion()) { trackXRef.current = target; setTrackX(track, target); onChange(commit.nextIndex); return }
    animatingRef.current = true
    void animateTrack(target).then(() => { onChange(commit.nextIndex); animatingRef.current = false })
  }, [animateTrack, index, onChange])

  const handlers = useSwipePager<T>({ count, index, onChange, onMove, onRelease, extraIgnoreSelector })

  useLayoutEffect(() => {
    const slide = activeSlideRef.current
    const viewport = viewportRef.current
    if (!slide) return
    const indexChanged = prevHeightIndexRef.current !== index
    prevHeightIndexRef.current = index
    let timer: number | null = null
    const applyHeight = (h: number, animate: boolean) => {
      if (viewport) {
        if (animate && !reducedMotion()) {
          viewport.dataset.heightTransition = 'true'
          if (timer !== null) window.clearTimeout(timer)
          timer = window.setTimeout(() => { delete viewport.dataset.heightTransition }, 300)
        } else {
          delete viewport.dataset.heightTransition
        }
        if (h > 0) viewport.style.setProperty('--swipe-mode-height', `${h}px`)
      }
      setActiveSlideHeight(h)
    }
    applyHeight(slide.getBoundingClientRect().height, indexChanged)
    if (typeof ResizeObserver === 'undefined') {
      return () => { if (timer !== null) window.clearTimeout(timer) }
    }
    const obs = new ResizeObserver(() => {
      applyHeight(slide.getBoundingClientRect().height, false)
    })
    obs.observe(slide)
    return () => {
      obs.disconnect()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [index])

  useLayoutEffect(() => {
    const track = trackRef.current
    const step = track ? stepOf(track) : 0
    if (!track || !step) return
    const immediate = initialSnapRef.current || reducedMotion() || !track.offsetWidth
    initialSnapRef.current = false
    void animateTrack(-index * step, immediate)

    let observedWidth = track.offsetWidth
    const onResize = () => {
      const t = trackRef.current
      if (!t || t.offsetWidth === observedWidth) return
      observedWidth = t.offsetWidth
      const nextStep = stepOf(t)
      if (!nextStep) return
      springRef.current?.stop()
      springRef.current = null
      trackXRef.current = -index * nextStep
      setTrackX(t, trackXRef.current)
    }
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', onResize)
      return () => window.removeEventListener('resize', onResize)
    }
    const obs = new ResizeObserver(onResize)
    obs.observe(track)
    return () => obs.disconnect()
  }, [index, animateTrack])

  const isAnimating = useCallback(() => animatingRef.current, [])
  return {
    handlers, viewportRef, trackRef, activeSlideRef, isAnimating,
    viewportStyle: activeSlideHeight ? ({ '--swipe-mode-height': `${activeSlideHeight}px` } as CSSProperties) : undefined,
  }
}
