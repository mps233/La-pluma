import { lazy, Suspense, useMemo, useState } from 'react'
import { CalendarDays, Package as PackageIcon, RefreshCw, Target, TrendingUp, X } from '@/icons'
import { getItemIconUrl } from '../services/api'
import { useItemIconCacheVersion } from '../hooks/useItemIconCacheVersion'
import type { DropRecordsProps } from '@/types/components'
import { Button, Card, EmptyState, CjkText } from './common'
import { DropRecordsSkeleton, SkeletonGate } from '@/components/skeleton'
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

function heatToneClass(sanity: number, maxSanity: number): string {
  if (sanity <= 0 || maxSanity <= 0) return 'bg-[var(--app-surface-muted)] text-tertiary'
  const ratio = sanity / maxSanity
  if (ratio >= 0.75) return 'bg-[var(--app-accent)] text-[var(--la-white)]'
  if (ratio >= 0.45) return 'bg-[color-mix(in_srgb,var(--app-accent)_58%,var(--app-surface-muted))] text-[var(--la-white)]'
  if (ratio >= 0.2) return 'bg-[color-mix(in_srgb,var(--app-accent)_30%,var(--app-surface-muted))] text-primary'
  return 'bg-[color-mix(in_srgb,var(--app-accent)_16%,var(--app-surface-muted))] text-primary'
}

export default function DropRecords({
  dropStatistics, dropDays, setDropDays, onRefresh, isLoading = false, error = null,
}: DropRecordsProps & { isLoading?: boolean; error?: string | null }) {
  useItemIconCacheVersion()
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({})
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [selectedItemName, setSelectedItemName] = useState<string | null>(null)
  const isInitialLoading = isLoading && !dropStatistics && !error

  const dailyTrend = useMemo(() => dropStatistics?.dailyTrend ?? [], [dropStatistics])
  const activeDate = useMemo(() => {
    if (!dailyTrend.length) return null
    if (selectedDate && dailyTrend.some(d => d.date === selectedDate)) return selectedDate
    const latestWithBattles = [...dailyTrend].reverse().find(d => d.battles > 0 || d.sanity > 0)
    return latestWithBattles?.date ?? dailyTrend[dailyTrend.length - 1]?.date ?? null
  }, [dailyTrend, selectedDate])

  if (error && !dropStatistics) {
    return <Card smoothCorners padding="none" className="drop-records-panel"><div className="drop-records-panel-content"><ErrorBanner title="掉落记录读取失败" description={error} onRetry={onRefresh} /></div></Card>
  }
  if (!dropStatistics && !isInitialLoading) {
    return (
      <Card smoothCorners padding="none" className="drop-records-panel">
        <div className="drop-records-panel-content">
          <EmptyState
            className="py-12" icon={<TrendingUp className="h-8 w-8" strokeWidth={1.6} aria-hidden="true" />}
            title="暂无掉落记录"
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

    const activeItemKey = selectedItemName && items[selectedItemName] ? selectedItemName : null
    const selectedItemBreakdown = activeItemKey ? (() => {
      const entry = items[activeItemKey]
      const rawStages = entry?.stages && Object.keys(entry.stages).length > 0
        ? entry.stages
        : Object.fromEntries(
            Object.entries(stages)
              .filter(([, st]) => (st.items?.[activeItemKey] ?? 0) > 0)
              .map(([stName, st]) => [stName, st.items[activeItemKey] ?? 0]),
          )
      const list = Object.entries(rawStages).sort((a, b) => b[1] - a[1])
      const totalCount = entry?.count || list.reduce((sum, [, c]) => sum + c, 0)
      return { name: activeItemKey, totalCount, stages: list }
    })() : null

    const displayedStages = activeItemKey
      ? sortedStages.filter(([, stageData]) => (stageData.items?.[activeItemKey] ?? 0) > 0)
      : sortedStages

    const maxDailySanity = dailyTrend.reduce((m, d) => Math.max(m, d.sanity), 0)
    const activeDayEntry = activeDate ? dailyTrend.find(d => d.date === activeDate) ?? null : null
    const activeDayItems = activeDayEntry
      ? Object.entries(activeDayEntry.items || {}).sort((a, b) => b[1] - a[1])
      : []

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

              {dailyTrend.length > 0 && (
                <section className="mt-4 border-t border-[var(--app-border)] pt-4" aria-label="作战日报日历">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-primary">
                      <CalendarDays className="h-4 w-4 text-tertiary" aria-hidden="true" />
                      <span><CjkText>作战日报</CjkText></span>
                    </div>
                    <span className="text-xs text-tertiary">点击日期查看当日理智与掉落明细</span>
                  </div>

                  <div className="grid grid-cols-7 gap-1.5 sm:grid-cols-10 md:grid-cols-15" role="group" aria-label="每日作战热力日历">
                    {dailyTrend.map(day => {
                      const selected = day.date === activeDate
                      const shortDate = day.date.length >= 10 ? day.date.slice(5) : day.date
                      return (
                        <button
                          key={day.date}
                          type="button"
                          onClick={() => setSelectedDate(day.date)}
                          aria-pressed={selected}
                          aria-label={`${day.date}：${day.battles} 次作战，消耗 ${day.sanity} 理智`}
                          title={`${day.date} · ${day.battles} 次 · ${day.sanity} 理智`}
                          className={`flex min-h-11 flex-col items-center justify-center rounded-[var(--app-radius-md)] px-1 py-1.5 text-center transition-all focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--app-focus-ring)] ${heatToneClass(day.sanity, maxDailySanity)} ${selected ? 'ring-2 ring-[var(--app-accent)] ring-offset-1 ring-offset-[var(--app-surface-solid)]' : 'hover:opacity-90'}`}
                        >
                          <span className="text-[10px] font-medium leading-tight tabular-nums opacity-85">{shortDate}</span>
                          <span className="mt-0.5 text-xs font-semibold leading-tight tabular-nums">{day.sanity > 0 ? day.sanity : '—'}</span>
                        </button>
                      )
                    })}
                  </div>

                  {activeDayEntry && (
                    <div role="region" aria-label="每日作战日报详情" className="mt-3 rounded-[var(--app-radius-lg)] bg-[color-mix(in_srgb,var(--app-surface-muted)_56%,transparent)] p-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                        <span className="text-sm font-semibold tabular-nums text-primary">{activeDayEntry.date} 日报</span>
                        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-secondary">
                          <span>{keepNumberWithUnit(`${activeDayEntry.battles} 次作战`)}</span>
                          <span>{keepNumberWithUnit(`${activeDayEntry.sanity} 理智`)}</span>
                          {activeDayEntry.medicine > 0 && <span>{keepNumberWithUnit(`理智药 ${activeDayEntry.medicine} 瓶`)}</span>}
                          {activeDayEntry.stone > 0 && <span>{keepNumberWithUnit(`源石 ${activeDayEntry.stone} 颗`)}</span>}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {activeDayItems.length === 0 ? (
                          <span className="text-xs text-tertiary">当日无材料掉落记录</span>
                        ) : (
                          activeDayItems.slice(0, 12).map(([itemName, count]) => (
                            <button
                              key={itemName}
                              type="button"
                              onClick={() => setSelectedItemName(cur => (cur === itemName ? null : itemName))}
                              className={`rounded-full px-2.5 py-0.5 text-xs tabular-nums transition-colors ${activeItemKey === itemName ? 'brand-chip font-semibold' : 'bg-[var(--app-surface-solid)] text-secondary hover:text-primary'}`}
                            >
                              {itemName} ×{count.toLocaleString()}
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )}
            </div>
          </Card>

          <div className={`drop-records-panels-grid grid min-w-0 gap-[var(--app-space-section)] transition-opacity lg:grid-cols-[minmax(0,1.2fr)_minmax(16.5rem,0.85fr)] xl:grid-cols-[minmax(0,1.25fr)_minmax(20rem,0.85fr)] lg:items-stretch ${isLoading ? 'opacity-60' : ''}`}>
            <SpringReflow className="drop-records-panel-col min-w-0" layoutDependency={dropDays}>
              <Card smoothCorners padding="none" className="drop-records-panel">
                <div className="drop-records-panel-content">
                  <div className="drop-records-panel-heading mb-4 flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <h3 className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-lg font-semibold text-primary">
                      <PackageIcon className="h-4 w-4 flex-none self-center text-tertiary" strokeWidth={1.9} aria-hidden="true" />
                      <span className="min-w-0"><CjkText>材料掉落统计</CjkText></span>
                      <span className="text-sm font-normal tabular-nums text-tertiary">{keepNumberWithUnit(`${sortedItems.length} 种`)}</span>
                    </h3>
                    {sortedItems.length > 0 && (
                      <span className="text-xs text-tertiary">点击材料反查关卡掉落</span>
                    )}
                  </div>
                  <div className="drop-records-panel-scroll app-single-screen-scroll app-scroll-stable">
                    <SpringPresence show={sortedItems.length > 0} preset="fadeSlide">
                      <figure className="drop-records-chart" aria-labelledby="drop-records-chart-title">
                        <figcaption id="drop-records-chart-title" className="sr-only">材料掉落数量前 10 名</figcaption>
                        <Suspense fallback={<div className="drop-records-chart-canvas" aria-hidden="true" />}><DropTrendChart data={chartData} /></Suspense>
                      </figure>
                    </SpringPresence>

                    {selectedItemBreakdown && (
                      <div role="region" aria-label="材料关卡掉落分布" className="mb-3 rounded-[var(--app-radius-lg)] bg-[var(--app-accent-soft)] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-primary">
                            「{selectedItemBreakdown.name}」关卡掉落分布 · 共 ×{selectedItemBreakdown.totalCount.toLocaleString()}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedItemName(null)}
                            className="inline-flex items-center gap-1 rounded-full bg-[var(--app-surface-solid)] px-2 py-0.5 text-xs text-secondary hover:text-primary"
                            aria-label="清除材料筛选"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                            <span>清除</span>
                          </button>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {selectedItemBreakdown.stages.length === 0 ? (
                            <span className="text-xs text-tertiary">暂无关卡分布数据</span>
                          ) : (
                            selectedItemBreakdown.stages.map(([stageName, count]) => {
                              const pct = selectedItemBreakdown.totalCount > 0
                                ? Math.round((count / selectedItemBreakdown.totalCount) * 100)
                                : 0
                              return (
                                <span key={stageName} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--app-surface-solid)] px-2.5 py-1 text-xs tabular-nums text-primary">
                                  <span className="font-semibold brand-text">{stageName}</span>
                                  <span>×{count.toLocaleString()}</span>
                                  <span className="text-tertiary">{pct}%</span>
                                </span>
                              )
                            })
                          )}
                        </div>
                      </div>
                    )}

                    {sortedItems.length === 0 ? (
                      <EmptyState compact className="py-8" icon={<PackageIcon className="h-7 w-7" strokeWidth={1.6} aria-hidden="true" />} title="本周期无材料掉落" />
                    ) : (
                      <div className="drop-records-item-grid grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3">
                        {sortedItems.slice(0, 20).map(([itemName, itemData]) => {
                          const isSelected = activeItemKey === itemName
                          return (
                            <SpringCard key={itemName} layoutDependency={dropDays} className="min-w-0">
                              <button
                                type="button"
                                onClick={() => setSelectedItemName(cur => (cur === itemName ? null : itemName))}
                                aria-pressed={isSelected}
                                className={`drop-records-item-row flex w-full min-w-0 items-center gap-3 p-2.5 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--app-focus-ring)] ${isSelected ? 'ring-2 ring-[var(--app-accent)]' : 'hover:opacity-90'}`}
                              >
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--app-surface-muted)]">
                                  {itemData.iconId && !failedImages[itemName]
                                    ? <img src={getItemIconUrl(itemData.iconId)} alt={itemName} width={40} height={40} decoding="async" className="maa-item-icon h-full w-full object-cover" onError={() => setFailedImages(p => ({ ...p, [itemName]: true }))} />
                                    : <span role="img" aria-label={`${itemName}图标不可用`}><PackageIcon className="h-5 w-5 brand-text" aria-hidden="true" /></span>}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="break-words text-sm font-semibold text-primary [overflow-wrap:anywhere]" title={itemName}>{itemName}</div>
                                  <div className="mt-0.5 text-xs font-medium tabular-nums text-secondary">×{itemData.count.toLocaleString()}</div>
                                </div>
                              </button>
                            </SpringCard>
                          )
                        })}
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
                  <div className="drop-records-panel-heading mb-4 flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <h3 className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-lg font-semibold text-primary">
                      <Target className="h-4 w-4 flex-none self-center text-tertiary" strokeWidth={1.9} aria-hidden="true" />
                      <span className="min-w-0"><CjkText>关卡统计</CjkText></span>
                      <span className="text-sm font-normal tabular-nums text-tertiary">{keepNumberWithUnit(`${displayedStages.length} 关`)}</span>
                    </h3>
                    {activeItemKey && (
                      <span className="brand-chip rounded-full px-2 py-0.5 text-xs font-medium">已按「{activeItemKey}」筛选</span>
                    )}
                  </div>
                  <div className="drop-records-panel-scroll app-single-screen-scroll app-scroll-stable">
                    {displayedStages.length === 0 ? (
                      <EmptyState compact className="py-8" icon={<Target className="h-7 w-7" strokeWidth={1.6} aria-hidden="true" />} title={activeItemKey ? `无掉落「${activeItemKey}」的关卡` : '本周期无关卡记录'} />
                    ) : (
                      <div className="drop-records-stage-list flex min-w-0 flex-col gap-3">
                        {displayedStages.map(([stageName, stageData]) => (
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
                                ? <span className="text-sm text-tertiary">无掉落</span>
                                : Object.entries(stageData.items).map(([itemName, count]) => (
                                  <span
                                    key={itemName}
                                    className={`max-w-full break-words whitespace-normal text-xs tabular-nums [overflow-wrap:anywhere] ${activeItemKey === itemName ? 'font-semibold brand-text' : 'text-secondary'}`}
                                  >
                                    {itemName} ×{count}
                                  </span>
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
      <SkeletonGate
        loading={isInitialLoading}
        fill
        skeleton={<DropRecordsSkeleton />}
        label="正在读取掉落记录"
      >
        {dropStatistics ? renderRecords(dropStatistics) : null}
      </SkeletonGate>
    </div>
  )
}
