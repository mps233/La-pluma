import { Suspense, type ReactNode } from 'react'
import type { AppTab } from '@/state'
import { PAGE_SKELETONS } from './pageSkeletonMap'
import './skeleton.css'

export interface PageSkeletonSuspenseProps {
  pageId: AppTab
  children: ReactNode
  label?: string
}

/**
 * React `<Suspense>` wrapper that renders the matching card-aligned full-page
 * skeleton while a lazy workspace chunk loads.
 */
export function PageSkeletonSuspense({
  pageId,
  children,
  label = '正在加载工作区',
}: PageSkeletonSuspenseProps) {
  const PageSkeleton = PAGE_SKELETONS[pageId]
  return (
    <Suspense
      fallback={(
        <div className="skel-page-host" role="status" aria-busy="true" aria-label={label}>
          <PageSkeleton />
        </div>
      )}
    >
      {children}
    </Suspense>
  )
}
