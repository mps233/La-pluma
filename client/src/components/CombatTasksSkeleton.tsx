import { Card } from './common/Card'
import { ModeControlSkeleton, Skeleton } from './common/Skeleton'
import SmoothPanel from './common/SmoothPanel'

export function CombatSkeleton() {
  return (
    <div className="app-stack-section workbench-skeleton" aria-hidden="true">
      <ModeControlSkeleton variant="combat" />
      <div className="combat-workspace-layout" data-combat-mode="copilot">
        <div className="combat-workspace-main">
          <div className="combat-mode-frame">
            <Card smoothCorners padding="none" className="combat-task-card combat-command-card combat-task-skeleton">
              <div className="combat-task-heading combat-command-bar flex flex-col gap-3 lg:flex-row lg:items-center">
                <div className="flex min-w-0 shrink-0 items-center gap-3">
                  <Skeleton variant="rect" className="h-9 w-9 shrink-0 rounded-xl" />
                  <div className="min-w-0 space-y-1.5">
                    <Skeleton variant="text" className="h-4 w-28" />
                    <Skeleton variant="text" className="h-2.5 w-36" />
                  </div>
                </div>
                <Skeleton variant="rect" className="h-11 min-w-0 flex-1 rounded-xl" />
                <Skeleton variant="rect" className="combat-task-run-button h-11 w-28 shrink-0 rounded-xl" />
              </div>
            </Card>

            <div className="combat-mode-panels">
              <div className="combat-rail-column">
                <SmoothPanel className="combat-queue-panel" surfaceClassName="combat-panel-surface">
                  <div className="combat-panel-heading">
                    <div className="flex items-center gap-2">
                      <Skeleton variant="rect" className="h-7 w-7 rounded-lg" />
                      <Skeleton variant="text" className="h-4 w-20" />
                    </div>
                  </div>
                  <div className="combat-job-list-section space-y-2.5">
                    {[1, 2, 3, 4, 5, 6].map(item => <Skeleton key={item} variant="rect" className="h-10 rounded-xl" />)}
                  </div>
                </SmoothPanel>
              </div>

              <div className="combat-workspace-column">
                <aside className="combat-info-column">
                  <SmoothPanel className="combat-info-panel" surfaceClassName="combat-info-surface">
                    <div className="combat-info-header">
                      <Skeleton variant="rect" className="h-7 w-7 rounded-lg" />
                      <Skeleton variant="text" className="h-4 w-20" />
                    </div>
                    <div className="combat-info-body">
                      <div className="combat-info-idle-metrics">
                        {[1, 2, 3, 4].map(item => <Skeleton key={item} variant="rect" className="h-12 rounded-xl" />)}
                      </div>
                    </div>
                  </SmoothPanel>
                </aside>

                <SmoothPanel className="combat-settings-panel" surfaceClassName="combat-panel-surface">
                  <div className="combat-panel-heading">
                    <div className="flex items-center gap-2">
                      <Skeleton variant="rect" className="h-7 w-7 rounded-lg" />
                      <Skeleton variant="text" className="h-4 w-20" />
                    </div>
                    <Skeleton variant="rect" className="h-5 w-20 rounded-full" />
                  </div>
                  <div className="combat-settings-body">
                    <div className="combat-settings-grid-3">
                      {[1, 2, 3, 4, 5, 6].map(item => <Skeleton key={item} variant="rect" className="h-11 rounded-xl" />)}
                    </div>
                    <div className="combat-settings-grid">
                      {[1, 2].map(item => <Skeleton key={item} variant="rect" className="h-11 rounded-xl" />)}
                    </div>
                    <div className="combat-settings-group">
                      <div className="combat-toggle-grid">
                        {[1, 2, 3, 4].map(item => <Skeleton key={item} variant="rect" className="h-12 rounded-xl" />)}
                      </div>
                    </div>
                  </div>
                </SmoothPanel>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
