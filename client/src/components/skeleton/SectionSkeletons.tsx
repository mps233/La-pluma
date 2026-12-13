import { Card } from '@/components/common/Card'
import SmoothPanel from '@/components/common/SmoothPanel'
import { SkelBar, SkelBlock, SkelCircle, SkelPill } from './SkeletonPrimitives'

export function DeviceTelemetryStripSkeleton() {
  return (
    <section className="dashboard-device-section" aria-hidden="true">
      <div className="dashboard-device-grid">
        {[0, 1, 2, 3].map(idx => (
          <SmoothPanel
            key={idx}
            cornerSize="compact"
            className="min-w-0 h-full"
            surfaceClassName="dashboard-device-card"
          >
            <div className="dashboard-device-head">
              <SkelCircle size="1.5rem" />
              <SkelBar width="3.75rem" height="0.75rem" />
              <SkelPill width="2.75rem" height="1.125rem" className="ml-auto" />
            </div>
            <div className="dashboard-device-body">
              <SkelBar width="4.5rem" height="1.5rem" />
              <SkelBar width="3.5rem" height="0.6875rem" />
            </div>
            <div className="dashboard-device-meter">
              <SkelBlock width="100%" height="0.3125rem" radius="pill" />
            </div>
          </SmoothPanel>
        ))}
      </div>
    </section>
  )
}

export function AutomationSequenceSkeleton() {
  const widths = ['62%', '74%', '56%', '68%', '52%'] as const
  return (
    <div className="automation-sequence-list" aria-hidden="true">
      {widths.map((w, idx) => (
        <div key={idx} className="automation-sequence-item">
          <SkelCircle size="1.125rem" />
          <div className="flex min-w-0 flex-col gap-1.5">
            <SkelBar width={w} height="0.8125rem" />
            <SkelBar width="42%" height="0.625rem" />
          </div>
          <SkelPill width="2.5rem" height="1.25rem" />
          <SkelPill width="2.5rem" height="1.375rem" />
        </div>
      ))}
    </div>
  )
}

export function AutomationEditorSkeleton() {
  return (
    <div className="automation-editor-content space-y-4" aria-hidden="true">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {[0, 1, 2, 3].map(idx => (
          <div key={idx} className="flex flex-col gap-2">
            <SkelBar width="40%" height="0.75rem" />
            <SkelBlock width="100%" height="2.75rem" radius="lg" />
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-[var(--app-border)] pt-3">
        <SkelBar width="44%" height="0.75rem" />
        <SkelPill width="5.5rem" height="2rem" />
      </div>
    </div>
  )
}

export function TrainingCatalogSkeleton() {
  return (
    <div
      className="training-operator-grid grid grid-cols-3 gap-2.5 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
      aria-hidden="true"
    >
      {Array.from({ length: 10 }, (_, idx) => (
        <div key={idx} className="skel-operator-tile">
          <SkelBlock width="100%" height="4.5rem" radius="sm" />
          <SkelBar width="72%" height="0.75rem" />
          <SkelBar width="48%" height="0.625rem" />
        </div>
      ))}
    </div>
  )
}

export function DropRecordsSkeleton() {
  return (
    <div className="drop-records-layout app-stack-section" aria-hidden="true">
      <Card smoothCorners padding="none" className="drop-records-summary-card">
        <div className="drop-records-summary-content flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <SkelCircle size="2rem" />
            <div className="flex flex-col gap-1.5">
              <SkelBar width="7rem" height="0.875rem" />
              <SkelBar width="10rem" height="0.6875rem" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <SkelPill width="4rem" height="2rem" />
            <SkelPill width="4rem" height="2rem" />
            <SkelPill width="4rem" height="2rem" />
          </div>
        </div>
      </Card>

      <div className="drop-records-panels-grid grid min-w-0 gap-[var(--app-space-section)] lg:grid-cols-[minmax(0,1.2fr)_minmax(16.5rem,0.85fr)] xl:grid-cols-[minmax(0,1.25fr)_minmax(20rem,0.85fr)] lg:items-stretch">
        <Card smoothCorners padding="none" className="drop-records-panel">
          <div className="drop-records-panel-content flex flex-1 flex-col gap-3">
            <div className="drop-records-panel-heading flex items-center justify-between">
              <SkelBar width="6.5rem" height="0.9375rem" />
              <SkelPill width="4.5rem" height="1.5rem" />
            </div>
            <SkelBlock width="100%" height="10.5rem" radius="md" className="drop-records-chart-canvas" />
            <div className="drop-records-item-grid grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map(idx => (
                <div key={idx} className="surface-soft flex items-center gap-2.5 rounded-[var(--app-radius-md)] p-2.5">
                  <SkelCircle size="2rem" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <SkelBar width="65%" height="0.75rem" />
                    <SkelBar width="42%" height="0.625rem" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Card>

        <Card smoothCorners padding="none" className="drop-records-panel">
          <div className="drop-records-panel-content flex flex-1 flex-col gap-3">
            <div className="drop-records-panel-heading flex items-center justify-between">
              <SkelBar width="5.5rem" height="0.9375rem" />
              <SkelPill width="3.5rem" height="1.5rem" />
            </div>
            {[0, 1, 2, 3].map(idx => (
              <div key={idx} className="skel-divider-row">
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <SkelBar width="58%" height="0.8125rem" />
                  <SkelBar width="80%" height="0.6875rem" />
                </div>
                <SkelPill width="3rem" height="1.375rem" />
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  )
}

export interface ConfigVersionSkeletonProps {
  variant?: 'core' | 'resource' | 'cli'
}

export function ConfigVersionSkeleton({ variant = 'core' }: ConfigVersionSkeletonProps) {
  const titleWidth = variant === 'resource' ? '6.5rem' : variant === 'cli' ? '5rem' : '5.75rem'
  return (
    <div className="flex flex-col gap-2.5 py-1" aria-hidden="true">
      <div className="flex items-center justify-between gap-2">
        <SkelBar width={titleWidth} height="0.8125rem" />
        <SkelPill width="4.25rem" height="1.375rem" />
      </div>
      <SkelBar width="74%" height="0.75rem" />
      <div className="flex items-center gap-2 pt-1">
        <SkelPill width="5.5rem" height="2.25rem" />
        <SkelPill width="5.5rem" height="2.25rem" />
      </div>
    </div>
  )
}

export function DesktopAppInfoSkeleton() {
  return (
    <div className="grid gap-2 text-sm sm:grid-cols-3" aria-hidden="true">
      {[0, 1, 2].map(idx => (
        <div
          key={idx}
          className="surface-soft flex min-h-[3.5rem] flex-col justify-center gap-1.5 rounded-[var(--app-radius-md)] px-3 py-2"
        >
          <SkelBar width="38%" height="0.6875rem" />
          <SkelBar width="68%" height="0.875rem" />
        </div>
      ))}
    </div>
  )
}
