import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type HTMLAttributes,
  type RefObject,
} from 'react'
import {
  getServerWindowResizeSnapshot,
  getWindowResizeSnapshot,
  subscribeWindowResizing,
} from '@/lib/spring'

// Keep in sync with --app-continuous-radius (1rem) in ios-theme.css.
const IOS_CONTINUOUS_RADIUS = 16
const IOS_CONTINUOUS_SMOOTHING = 0.8

type LisseModule = typeof import('@lisse/react')

let cachedLisse: LisseModule | null = null
let lisseLoadPromise: Promise<LisseModule | null> | null = null
let nativeSquircleCache: boolean | null = null

function supportsNativeSquircle(): boolean {
  if (nativeSquircleCache !== null) return nativeSquircleCache
  nativeSquircleCache =
    typeof CSS !== 'undefined'
    && typeof CSS.supports === 'function'
    && CSS.supports('corner-shape', 'squircle')
  return nativeSquircleCache
}

function loadLisse(): Promise<LisseModule | null> {
  if (cachedLisse) return Promise.resolve(cachedLisse)
  if (!lisseLoadPromise) {
    lisseLoadPromise = import('@lisse/react')
      .then((module) => {
        cachedLisse = module
        return module
      })
      .catch(() => null)
  }
  return lisseLoadPromise
}

interface SmoothSurfaceProps extends HTMLAttributes<HTMLDivElement> {
  radius?: number
  smoothing?: number
}

/**
 * The smooth-corner engine is a first-paint dependency for every Card. Load it
 * after mount and keep a plain CSS radius as the fallback, so the entry chunk
 * does not carry the squircle library. During active window resizing we unmount
 * this effect so `@lisse/core` does not recalculate pixel-baked `clip-path: path(...)`
 * strings on every drag frame; native CSS `border-radius` renders at 120fps and
 * the squircle path is recomputed once resize settles.
 */
function SmoothCornersEffect({
  lisse,
  targetRef,
  radius,
  smoothing,
}: {
  lisse: LisseModule
  targetRef: RefObject<HTMLDivElement | null>
  radius: number
  smoothing: number
}) {
  lisse.useSmoothCorners(targetRef, { radius, smoothing }, { autoEffects: false })

  // `@lisse/react` removes `data-slot` when its cleanup runs; keep the slot
  // attribute intact across live-resize pause/resume cycles.
  useLayoutEffect(() => {
    const el = targetRef.current
    return () => {
      if (el && el.getAttribute('data-slot') !== 'smooth-corners') {
        el.setAttribute('data-slot', 'smooth-corners')
      }
    }
  }, [targetRef])

  return null
}

export default function SmoothSurface({
  children,
  radius = IOS_CONTINUOUS_RADIUS,
  smoothing = IOS_CONTINUOUS_SMOOTHING,
  style,
  ...props
}: SmoothSurfaceProps) {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const nativeSquircle = supportsNativeSquircle()
  const [lisse, setLisse] = useState<LisseModule | null>(() => (nativeSquircle ? null : cachedLisse))
  const isResizing = useSyncExternalStore(
    subscribeWindowResizing,
    getWindowResizeSnapshot,
    getServerWindowResizeSnapshot,
  )

  useEffect(() => {
    if (nativeSquircle || lisse) return
    let cancelled = false
    void loadLisse().then((module) => {
      if (!cancelled && module) setLisse(module)
    })
    return () => {
      cancelled = true
    }
  }, [nativeSquircle, lisse])

  const useLisseNow = !nativeSquircle && Boolean(lisse) && !isResizing
  const resolvedStyle: CSSProperties | undefined = nativeSquircle
    ? ({ borderRadius: radius, cornerShape: 'squircle', ...style } as CSSProperties)
    : useLisseNow
      ? style
      : { borderRadius: radius, ...style }

  return (
    <div
      ref={surfaceRef}
      {...props}
      data-slot="smooth-corners"
      style={resolvedStyle}
    >
      {children}
      {useLisseNow && lisse && (
        <SmoothCornersEffect
          lisse={lisse}
          targetRef={surfaceRef}
          radius={radius}
          smoothing={smoothing}
        />
      )}
    </div>
  )
}
