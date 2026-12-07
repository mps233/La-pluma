import { Card } from './common/Card'
import { CardHeaderSkeleton, GlassModeSkeleton, Skeleton } from './common/Skeleton'

export function ConfigSkeleton() {
  return (
    <>
      <div className="config-sections-bar" data-config-sections>
        <GlassModeSkeleton count={3} />
      </div>
      <div className="config-workspace-grid grid min-w-0 gap-[var(--app-space-section)] xl:grid-cols-[minmax(0,1.2fr)_minmax(21rem,0.8fr)] xl:items-stretch">
        <div className="config-workspace-primary app-stack-section min-w-0">
          <Card smoothCorners padding="none" className="config-editor-card">
            <CardHeaderSkeleton actionWidth="w-36" />
            <div className="app-card-content app-stack-card">
              <div className="grid gap-[var(--app-space-card)] md:grid-cols-2">
                {[1, 2, 3, 4, 5, 6].map(item => (
                  <div key={item} className="space-y-2">
                    <Skeleton variant="text" className="h-3 w-24" />
                    <Skeleton variant="rect" className="h-11 w-full rounded-xl" />
                    <Skeleton variant="text" className="h-2.5 w-48 max-w-full" />
                  </div>
                ))}
              </div>
              <div className="config-reconnect-row flex min-h-[3.5rem] items-center justify-between gap-4 border-t border-[var(--app-border)] pt-3">
                <div className="space-y-2">
                  <Skeleton variant="text" className="h-3 w-20" />
                  <Skeleton variant="text" className="h-2.5 w-36 max-w-full" />
                </div>
                <Skeleton variant="rect" className="h-7 w-12 rounded-full" />
              </div>
            </div>
          </Card>
        </div>
        <div className="config-workspace-secondary app-stack-section min-w-0">
          <Card smoothCorners padding="none" className="config-discovery-card">
            <CardHeaderSkeleton actionWidth="w-40" />
            <div className="app-card-content space-y-3">
              <Skeleton variant="text" className="h-3 w-52 max-w-full" />
              <Skeleton variant="rect" className="h-14 w-full rounded-xl" />
            </div>
          </Card>
          <Card smoothCorners padding="none" className="config-directory-card">
            <div className="app-card-content">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <Skeleton variant="rect" className="h-9 w-9 shrink-0 rounded-xl" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton variant="title" className="h-4 w-24" />
                    <Skeleton variant="text" className="h-3 w-56 max-w-full" />
                  </div>
                </div>
                <Skeleton variant="rect" className="h-9 w-24 rounded-xl" />
              </div>
            </div>
          </Card>
          <Card smoothCorners padding="none" className="config-onboarding-card">
            <div className="app-card-content">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <Skeleton variant="rect" className="h-9 w-9 shrink-0 rounded-xl" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton variant="title" className="h-4 w-20" />
                    <Skeleton variant="text" className="h-3 w-48 max-w-full" />
                  </div>
                </div>
                <Skeleton variant="rect" className="h-9 w-24 rounded-xl" />
              </div>
            </div>
          </Card>
        </div>
      </div>
    </>
  )
}

/**
 * Lazy route skeletons keep each workspace close to its final proportions.
 */
