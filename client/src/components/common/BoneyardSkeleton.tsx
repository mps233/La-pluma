import { Suspense, useEffect, useMemo, useState } from 'react'
import { normalizeBone, type ResponsiveBones, type SkeletonResult } from 'boneyard-js'
import {
  BoneSuspense as BaseBoneSuspense,
  Skeleton as BaseSkeleton,
  type BoneSuspenseProps,
  type SkeletonProps,
} from 'boneyard-js/react'
import { BONEYARD_SNAPSHOT_CONFIG, isBoneyardBuildMode } from '@/bones/snapshotConfig'

interface CardFrame {
  x: number
  y: number
  w: number
  h: number
  r: number | string
  isPill: boolean
}

const boneModules = import.meta.glob<ResponsiveBones>('../../bones/*.bones.json', {
  eager: true,
  import: 'default',
})

const bonesByName = new Map<string, ResponsiveBones>()
for (const [path, data] of Object.entries(boneModules)) {
  const match = path.match(/\/([^/]+)\.bones\.json$/)
  if (match?.[1]) {
    bonesByName.set(match[1], data)
  }
}

function resolveBreakpointKey(bones: SkeletonResult | ResponsiveBones | undefined, width: number): number | null {
  if (!bones || width <= 0 || !('breakpoints' in bones)) return null
  const bps = Object.keys(bones.breakpoints).map(Number).sort((a, b) => a - b)
  if (bps.length === 0) return null
  return [...bps].reverse().find(bp => width >= bp) ?? bps[0]
}

function resolveBreakpoint(bones: SkeletonResult | ResponsiveBones | undefined, width: number): SkeletonResult | null {
  if (!bones || width <= 0) return null
  if (!('breakpoints' in bones)) return bones
  const key = resolveBreakpointKey(bones, width)
  return key !== null ? (bones.breakpoints[key] ?? null) : null
}

function extractCardFrames(snap: SkeletonResult | null): CardFrame[] {
  if (!snap) return []
  const width = snap.width || 1
  const containers = snap.bones
    .map(normalizeBone)
    .filter(bone => bone.c === true)
    .map(bone => ({
      x: bone.x,
      y: bone.y,
      w: bone.w,
      h: bone.h,
      r: bone.r,
      x1: (bone.x * width) / 100,
      y1: bone.y,
      x2: ((bone.x + bone.w) * width) / 100,
      y2: bone.y + bone.h,
      pxW: (bone.w * width) / 100,
    }))
    .filter(c => c.pxW >= 80 && c.h >= 36)

  const frames: CardFrame[] = []
  for (let i = 0; i < containers.length; i += 1) {
    const a = containers[i]
    const containedByOther = containers.some((b, j) => {
      if (i === j) return false
      const sameRect = Math.abs(b.x1 - a.x1) <= 2
        && Math.abs(b.y1 - a.y1) <= 2
        && Math.abs(b.x2 - a.x2) <= 2
        && Math.abs(b.y2 - a.y2) <= 2
      if (sameRect) return j < i
      return b.x1 <= a.x1 + 2 && b.y1 <= a.y1 + 2 && b.x2 >= a.x2 - 2 && b.y2 >= a.y2 - 2
    })
    if (!containedByOther) {
      frames.push({
        x: a.x,
        y: a.y,
        w: a.w,
        h: a.h,
        r: a.r,
        isPill: typeof a.r === 'number' && a.r >= 999,
      })
    }
  }
  return frames
}

export function Skeleton({
  name,
  loading,
  children,
  initialBones,
  select = 'viewport',
  snapshotConfig = BONEYARD_SNAPSHOT_CONFIG,
  className,
  ...rest
}: SkeletonProps) {
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 0))
  const [prevLoading, setPrevLoading] = useState(loading)
  const [fading, setFading] = useState(false)

  if (prevLoading !== loading) {
    setPrevLoading(loading)
    setFading(prevLoading && !loading)
    if (loading && typeof window !== 'undefined') {
      setViewportWidth(window.innerWidth)
    }
  }

  const isOverlayActive = loading || fading
  const effectiveBones = initialBones ?? (name ? bonesByName.get(name) : undefined)

  useEffect(() => {
    if (!isOverlayActive || typeof window === 'undefined') return
    let lastKey = resolveBreakpointKey(effectiveBones, window.innerWidth)
    const onResize = () => {
      const nextWidth = window.innerWidth
      const nextKey = resolveBreakpointKey(effectiveBones, nextWidth)
      if (nextKey !== lastKey) {
        lastKey = nextKey
        setViewportWidth(nextWidth)
      }
    }
    window.addEventListener('resize', onResize, { passive: true })
    return () => window.removeEventListener('resize', onResize)
  }, [isOverlayActive, effectiveBones])

  useEffect(() => {
    if (!fading) return
    const timer = window.setTimeout(() => setFading(false), 200)
    return () => window.clearTimeout(timer)
  }, [fading])

  const activeSnap = useMemo(
    () => (isOverlayActive ? resolveBreakpoint(effectiveBones, viewportWidth) : null),
    [isOverlayActive, effectiveBones, viewportWidth],
  )
  const cardFrames = useMemo(
    () => (isOverlayActive ? extractCardFrames(activeSnap) : []),
    [isOverlayActive, activeSnap],
  )

  if (isBoneyardBuildMode()) {
    return (
      <BaseSkeleton
        name={name}
        loading={loading}
        initialBones={initialBones}
        select={select}
        snapshotConfig={snapshotConfig}
        className={className}
        {...rest}
      >
        {children}
      </BaseSkeleton>
    )
  }

  const showCards = (loading || fading) && cardFrames.length > 0

  return (
    <div className={`boneyard-skeleton-host relative ${className ?? ''}`.trim()}>
      {showCards && (
        <div
          data-boneyard-cards="true"
          aria-hidden="true"
          className={`boneyard-cards-layer${fading ? ' is-fading' : ''}`}
        >
          {cardFrames.map((card, index) => (
            <div
              key={index}
              data-boneyard-card="true"
              className={`boneyard-card-frame${card.isPill ? ' is-pill' : ''}`}
              style={{
                left: `${card.x}%`,
                top: card.y,
                width: `${card.w}%`,
                height: card.h,
                borderRadius: typeof card.r === 'string' ? card.r : `${card.r}px`,
              }}
            />
          ))}
        </div>
      )}
      <BaseSkeleton
        name={name}
        loading={loading}
        initialBones={initialBones}
        select={select}
        snapshotConfig={snapshotConfig}
        {...rest}
      >
        {children}
      </BaseSkeleton>
    </div>
  )
}

export function BoneSuspense({
  children,
  name,
  initialBones,
  select = 'viewport',
  snapshotConfig = BONEYARD_SNAPSHOT_CONFIG,
  ...rest
}: BoneSuspenseProps) {
  if (isBoneyardBuildMode()) {
    return (
      <BaseBoneSuspense
        name={name}
        initialBones={initialBones}
        select={select}
        snapshotConfig={snapshotConfig}
        {...rest}
      >
        {children}
      </BaseBoneSuspense>
    )
  }

  return (
    <Suspense
      fallback={(
        <Skeleton
          loading
          name={name}
          initialBones={initialBones}
          select={select}
          snapshotConfig={snapshotConfig}
          {...rest}
        >
          {null}
        </Skeleton>
      )}
    >
      {children}
    </Suspense>
  )
}
