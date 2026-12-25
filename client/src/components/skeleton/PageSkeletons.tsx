import { Card } from '@/components/common/Card'
import SmoothPanel from '@/components/common/SmoothPanel'
import { useDashboardStore } from '@/state'
import { SkelBar, SkelBlock, SkelCircle, SkelPill } from './SkeletonPrimitives'
import {
  AutomationEditorSkeleton,
  AutomationSequenceSkeleton,
  DeviceTelemetryStripSkeleton,
  TrainingCatalogSkeleton,
} from './SectionSkeletons'

function PageHeaderSkeleton() {
  return (
    <div className="app-page-header" aria-hidden="true">
      <div className="app-page-heading">
        <SkelCircle size="2.25rem" />
        <div className="flex min-w-0 flex-col gap-1.5">
          <SkelBar width="7.5rem" height="1.25rem" />
          <SkelBar width="12rem" height="0.75rem" className="app-page-subtitle" />
        </div>
      </div>
      <div className="app-page-actions">
        <SkelPill width="6.5rem" height="2rem" />
      </div>
    </div>
  )
}

function CardHeaderSkeleton({ titleWidth = '6.5rem', withAction = true }: { titleWidth?: string; withAction?: boolean }) {
  return (
    <div className="skel-card-header-row">
      <div className="skel-card-header-left">
        <SkelCircle size="1.75rem" />
        <div className="flex flex-col gap-1.5">
          <SkelBar width={titleWidth} height="0.875rem" />
          <SkelBar width="9rem" height="0.6875rem" />
        </div>
      </div>
      {withAction && <SkelPill width="4.5rem" height="1.75rem" />}
    </div>
  )
}

export function DashboardPageSkeleton() {
  return (
    <div className="app-page dashboard-page" data-page="dashboard" aria-hidden="true">
      <div className="app-stack-section">
        <PageHeaderSkeleton />
        <div className="dashboard-bento-main">
          <div className="dashboard-flow-layout">
            <div className="dashboard-flow-glow-shell min-w-0">
              <div className="dashboard-flow-card dashboard-flow-bento">
                <div className="dashboard-bento-top-row">
                  <Card smoothCorners padding="none" className="dashboard-bento-tile dashboard-bento-hero-tile dashboard-bento-sanity-tile">
                    <div className="dashboard-bento-hero-content">
                      <div className="dashboard-bento-hero-top">
                        <div className="flex items-center gap-2.5">
                          <SkelCircle size="2.25rem" />
                          <div className="flex flex-col gap-1.5">
                            <SkelBar width="5.5rem" height="0.875rem" />
                            <SkelBar width="3.75rem" height="0.625rem" />
                          </div>
                        </div>
                      </div>
                      <div className="dashboard-bento-hero-body">
                        <SkelBar width="6.5rem" height="2rem" />
                      </div>
                    </div>
                  </Card>
                  <Card smoothCorners padding="none" className="dashboard-bento-tile dashboard-bento-hero-tile dashboard-bento-status-tile">
                    <div className="dashboard-bento-hero-content">
                      <div className="dashboard-bento-hero-top">
                        <SkelBar width="3.75rem" height="0.75rem" />
                        <SkelPill width="3.25rem" height="1.375rem" />
                      </div>
                      <div className="dashboard-bento-status-body">
                        <SkelBar width="65%" height="1.375rem" />
                        <SkelBar width="50%" height="0.75rem" />
                      </div>
                    </div>
                  </Card>
                </div>
                <div className="dashboard-bento-bottom-row">
                  <Card smoothCorners padding="none" className="dashboard-bento-tile dashboard-bento-activity-tile">
                    <div className="dashboard-bento-tile-inner">
                      <SkelBar width="5rem" height="0.75rem" />
                      <SkelBar width="78%" height="1.125rem" />
                      <SkelPill width="100%" height="2.25rem" />
                    </div>
                  </Card>
                  <Card smoothCorners padding="none" className="dashboard-bento-tile dashboard-bento-launch-tile">
                    <div className="dashboard-bento-tile-inner">
                      <div className="flex items-center gap-1.5">
                        <SkelPill width="2.75rem" height="1.375rem" />
                        <SkelPill width="2.75rem" height="1.375rem" />
                        <SkelPill width="2.75rem" height="1.375rem" />
                      </div>
                      <SkelPill width="100%" height="2.25rem" />
                    </div>
                  </Card>
                </div>
              </div>
            </div>

            <div className="dashboard-flow-preview-slot min-w-0">
              <Card smoothCorners padding="none" className="dashboard-preview-card">
                <CardHeaderSkeleton titleWidth="6rem" />
                <div className="skel-card-body">
                  <SkelBlock width="100%" height="100%" radius="lg" className="aspect-video min-h-[11rem]" />
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <SkelPill width="9rem" height="2.25rem" />
                    <SkelPill width="6.25rem" height="2.25rem" />
                  </div>
                </div>
              </Card>
            </div>
          </div>

          <div className="dashboard-device-slot">
            <DeviceTelemetryStripSkeleton />
          </div>
        </div>

        <div className="dashboard-summary-grid">
          {[0, 1].map(idx => (
            <Card key={idx} smoothCorners padding="none" className="dashboard-summary-card">
              <CardHeaderSkeleton titleWidth="6.25rem" />
              <div className="dashboard-summary-body">
                <div className="dashboard-summary-statline">
                  <div className="dashboard-summary-stat-col flex flex-col gap-1.5">
                    <SkelBar width="3rem" height="1.75rem" />
                    <SkelBar width="3.5rem" height="0.6875rem" />
                  </div>
                  <div className="flex min-w-0 flex-col gap-2">
                    <SkelBar width="84%" height="0.8125rem" />
                    <SkelBar width="62%" height="0.75rem" />
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  )
}

export function AutomationPageSkeleton() {
  const cachedActivity = useDashboardStore.getState().activitySummary
  const hasCachedActivity = Boolean(cachedActivity.available && cachedActivity.code)
  return (
    <div className="app-page ios-workspace-page" data-automation-tasks="" aria-hidden="true">
      <div className="app-stack-section">
        <PageHeaderSkeleton />
        <div className="automation-workspace-grid">
          <div className="automation-sequence-column">
            <SmoothPanel className="automation-sequence-panel" surfaceClassName="automation-sequence-surface">
              <div className="automation-flow-header">
                <div className="min-w-0">
                  <h3>
                    <SkelCircle size="1.05rem" />
                    <SkelBar width="4.5rem" height="0.9375rem" />
                  </h3>
                  {hasCachedActivity && (
                    <p className="automation-flow-meta">
                      <SkelBar width="7.5rem" height="0.75rem" />
                    </p>
                  )}
                </div>
                <SkelPill width="2.875rem" height="1.625rem" />
              </div>
              <AutomationSequenceSkeleton />
              <div className="automation-sequence-footer">
                <div className="automation-sequence-actions">
                  <SkelPill width="100%" height="2.75rem" />
                  <SkelPill width="100%" height="2.75rem" />
                </div>
              </div>
            </SmoothPanel>
            <SmoothPanel className="automation-recent-panel" surfaceClassName="automation-recent-surface">
              <div className="automation-recent-empty">
                <SkelBar width="6.5rem" height="0.8125rem" />
              </div>
            </SmoothPanel>
          </div>

          <div className="automation-editor-column">
            <SmoothPanel className="automation-editor-panel">
              <div className="automation-editor-heading">
                <h3>
                  <SkelCircle size="1rem" />
                  <SkelBar width="4.5rem" height="0.9375rem" />
                </h3>
                <SkelPill width="1.875rem" height="1.75rem" />
              </div>
              <AutomationEditorSkeleton />
            </SmoothPanel>
          </div>

          <div className="automation-support-column">
            <div className="automation-schedule-column">
              <SmoothPanel className="automation-schedule-panel">
                <div className="automation-schedule-heading">
                  <h3>
                    <SkelCircle size="1rem" />
                    <SkelBar width="4.5rem" height="0.9375rem" />
                  </h3>
                  <SkelPill width="2.75rem" height="1.5rem" />
                </div>
                <div className="skel-card-body">
                  <SkelBlock width="100%" height="2.75rem" radius="md" />
                  <SkelBar width="64%" height="0.75rem" />
                </div>
              </SmoothPanel>
            </div>
            <div className="automation-notification-column">
              <SmoothPanel className="automation-notification-card">
                <div className="automation-notification-panel">
                  <div className="automation-notification-heading">
                    <SkelBar width="4.5rem" height="0.9375rem" />
                    <SkelPill width="2.75rem" height="1.5rem" />
                  </div>
                  <div className="skel-card-body">
                    <SkelBar width="78%" height="0.8125rem" />
                    <SkelBar width="56%" height="0.75rem" />
                  </div>
                </div>
              </SmoothPanel>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function CombatPageSkeleton() {
  return (
    <div className="app-page combat-page ios-workspace-page" data-workbench-tasks="" aria-hidden="true">
      <div className="app-stack-section">
        <PageHeaderSkeleton />
        <div className="combat-mode-shell">
          <SkelPill width="15rem" height="2.75rem" />
        </div>
        <div className="combat-workspace-layout flex min-h-0 flex-1 flex-col gap-[var(--app-space-section)]">
          <Card smoothCorners padding="none" className="combat-task-card combat-command-card">
            <div className="combat-command-bar flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <SkelCircle size="2rem" />
                <div className="flex flex-col gap-1.5">
                  <SkelBar width="8rem" height="0.9375rem" />
                  <SkelBar width="12rem" height="0.75rem" />
                </div>
              </div>
              <SkelPill width="7.5rem" height="2.5rem" />
            </div>
          </Card>

          <div className="combat-mode-panels grid w-full min-w-0 grid-cols-1 gap-[var(--app-space-section)] min-[960px]:grid-cols-[minmax(16rem,18.5rem)_minmax(0,1fr)] xl:grid-cols-[minmax(19rem,22rem)_minmax(0,1fr)] min-[1440px]:grid-cols-[minmax(21rem,24.5rem)_minmax(0,1fr)]">
            <SmoothPanel className="combat-queue-panel">
              <CardHeaderSkeleton titleWidth="6rem" />
              <div className="skel-card-body">
                <SkelBlock width="100%" height="2.75rem" radius="lg" />
                {[0, 1, 2, 3].map(idx => (
                  <div key={idx} className="skel-divider-row">
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <SkelBar width="66%" height="0.8125rem" />
                      <SkelBar width="44%" height="0.6875rem" />
                    </div>
                    <SkelPill width="3.5rem" height="1.5rem" />
                  </div>
                ))}
              </div>
            </SmoothPanel>

            <SmoothPanel className="combat-settings-panel">
              <CardHeaderSkeleton titleWidth="6.5rem" />
              <div className="skel-card-body">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[0, 1, 2, 3].map(idx => (
                    <SkelBlock key={idx} width="100%" height="3.75rem" radius="md" />
                  ))}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {[0, 1, 2, 3].map(idx => (
                    <SkelBlock key={idx} width="100%" height="2.75rem" radius="lg" />
                  ))}
                </div>
              </div>
            </SmoothPanel>
          </div>
        </div>
      </div>
    </div>
  )
}

export function RoguelikePageSkeleton() {
  return (
    <div className="app-page ios-workspace-page roguelike-page" data-workbench-tasks="" aria-hidden="true">
      <div className="app-stack-section">
        <PageHeaderSkeleton />
        <div className="roguelike-workspace-grid">
          <div className="roguelike-mode-area">
            <div className="roguelike-mode-shell">
              <SkelPill width="12rem" height="2.75rem" />
            </div>
          </div>
          <div className="roguelike-mode-pager flex min-h-0 w-full flex-1 flex-col">
            <div className="roguelike-mode-panels w-full">
              <SmoothPanel className="roguelike-panel roguelike-theme-panel" surfaceClassName="roguelike-panel-surface">
                <CardHeaderSkeleton titleWidth="5.5rem" />
                <div className="roguelike-panel-body space-y-3">
                  <div className="roguelike-theme-grid">
                    {[0, 1, 2, 3, 4, 5].map(idx => (
                      <SkelBlock key={idx} width="100%" height="3.25rem" radius="md" />
                    ))}
                  </div>
                  <SkelBlock width="100%" height="2.75rem" radius="lg" />
                </div>
                <div className="roguelike-panel-footer">
                  <SkelPill width="100%" height="2.75rem" />
                </div>
              </SmoothPanel>

              <SmoothPanel className="roguelike-panel roguelike-settings-panel" surfaceClassName="roguelike-panel-surface">
                <CardHeaderSkeleton titleWidth="6.5rem" />
                <div className="roguelike-panel-body space-y-3">
                  <div className="roguelike-field-grid">
                    {[0, 1, 2, 3, 4, 5].map(idx => (
                      <SkelBlock key={idx} width="100%" height="2.75rem" radius="lg" />
                    ))}
                  </div>
                  <SkelBlock width="100%" height="5.5rem" radius="md" />
                </div>
              </SmoothPanel>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function TrainingPageSkeleton() {
  return (
    <div className="app-page ios-workspace-page ios-borderless-cards" data-page="training" aria-hidden="true">
      <div className="app-stack-section">
        <PageHeaderSkeleton />
        <div className="training-mode-row">
          <div className="training-mode-shell">
            <SkelPill width="11.5rem" height="2.75rem" />
          </div>
        </div>
        <div className="training-workspace-grid grid grid-cols-1 items-start gap-[var(--app-space-section)] lg:grid-cols-[minmax(0,1fr)_minmax(17.5rem,21rem)] xl:grid-cols-[minmax(0,1fr)_minmax(21rem,25rem)]">
          <div className="training-operator-column">
            <Card smoothCorners padding="none" className="min-w-0">
              <CardHeaderSkeleton titleWidth="6.5rem" />
              <div className="skel-card-body">
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <SkelBlock width="100%" height="2.5rem" radius="lg" />
                  <SkelBlock width="100%" height="2.5rem" radius="lg" />
                  <SkelBlock width="100%" height="2.5rem" radius="lg" />
                </div>
                <TrainingCatalogSkeleton />
              </div>
            </Card>
          </div>

          <div className="training-queue-column">
            <Card smoothCorners padding="none" className="training-queue-card">
              <CardHeaderSkeleton titleWidth="5.5rem" />
              <div className="skel-card-body">
                {[0, 1, 2, 3].map(idx => (
                  <div key={idx} className="skel-divider-row">
                    <SkelCircle size="2.25rem" />
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <SkelBar width="60%" height="0.8125rem" />
                      <SkelBar width="40%" height="0.6875rem" />
                    </div>
                    <SkelPill width="3rem" height="1.5rem" />
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  )
}

export function ToolsPageSkeleton() {
  return (
    <div className="app-page ios-workspace-page ios-borderless-cards tools-page" data-page="tools" aria-hidden="true">
      <div className="app-stack-section">
        <PageHeaderSkeleton />
        <div className="tools-workspace-grid grid min-w-0 gap-[var(--app-space-section)] lg:grid-cols-[minmax(14rem,16.5rem)_minmax(0,1fr)] xl:grid-cols-[minmax(16.5rem,19.5rem)_minmax(0,1fr)] lg:items-start">
          <div className="tools-list-column">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
              {[0, 1, 2, 3].map(idx => (
                <Card key={idx} smoothCorners padding="none">
                  <div className="skel-card-body">
                    <div className="flex items-center gap-3">
                      <SkelCircle size="2rem" />
                      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <SkelBar width="64%" height="0.875rem" />
                        <SkelBar width="84%" height="0.6875rem" />
                      </div>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          </div>

          <Card smoothCorners padding="none" className="tools-detail-card min-w-0">
            <CardHeaderSkeleton titleWidth="7rem" />
            <div className="tools-detail-body skel-card-body">
              <div className="tools-pixel-layout grid gap-4">
                <SkelBlock width="100%" height="14rem" radius="lg" />
                <div className="flex flex-col gap-3">
                  <SkelBlock width="100%" height="2.75rem" radius="lg" />
                  <SkelBlock width="100%" height="2.75rem" radius="lg" />
                  <SkelPill width="7.5rem" height="2.5rem" />
                </div>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}

export function LogsPageSkeleton() {
  return (
    <div className="app-page log-viewer ios-workspace-page ios-borderless-cards" aria-hidden="true">
      <div className="app-stack-section">
        <PageHeaderSkeleton />
        <div className="log-controls-bar">
          <div className="log-mode-shell">
            <SkelPill width="10rem" height="2.75rem" />
          </div>
          <Card smoothCorners padding="none" className="log-toolbar-card">
            <div className="log-toolbar">
              <div className="log-toolbar-controls">
                <SkelPill width="6.5rem" height="2.25rem" />
                <SkelBlock width="100%" height="2.25rem" radius="lg" className="max-w-[14rem]" />
              </div>
              <div className="log-toolbar-actions">
                <SkelPill width="4.5rem" height="2.25rem" />
              </div>
            </div>
          </Card>
        </div>

        <div className="log-workspace-grid flex min-w-0 flex-col gap-[var(--app-space-section)]">
          <Card smoothCorners padding="none" className="log-card">
            <CardHeaderSkeleton titleWidth="6rem" />
            <div className="log-console-content flex flex-1 flex-col gap-2.5">
              {['78%', '64%', '88%', '54%', '72%', '60%'].map((w, idx) => (
                <div key={idx} className="flex items-center gap-3 py-1.5">
                  <SkelBar width="4.25rem" height="0.75rem" />
                  <SkelPill width="3rem" height="1.25rem" />
                  <SkelBar width={w} height="0.75rem" />
                </div>
              ))}
            </div>
          </Card>

          <Card smoothCorners padding="none" className="log-history-card">
            <CardHeaderSkeleton titleWidth="5.5rem" withAction={false} />
            <div className="skel-card-body">
              {[0, 1, 2, 3, 4].map(idx => (
                <div key={idx} className="skel-divider-row">
                  <SkelCircle size="1.75rem" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <SkelBar width="74%" height="0.75rem" />
                    <SkelBar width="48%" height="0.625rem" />
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}

export function StatisticsPageSkeleton() {
  return (
    <div className="app-page ios-workspace-page ios-borderless-cards data-statistics-page" aria-hidden="true">
      <div className="app-stack-section">
        <PageHeaderSkeleton />
        <div className="data-statistics-view-switcher data-statistics-mode-shell">
          <SkelPill width="15rem" height="2.75rem" />
        </div>

        <Card smoothCorners padding="none" className="data-statistics-task-card">
          <div className="data-statistics-task-content">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <SkelCircle size="2rem" />
                <div className="flex flex-col gap-1.5">
                  <SkelBar width="7rem" height="0.9375rem" />
                  <SkelBar width="11rem" height="0.75rem" />
                </div>
              </div>
              <SkelPill width="6rem" height="2.25rem" />
            </div>

            <div className="data-readout-grid grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="surface-soft flex flex-col gap-2 rounded-[var(--app-radius-md)] p-3.5">
                <SkelBar width="5rem" height="0.75rem" />
                <SkelBar width="6.5rem" height="1.75rem" />
                <SkelBlock width="100%" height="0.3125rem" radius="pill" />
              </div>
              <div className="surface-soft grid grid-cols-3 gap-3 rounded-[var(--app-radius-md)] p-3.5">
                {[0, 1, 2].map(idx => (
                  <div key={idx} className="flex flex-col gap-1.5">
                    <SkelBar width="3.5rem" height="0.6875rem" />
                    <SkelBar width="2.75rem" height="1.25rem" />
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5 sm:gap-3 lg:grid-cols-7">
              {Array.from({ length: 10 }, (_, idx) => (
                <div key={idx} className="skel-operator-tile">
                  <SkelBlock width="100%" height="4rem" radius="sm" />
                  <SkelBar width="70%" height="0.75rem" />
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}

export function ConfigPageSkeleton() {
  return (
    <div
      className="app-page app-stack-section ios-workspace-page ios-borderless-cards config-page"
      data-page="config"
      aria-hidden="true"
    >
      <PageHeaderSkeleton />
      <div className="config-sections-bar">
        <SkelPill width="15rem" height="2.75rem" />
      </div>
      <div className="config-workspace-grid grid min-w-0 gap-[var(--app-space-section)] lg:grid-cols-[minmax(0,1.12fr)_minmax(18rem,0.88fr)] xl:grid-cols-[minmax(0,1.2fr)_minmax(21rem,0.8fr)] lg:items-stretch">
        <div className="config-workspace-primary">
          <Card smoothCorners padding="none" className="config-editor-card">
            <CardHeaderSkeleton titleWidth="6.5rem" />
            <div className="skel-card-body">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {[0, 1, 2, 3].map(idx => (
                  <div key={idx} className="flex flex-col gap-2">
                    <SkelBar width="42%" height="0.75rem" />
                    <SkelBlock width="100%" height="2.75rem" radius="lg" />
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <SkelPill width="5.5rem" height="2.5rem" />
                <SkelPill width="6.5rem" height="2.5rem" />
              </div>
            </div>
          </Card>
        </div>

        <div className="config-workspace-secondary gap-[var(--app-space-section)]">
          <Card smoothCorners padding="none" className="config-discovery-card">
            <CardHeaderSkeleton titleWidth="6rem" />
            <div className="skel-card-body">
              {[0, 1, 2].map(idx => (
                <div key={idx} className="skel-divider-row">
                  <SkelCircle size="1.75rem" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <SkelBar width="64%" height="0.8125rem" />
                    <SkelBar width="46%" height="0.6875rem" />
                  </div>
                  <SkelPill width="3.5rem" height="1.5rem" />
                </div>
              ))}
            </div>
          </Card>

          <Card smoothCorners padding="none" className="config-onboarding-card">
            <CardHeaderSkeleton titleWidth="5.5rem" withAction={false} />
            <div className="skel-card-body">
              <SkelBar width="84%" height="0.8125rem" />
              <SkelPill width="6.5rem" height="2.25rem" />
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
