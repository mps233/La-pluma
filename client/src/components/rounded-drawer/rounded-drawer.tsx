// Adapted from Skywt2003/rounded-drawer (MIT License).
'use client'

import {
  createContext, useCallback, useContext, useLayoutEffect, useRef, useState,
  type ComponentPropsWithRef, type Ref, type RefObject,
} from 'react'
import { Drawer } from '@base-ui/react/drawer'
import { drawerPath } from './drawer-geometry'
import { useDrawerEnvironment } from './environment'
import { useDrawerMotion } from './use-drawer-motion'

type StatefulClass<State> = string | ((state: State) => string | undefined) | undefined

function withClass<State>(base: string, className: StatefulClass<State>): StatefulClass<State> {
  return typeof className === 'function'
    ? state => [base, className(state)].filter(Boolean).join(' ')
    : [base, className].filter(Boolean).join(' ')
}

function assignRefObject<ElementType extends HTMLElement>(
  refObject: RefObject<ElementType | null>,
  node: ElementType | null,
) {
  refObject.current = node
}

function useElementRef<ElementType extends HTMLElement>(ref: Ref<ElementType> | undefined) {
  const element = useRef<ElementType | null>(null)
  const register = useCallback((node: ElementType | null) => {
    element.current = node
    if (typeof ref === 'function') {
      const cleanup = ref(node)
      if (typeof cleanup === 'function') {
        return () => {
          element.current = null
          cleanup()
        }
      }
    } else if (ref) {
      assignRefObject(ref, node)
    }
  }, [ref])
  return [element, register] as const
}

interface RootContextValue {
  open: boolean
  modal: Drawer.Root.Props['modal']
  openRef: RefObject<boolean>
  actions: RefObject<Drawer.Root.Actions | null>
  springMotion: boolean
  hasSnapPoints: boolean
  screenAligned: boolean
  matchScreenCorners: boolean
  reopen: () => void
  springOpenComplete: () => void
}

const RootContext = createContext<RootContextValue | null>(null)

function useRoot() {
  const context = useContext(RootContext)
  if (!context) throw new Error('Rounded Drawer parts must be inside RoundedDrawer.')
  return context
}

export type RoundedDrawerProps<Payload = unknown> = Drawer.Root.Props<Payload>

export function RoundedDrawer<Payload = unknown>({
  open: controlledOpen, defaultOpen = false, onOpenChange, onOpenChangeComplete,
  actionsRef, handle, modal = true, swipeDirection = 'down', snapPoints, children, ...props
}: RoundedDrawerProps<Payload>) {
  const env = useDrawerEnvironment()
  const [internalOpen, setOpen] = useState(defaultOpen)
  const open = controlledOpen ?? internalOpen
  const openRef = useRef(open)
  const hasSnapPoints = Boolean(snapPoints?.length) && (swipeDirection === 'down' || swipeDirection === 'up')
  const springMotion = swipeDirection === 'down' && !hasSnapPoints
  const screenAligned = springMotion && Boolean(env?.underToolbar)
  const matchScreenCorners = screenAligned || (swipeDirection === 'down' && Boolean(env?.matchScreenCorners))
  const internalActions = useRef<Drawer.Root.Actions>(null)
  const actions = actionsRef ?? internalActions
  const [internalHandle] = useState(() => Drawer.createHandle<Payload>())
  const activeHandle = handle ?? internalHandle
  const lastTrigger = useRef<string | null>(null)
  const previousOpen = useRef(open)
  const closeRequested = useRef(false)
  const externalClose = useRef(false)
  const openCompleted = useRef(false)
  const completeRef = useRef(onOpenChangeComplete)

  useLayoutEffect(() => {
    openRef.current = open
    completeRef.current = onOpenChangeComplete
    if (!open) openCompleted.current = false
  })

  const reopen = useCallback(() => activeHandle.open(lastTrigger.current), [activeHandle])
  const springOpenComplete = useCallback(() => {
    if (openRef.current && !openCompleted.current) {
      openCompleted.current = true
      completeRef.current?.(true)
    }
  }, [])

  useLayoutEffect(() => {
    if (springMotion && previousOpen.current && !open && !closeRequested.current) {
      externalClose.current = true
      try {
        actions.current?.close()
      } finally {
        externalClose.current = false
      }
    }
    previousOpen.current = open
    closeRequested.current = false
  }, [open, actions, springMotion])

  function changeOpen(next: boolean, details: Drawer.Root.ChangeEventDetails) {
    if (!externalClose.current) onOpenChange?.(next, details)
    if (details.isCanceled) return
    if (next && details.trigger?.id) lastTrigger.current = details.trigger.id
    if (!next && springMotion) {
      details.preventUnmountOnClose()
      closeRequested.current = true
    }
    if (controlledOpen === undefined) setOpen(next)
  }

  return (
    <RootContext.Provider
      value={{
        open, modal, openRef, actions, springMotion, hasSnapPoints, screenAligned, matchScreenCorners, reopen, springOpenComplete,
      }}
    >
      <Drawer.Root
        {...props}
        handle={activeHandle}
        open={open}
        actionsRef={actions}
        modal={modal}
        swipeDirection={swipeDirection}
        snapPoints={snapPoints}
        onOpenChange={changeOpen}
        onOpenChangeComplete={next => {
          if (!springMotion || !next) onOpenChangeComplete?.(next)
        }}
      >
        {children}
      </Drawer.Root>
    </RootContext.Provider>
  )
}

export type RoundedDrawerCloseProps = Drawer.Close.Props

export function RoundedDrawerClose({ className, children, ...props }: RoundedDrawerCloseProps) {
  return (
    <Drawer.Close {...props} className={className}>
      {children}
    </Drawer.Close>
  )
}

export type RoundedDrawerPortalProps = Drawer.Portal.Props & React.RefAttributes<HTMLDivElement> & {
  statusBarTint?: boolean
}

export function RoundedDrawerPortal({
  children, className, keepMounted = true, statusBarTint = true, ...props
}: RoundedDrawerPortalProps) {
  const root = useRoot()
  return (
    <Drawer.Portal
      {...props}
      keepMounted={keepMounted}
      className={withClass(root.screenAligned ? 'rd-drawer-layer rd-screen-aligned' : 'rd-drawer-layer', className)}
    >
      {statusBarTint && <div className="rd-status-bar-tint" data-open={root.open ? '' : undefined} aria-hidden="true" />}
      {children}
    </Drawer.Portal>
  )
}

export type RoundedDrawerOverlayProps = ComponentPropsWithRef<typeof Drawer.Backdrop>

export function RoundedDrawerOverlay({ className, ...props }: RoundedDrawerOverlayProps) {
  const root = useRoot()
  return (
    <Drawer.Backdrop
      {...props}
      className={withClass(root.modal === true ? 'rd-scrim' : 'rd-scrim rd-nonmodal-scrim', className)}
    />
  )
}

export type RoundedDrawerViewportProps = ComponentPropsWithRef<typeof Drawer.Viewport>

export function RoundedDrawerViewport({ className, ...props }: RoundedDrawerViewportProps) {
  return <Drawer.Viewport {...props} className={withClass('rd-drawer-viewport', className)} />
}

export type RoundedDrawerPopupProps = ComponentPropsWithRef<typeof Drawer.Popup>

export function RoundedDrawerPopup({ children, className, ref, initialFocus, ...props }: RoundedDrawerPopupProps) {
  const root = useRoot()
  const env = useDrawerEnvironment()
  const [popup, register] = useElementRef(ref)
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const registerPopup = useCallback((node: HTMLDivElement | null) => {
    setElement(node)
    const cleanup = register(node)
    if (cleanup) {
      return () => {
        setElement(null)
        cleanup()
      }
    }
  }, [register])

  useDrawerMotion(
    root.springMotion ? element : null,
    root.open,
    root.reopen,
    root.actions,
    root.springOpenComplete,
  )

  const svgRef = useRef<SVGSVGElement | null>(null)
  const pathRef = useRef<SVGPathElement | null>(null)
  useLayoutEffect(() => {
    if (!element) return
    let lastW = -1
    let lastH = -1
    let lastPath = ''
    const refresh = () => {
      const width = element.offsetWidth
      const height = element.offsetHeight
      const measuredInset = parseFloat(getComputedStyle(element).getPropertyValue('--rd-inset'))
      const inset = Number.isFinite(measuredInset) ? measuredInset : 8
      const profile = env?.profile ?? ({ id: 'fallback', left: [0, 0, 0, 0], right: [0, 0, 0, 0] } as const)
      const path = drawerPath(width, height, profile, inset, env?.landscape ?? false, root.matchScreenCorners)
      if (width !== lastW || height !== lastH) {
        lastW = width
        lastH = height
        svgRef.current?.setAttribute('viewBox', `0 0 ${width} ${height}`)
      }
      if (path !== lastPath) {
        lastPath = path
        pathRef.current?.setAttribute('d', path)
      }
    }
    refresh()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(refresh)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, env, root.open, root.matchScreenCorners])

  return (
    <Drawer.Popup
      {...props}
      ref={registerPopup}
      initialFocus={initialFocus ?? popup}
      className={withClass('rd-drawer', className)}
      data-rd-native-motion={!root.springMotion ? '' : undefined}
      data-rd-snap-points={root.hasSnapPoints ? '' : undefined}
    >
      <svg ref={svgRef} className="rd-drawer-surface" aria-hidden="true" viewBox="0 0 0 0" preserveAspectRatio="none">
        <path ref={pathRef} d="" />
      </svg>
      {children}
    </Drawer.Popup>
  )
}

export interface RoundedDrawerContentProps extends RoundedDrawerPopupProps {
  portalProps?: RoundedDrawerPortalProps
  overlayProps?: RoundedDrawerOverlayProps
  viewportProps?: RoundedDrawerViewportProps
  showOverlay?: boolean
}

export function RoundedDrawerContent({
  portalProps, overlayProps, viewportProps, showOverlay = true, ...props
}: RoundedDrawerContentProps) {
  return (
    <RoundedDrawerPortal statusBarTint={showOverlay} {...portalProps}>
      {showOverlay && <RoundedDrawerOverlay {...overlayProps} />}
      <RoundedDrawerViewport {...viewportProps}>
        <RoundedDrawerPopup {...props} />
      </RoundedDrawerViewport>
    </RoundedDrawerPortal>
  )
}

export function RoundedDrawerTitle({ className, ...props }: ComponentPropsWithRef<typeof Drawer.Title>) {
  return <Drawer.Title {...props} className={withClass('rd-drawer-title', className)} />
}

export const RoundedDrawerDescription = Drawer.Description
export const RoundedDrawerBody = Drawer.Content
export const RoundedDrawerVirtualKeyboardProvider = Drawer.VirtualKeyboardProvider
