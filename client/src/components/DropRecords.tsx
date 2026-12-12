import { lazy, Suspense, useState } from 'react'
import { Package as PackageIcon, RefreshCw, Target, TrendingUp } from '@/icons'
import { getItemIconUrl } from '../services/api'
import { useItemIconCacheVersion } from '../hooks/useItemIconCacheVersion'
import type { DropRecordsProps } from '@/types/components'
import { Button, Card, EmptyState, CjkText } from './common'
import { Skeleton } from './common/BoneyardSkeleton'
import { isBoneyardBuildMode } from '@/bones/snapshotConfig'
import { SpringCard, SpringLayoutGroup, SpringPresence, SpringReflow } from '@/components/motion'
import { keepNumberWithUnit } from '../utils/typography'
import StatisticsSummary from './StatisticsSummary'

const DropTrendChart = lazy(() => import('./DropTrendChart'))

function ErrorBanner({ title, description, onRetry }: { title: string; description: string; onRetry: () => void }) {
  return (
    <div className="form-error-surface flex flex-col items-start gap-4 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between" role="alert">
      <div className="min-w-0">
        <p className="font-semibold text-primary">{title}</p>
        <p className="mt-1 break-words text-sm leading-6 [overflow-wrap:anywhere] form-error-text">{description}</p>
      </div>
      <Button variant="secondary" size="sm" onClick={onRetry} className="w-full sm:w-auto" icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}>重新加载</Button>
    </div>
  )
}

const DROP_STATISTICS_FIXTURE: NonNullable<DropRecordsProps['dropStatistics']> = {
  total: { sanity: 540, battles: 30, medicine: 2, stone: 0 },
  items: {
    '固源岩': { count: 28 },
    '异铁': { count: 16 },
    '酮凝集': { count: 12 },
    '聚酸酯': { count: 10 },
    '糖': { count: 9 },
    '装置': { count: 6 },
  },
  stages: {
    '1-7': { battles: 18, sanity: 108, items: { '固源岩': 22 } },
    'HD-7': { battles: 12, sanity: 216, items: { '异铁': 16, '酮凝集': 12 } },
  },
  dateRange: { start: '2026-12-03', end: '2026-12-10', days: 7 },
}

export default function DropRecords({
  dropStatistics, dropDays, setDropDays, onRefresh, isLoading = false, error = null,
}: DropRecordsProps & { isLoading?: boolean; error?: string | null }) {
  useItemIconCacheVersion()
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({})
  const isBoneyardBuild = isBoneyardBuildMode()
  const isInitialLoading = isLoading && !dropStatistics && !error

  if (!isBoneyardBuild && error && !dropStatistics) {
    return <Card smoothCorners padding="none" className="drop-records-panel"><div className="drop-records-panel-content"><ErrorBanner title="掉落记录读取失败" description={error} onRetry={onRefresh} /></div></Card>
  }
  if (!isBoneyardBuild && !dropStatistics && !isInitialLoading) {
    return (
      <Card smoothCorners padding="none" className="drop-records-panel">
        <div className="drop-records-panel-content">
          <EmptyState
            className="py-12" icon={<TrendingUp className="h-8 w-8" strokeWidth={1.6} aria-hidden="true" />}
            title="暂无掉落记录" description="执行作战任务后会自动记录掉落数据"
            action={<Button variant="secondary" size="sm" onClick={onRefresh} icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}>重新加载</Button>}
          />
        </div>
      </Card>
    )
  }

  const renderRecords = (stats: NonNullable<DropRecordsProps['dropStatistics']>) => {
    const { total, items, stages, dateRange } = stats
    const sortedItems = Object.entries(items).sort((a, b) => b[1].count - a[1].count)
    const chartData = sortedItems.slice(0, 10).map(([name, item]) => ({ name, count: item.count }))
    const sortedStages = Object.entries(stages).sort((a, b) => b[1].battles - a[1].battles)
    const avgSanity = total.battles > 0 ? Math.round(total.sanity / total.battles) : null
    const dateRangeLabel = dateRange.start && dateRange.end ? `${dateRange.start} 至 ${dateRange.end}` : null

    return (
      <SpringLayoutGroup id="drop-records">
        <div className="drop-records-layout app-stack-section">
          <SpringPresence show={Boolean(error)} preset="collapse">
            {error && <ErrorBanner title="掉落记录刷新失败" description={error} onRetry={onRefresh} />}
          </SpringPresence>

          <Card smoothCorners padding="none" className="drop-records-summary-card">
            <div className="drop-records-summary-content">
              <div className="drop-records-summary-header">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-primary"><CjkText>掉落记录</CjkText></h2>
                  <p className="mt-1 text-sm leading-relaxed tabular-nums text-secondary">{keepNumberWithUnit(`统计最近 ${dropDays} 天`)}</p>
                </div>
                <div className="drop-records-summary-actions">
                  <div className="drop-records-period" role="group" aria-label="统计周期">
                    {[3, 7, 14, 30].map(days => (
                      <button
                        key={days} type="button" onClick={() => setDropDays(days)} aria-pressed={dropDays === days} aria-label={`统计最近 ${days} 天`}
                        className={`drop-records-period-button${dropDays === days ? ' is-selected' : ''}`}
                      >
                        {days}天
                      </button>
                    ))}
                  </div>
                  <Button variant="secondary" size="sm" loading={isLoading} loadingText="正在刷新..." onClick={onRefresh} className="w-full sm:w-auto" icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}>刷新</Button>
                </div>
              </div>

              <StatisticsSummary
                ariaLabel="掉落记录统计概览"
                reserveMeta
                primary={{
                  label: '总理智消耗',
                  value: total.sanity.toLocaleString(),
                  detail: avgSanity !== null ? keepNumberWithUnit(`平均每场 ${avgSanity.toLocaleString()} 理智`) : '本周期暂无战斗记录',
                }}
                stats={[
                  { label: '战斗次数', value: total.battles.toLocaleString(), unit: '次', muted: total.battles === 0 },
                  { label: '理智药', value: total.medicine.toLocaleString(), unit: '瓶', muted: total.medicine === 0 },
                  { label: '源石', value: total.stone.toLocaleString(), unit: '颗', muted: total.stone === 0 },
                ]}
                meta={dateRangeLabel ? [{ label: '统计范围', value: dateRangeLabel }] : undefined}
              />
            </div>
          </Card>

          <div className={`drop-records-panels-grid grid min-w-0 gap-[var(--app-space-section)] transition-opacity lg:grid-cols-[minmax(0,1.2fr)_minmax(16.5rem,0.85fr)] xl:grid-cols-[minmax(0,1.25fr)_minmax(20rem,0.85fr)] lg:items-stretch ${isLoading ? 'opacity-60' : ''}`}>
            <SpringReflow className="drop-records-panel-col min-w-0" layoutDependency={dropDays}>
              <Card smoothCorners padding="none" className="drop-records-panel">
                <div className="drop-records-panel-content">
                  <h3 className="drop-records-panel-heading mb-4 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-lg font-semibold text-primary">
                    <PackageIcon className="h-4 w-4 flex-none self-center text-tertiary" strokeWidth={1.9} aria-hidden="true" />
                    <span className="min-w-0"><CjkText>材料掉落统计</CjkText></span>
                    <span className="text-sm font-normal tabular-nums text-tertiary">共 {keepNumberWithUnit(`${sortedItems.length} 种`)}</span>
                  </h3>
                  <div className="drop-records-panel-scroll app-single-screen-scroll app-scroll-stable">
                    <SpringPresence show={sortedItems.length > 0} preset="fadeSlide">
                      <figure className="drop-records-chart" aria-labelledby="drop-records-chart-title">
                        <figcaption id="drop-records-chart-title" className="sr-only">材料掉落数量前 10 名</figcaption>
                        <Suspense fallback={<div className="drop-records-chart-canvas" aria-hidden="true" />}><DropTrendChart data={chartData} /></Suspense>
                      </figure>
                    </SpringPresence>
                    {sortedItems.length === 0 ? (
                      <EmptyState compact className="py-8" icon={<PackageIcon className="h-7 w-7" strokeWidth={1.6} aria-hidden="true" />} title="本周期没有材料掉落" description="切换统计周期或完成作战后再查看。" />
                    ) : (
                      <div className="drop-records-item-grid grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3">
                        {sortedItems.slice(0, 20).map(([itemName, itemData]) => (
                          <SpringCard key={itemName} layoutDependency={dropDays} className="drop-records-item-row flex min-w-0 items-center gap-3 p-2.5">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--app-surface-muted)]">
                              {itemData.iconId && !failedImages[itemName]
                                ? <img src={getItemIconUrl(itemData.iconId)} alt={itemName} width={40} height={40} decoding="async" className="maa-item-icon h-full w-full object-cover" onError={() => setFailedImages(p => ({ ...p, [itemName]: true }))} />
                                : <span role="img" aria-label={`${itemName}图标不可用`}><PackageIcon className="h-5 w-5 brand-text" aria-hidden="true" /></span>}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="break-words text-sm font-semibold text-primary [overflow-wrap:anywhere]" title={itemName}>{itemName}</div>
                              <div className="mt-0.5 text-xs font-medium tabular-nums text-secondary">×{itemData.count.toLocaleString()}</div>
                            </div>
                          </SpringCard>
                        ))}
                      </div>
                    )}
                    {sortedItems.length > 20 && <p className="mt-3 text-center text-xs text-tertiary">仅显示前 20{'\u00A0'}种材料</p>}
                  </div>
                </div>
              </Card>
            </SpringReflow>

            <SpringReflow className="drop-records-panel-col min-w-0" layoutDependency={dropDays}>
              <Card smoothCorners padding="none" className="drop-records-panel">
                <div className="drop-records-panel-content">
                  <h3 className="drop-records-panel-heading mb-4 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-lg font-semibold text-primary">
                    <Target className="h-4 w-4 flex-none self-center text-tertiary" strokeWidth={1.9} aria-hidden="true" />
                    <span className="min-w-0"><CjkText>关卡统计</CjkText></span>
                    <span className="text-sm font-normal tabular-nums text-tertiary">共 {keepNumberWithUnit(`${sortedStages.length} 个关卡`)}</span>
                  </h3>
                  <div className="drop-records-panel-scroll app-single-screen-scroll app-scroll-stable">
                    {sortedStages.length === 0 ? (
                      <EmptyState compact className="py-8" icon={<Target className="h-7 w-7" strokeWidth={1.6} aria-hidden="true" />} title="本周期没有关卡记录" description="切换统计周期或完成作战后再查看。" />
                    ) : (
                      <div className="drop-records-stage-list flex min-w-0 flex-col gap-3">
                        {sortedStages.map(([stageName, stageData]) => (
                          <div key={stageName} className="drop-records-stage-row min-w-0 p-3.5">
                            <div className="mb-2 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                              <span className="min-w-0 break-words text-sm font-semibold text-primary [overflow-wrap:anywhere]">{stageName}</span>
                              <span className="flex shrink-0 items-baseline gap-1.5 text-xs text-secondary">
                                <span className="tabular-nums">{keepNumberWithUnit(`${stageData.battles} 次`)}</span>
                                <span className="text-tertiary" aria-hidden="true">·</span>
                                <span className="tabular-nums text-tertiary">{keepNumberWithUnit(`${stageData.sanity} 理智`)}</span>
                              </span>
                            </div>
                            <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
                              {Object.entries(stageData.items).length === 0
                                ? <span className="text-sm text-tertiary">没有记录到掉落物</span>
                                : Object.entries(stageData.items).map(([itemName, count]) => (
                                  <span key={itemName} className="max-w-full break-words whitespace-normal text-xs tabular-nums text-secondary [overflow-wrap:anywhere]">{itemName} ×{count}</span>
                                ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            </SpringReflow>
          </div>
        </div>
      </SpringLayoutGroup>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col min-w-0">
      {isInitialLoading && <span role="status" className="sr-only">正在读取掉落记录...</span>}
      <Skeleton
        name="drop-records"
        loading={isInitialLoading}
        className="boneyard-fill"
        fixture={renderRecords(DROP_STATISTICS_FIXTURE)}
      >
        {dropStatistics ? renderRecords(dropStatistics) : null}
      </Skeleton>
    </div>
  )
}
