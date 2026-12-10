// Adapted from Skywt2003/rounded-drawer (MIT License), bridged to framer-motion.
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { animate, motionValue } from 'framer-motion'
import type { Drawer } from '@base-ui/react/drawer'
import { drawerSpring, releaseVelocity, type SwipeSample } from './drawer-spring'

function translation(element: HTMLElement) {
  const transform = getComputedStyle(element).transform
  if (transform === 'none' || typeof DOMMatrixReadOnly === 'undefined') return 0
  return new DOMMatrixReadOnly(transform).m42
}

export function useDrawerMotion(
  popup: HTMLElement | null,
  open: boolean,
  reopen: () => void,
  actions: RefObject<Drawer.Root.Actions | null>,
  onOpenComplete: () => void,
) {
  const openRef = useRef(open)
  const syncRef = useRef<() => void>(() => {})

  useLayoutEffect(() => {
    if (!popup) return
    const element = popup
    const y = motionValue(0)
    const reducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : { matches: false }
    let initialized = false
    let target: number | undefined
    let openFrame: number | null = null
    let activeAnimation: ReturnType<typeof animate> | null = null
    let gesture: { id: number; touch: boolean; samples: SwipeSample[]; moveTime: number; release?: number } | null = null
    const render = (value: number) => element.style.setProperty('--drawer-motion-y', `${value}px`)
    const unsubscribe = y.on('change', render)
    const cancelOpenFrame = () => {
      if (openFrame !== null) {
        cancelAnimationFrame(openFrame)
        openFrame = null
      }
    }
    const closedY = () => {
      const left = parseFloat(getComputedStyle(element).left)
      const inset = Number.isFinite(left) ? left : 8
      return Math.max(element.offsetHeight + inset, 8)
    }

    function runAnimation(next: number, closing: boolean, velocity: number) {
      const complete = () => {
        if (closing && !openRef.current && !gesture && target === next) {
          actions.current?.unmount()
          element.style.removeProperty('--drawer-motion-y')
        } else if (!closing && openRef.current && !gesture && target === next) {
          onOpenComplete()
        }
      }
      activeAnimation?.stop()
      activeAnimation = animate(
        y,
        next,
        reducedMotion.matches
          ? { duration: 0.2, ease: 'easeOut', onComplete: complete }
          : { ...drawerSpring, velocity, onComplete: complete },
      )
    }

    function settle(velocity = y.getVelocity()) {
      if (element.hidden) {
        cancelOpenFrame()
        initialized = false
        target = undefined
        return
      }
      if (gesture) return
      const freshMount = !initialized
      if (freshMount) {
        const start = closedY()
        y.jump(start)
        render(start)
        initialized = true
      }
      const next = openRef.current ? 0 : closedY()
      if (target === next) return
      cancelOpenFrame()
      target = next
      const closing = !openRef.current
      if (freshMount && !closing && !reducedMotion.matches && typeof requestAnimationFrame === 'function') {
        openFrame = requestAnimationFrame(() => {
          openFrame = null
          if (element.hidden || gesture || !openRef.current || target !== next) return
          const start = closedY()
          y.jump(start)
          render(start)
          runAnimation(next, false, 0)
        })
        return
      }
      runAnimation(next, closing, velocity)
    }

    function start(event: PointerEvent | TouchEvent) {
      if (gesture || element.hidden || !element.contains(event.target as Node)) return
      if (openRef.current && event.target instanceof Element && event.target.closest('[data-base-ui-swipe-ignore]')) return
      const touch = 'touches' in event
      if (touch ? event.touches.length !== 1 : event.pointerType === 'touch' || event.button !== 0) return
      const id = touch ? event.changedTouches[0].identifier : event.pointerId
      const position = translation(element)
      y.jump(position)
      render(position)
      target = undefined
      gesture = { id, touch, moveTime: event.timeStamp, samples: [{ time: event.timeStamp, y: position }] }
      // Reopening a still-visible closing drawer lets Base UI take over the
      // same gesture from its current presentation position.
      if (!openRef.current) flushSync(reopen)
    }

    function matches(event: PointerEvent | TouchEvent) {
      if (!gesture) return false
      return 'changedTouches' in event
        ? gesture.touch && Array.from(event.changedTouches).some(touch => touch.identifier === gesture?.id)
        : !gesture.touch && event.pointerId === gesture.id
    }

    function sample(position: number) {
      if (!gesture) return
      const { moveTime, samples } = gesture
      if (samples.at(-1)?.time === moveTime) return
      samples.push({ time: moveTime, y: position })
      gesture.samples = samples.filter(s => moveTime - s.time <= 100)
    }

    function move(event: PointerEvent | TouchEvent) {
      if (!gesture || !matches(event)) return
      // The last move has already been processed by Base UI. Read its actual
      // position before the next input, including any boundary resistance.
      sample(translation(element))
      gesture.moveTime = event.timeStamp
    }

    function finishRelease() {
      if (gesture?.release === undefined || element.hasAttribute('data-swiping')) return
      const velocity = gesture.release
      gesture = null
      target = undefined
      settle(velocity)
    }

    function end(event: PointerEvent | TouchEvent) {
      if (!gesture || !matches(event)) return
      // Capture before Base UI restores its drag styles or changes open state.
      const position = translation(element)
      sample(position)
      gesture.release = event.type.endsWith('cancel') ? 0 : releaseVelocity(gesture.samples, event.timeStamp)
      y.jump(position)
      render(position)
      // Wait for Base UI to finish its swipe. The saved transform remains in
      // effect when Base UI removes its inline drag transform.
      queueMicrotask(finishRelease)
    }

    const options = { capture: true, passive: true }
    window.addEventListener('pointerdown', start, options)
    window.addEventListener('touchstart', start, options)
    window.addEventListener('pointermove', move, options)
    window.addEventListener('touchmove', move, options)
    window.addEventListener('pointerup', end, options)
    window.addEventListener('touchend', end, options)
    window.addEventListener('pointercancel', end, options)
    window.addEventListener('touchcancel', end, options)
    const observer = new MutationObserver(() => {
      finishRelease()
      settle()
    })
    observer.observe(element, { attributes: true, attributeFilter: ['hidden', 'data-swiping'] })
    syncRef.current = settle
    settle()
    return () => {
      observer.disconnect()
      window.removeEventListener('pointerdown', start, true)
      window.removeEventListener('touchstart', start, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('touchmove', move, true)
      window.removeEventListener('pointerup', end, true)
      window.removeEventListener('touchend', end, true)
      window.removeEventListener('pointercancel', end, true)
      window.removeEventListener('touchcancel', end, true)
      cancelOpenFrame()
      activeAnimation?.stop()
      activeAnimation = null
      y.stop()
      unsubscribe()
      element.style.removeProperty('--drawer-motion-y')
      syncRef.current = () => {}
    }
  }, [popup, reopen, actions, onOpenComplete])

  useLayoutEffect(() => {
    openRef.current = open
    syncRef.current()
  }, [open])
}
