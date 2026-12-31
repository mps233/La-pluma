import type { HTMLAttributes, ReactNode, Ref, RefObject } from 'react'
import { ElitePhaseIcon, GraduationCap, RefreshCw, StarFilled } from '@/icons'
import type { ProfessionGlyphKey } from '@/icons/professionGlyphs'
import { getOperatorAvatarUrl } from '@/services/operatorQuotes'
import { SpringCard, SpringLayoutGroup, SpringReflow } from '@/components/motion'
import ProfessionIcon from '../ProfessionIcon'
import { Button, Card, CjkText, TruncatedText } from '../common'

export interface TrainingWorkspaceLayoutProps {
  catalogTitleId: string
  catalogTitle: string
  catalogSubtitle?: string
  catalogHeaderExtra?: ReactNode
  catalogCountText: string
  filterBarRef?: RefObject<HTMLDivElement | null>
  filterBarClassName?: string
  filterBar: ReactNode
  catalogContent: ReactNode
  queueIcon: ReactNode
  queueTitle: string
  queueBadgeText: string
  queueBadgeClassName: string
  queueBanner?: ReactNode
  queueBody: ReactNode
}

export function TrainingWorkspaceLayout({
  catalogTitleId,
  catalogTitle,
  catalogSubtitle,
  catalogHeaderExtra,
  catalogCountText,
  filterBarRef,
  filterBarClassName = 'training-filters-mastery',
  filterBar,
  catalogContent,
  queueIcon,
  queueTitle,
  queueBadgeText,
  queueBadgeClassName,
  queueBanner,
  queueBody,
}: TrainingWorkspaceLayoutProps) {
  return (
    <SpringLayoutGroup id={catalogTitleId}>
      <div className="training-workspace-grid grid grid-cols-1 items-start gap-[var(--app-space-section)] lg:grid-cols-[minmax(0,1fr)_minmax(17.5rem,21rem)] xl:grid-cols-[minmax(0,1fr)_minmax(21rem,25rem)]">
        <SpringReflow as="section" className="training-operator-column flex min-w-0 flex-col gap-[var(--app-space-section)]" aria-labelledby={catalogTitleId}>
          <div className="training-operator-header flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h2 id={catalogTitleId} className="text-base font-semibold text-primary"><CjkText>{catalogTitle}</CjkText></h2>
              {catalogSubtitle && <p className="text-xs text-secondary">{catalogSubtitle}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {catalogHeaderExtra}
              <div className="min-w-[6.5rem] rounded-full px-3 py-1 text-center text-xs font-medium tabular-nums text-tertiary surface-soft">
                {catalogCountText}
              </div>
            </div>
          </div>

          <SpringReflow ref={filterBarRef} className={`training-filters grid gap-2 ${filterBarClassName}`}>
            {filterBar}
          </SpringReflow>

          <div className="training-catalog-scroll app-single-screen-scroll app-scroll-stable">
            {catalogContent}
          </div>
        </SpringReflow>

        <SpringCard className="training-queue-column min-w-0" role="complementary" aria-label={queueTitle}>
          <Card smoothCorners padding="none" className="training-queue-card">
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--app-border)] px-4 py-3">
              <div className="flex items-center gap-2">
                {queueIcon}
                <h2 className="text-sm font-bold text-primary"><CjkText>{queueTitle}</CjkText></h2>
              </div>
              <span className={`min-w-[4.5rem] rounded-full px-2.5 py-1 text-center text-xs font-semibold ${queueBadgeClassName}`}>
                {queueBadgeText}
              </span>
            </div>
            {queueBanner}
            {queueBody}
          </Card>
        </SpringCard>
      </div>
    </SpringLayoutGroup>
  )
}

export function TrainingOperatorGrid({
  dimmed = false,
  children,
}: {
  dimmed?: boolean
  children: ReactNode
}) {
  return (
    <div className={`training-op-list${dimmed ? ' is-dimmed' : ''}`}>
      {children}
    </div>
  )
}

export interface TrainingOperatorCardProps {
  operatorId?: string
  name: string
  rarity?: number
  profession?: ProfessionGlyphKey | null
  professionTitle?: string
  elitePhase?: number | null
  level?: number | null
  showStars?: boolean
  topRight?: ReactNode
  footer?: ReactNode
  queued?: boolean
  interactive: boolean
  disabled?: boolean
  eager?: boolean
  ariaLabel: string
  onClick: () => void
}

export function TrainingOperatorCard({
  operatorId,
  name,
  rarity,
  profession,
  professionTitle,
  elitePhase = null,
  level = null,
  showStars = false,
  topRight,
  footer,
  queued = false,
  interactive,
  disabled = false,
  eager = false,
  ariaLabel,
  onClick,
}: TrainingOperatorCardProps) {
  const starCount = typeof rarity === 'number' && Number.isFinite(rarity) ? Math.max(0, Math.min(6, Math.round(rarity))) : 0
  const hasLevel = typeof level === 'number' && Number.isFinite(level) && level > 0
  return (
    <button
      type="button"
      data-rarity={starCount > 0 ? String(starCount) : undefined}
      data-queued={queued ? 'true' : undefined}
      aria-pressed={queued}
      className={`training-op-row ${interactive ? 'is-interactive' : 'is-muted'}${queued ? ' is-queued' : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
    >
      <span className="training-op-glass" aria-hidden="true" />
      {topRight && (
        <span className="training-op-corner-right">
          {topRight}
        </span>
      )}
      <span className="training-op-avatar-wrap">
        <span className="training-op-avatar">
          <GraduationCap size={22} className="text-tertiary" aria-hidden="true" />
          {operatorId && (
            <img
              src={getOperatorAvatarUrl(operatorId)}
              alt=""
              width={64}
              height={64}
              decoding="async"
              loading={eager ? 'eager' : 'lazy'}
              className="training-op-avatar-img"
              onError={e => { e.currentTarget.style.display = 'none' }}
            />
          )}
        </span>
        {profession && (
          <span className="training-op-avatar-badge" title={professionTitle}>
            <ProfessionIcon profession={profession} size={11} />
          </span>
        )}
      </span>
      <span className="training-op-identity">
        <span className="training-op-name">{name}</span>
        {elitePhase !== null && (
          <span className="training-op-meta-line">
            <span className={`training-op-elite-pill${elitePhase === 2 ? ' is-e2' : ''}`} title={`精英 ${elitePhase}`}>
              <ElitePhaseIcon phase={elitePhase} size={13} />
              {hasLevel ? <span>{level}</span> : null}
            </span>
          </span>
        )}
      </span>
      {(footer || (showStars && starCount > 0)) && (
        <span className="training-op-footer">
          {footer ?? (
            <span className="training-op-stars-inline" aria-hidden="true">
              {Array.from({ length: starCount }, (_, i) => (
                <StarFilled key={i} size={8} />
              ))}
            </span>
          )}
        </span>
      )}
    </button>
  )
}

export const MasteryOperatorList = TrainingOperatorGrid
export const MasteryOperatorRow = TrainingOperatorCard

export function TrainingCatalogPagination({
  visibleCount,
  totalCount,
  batchSize,
  onLoadMore,
}: {
  visibleCount: number
  totalCount: number
  batchSize: number
  onLoadMore: () => void
}) {
  const hidden = Math.max(totalCount - visibleCount, 0)
  if (hidden <= 0) return null
  return (
    <div className="flex flex-col items-center gap-2 py-3">
      <Button type="button" variant="secondary" size="md" className="min-w-36" onClick={onLoadMore}>
        继续显示 {Math.min(batchSize, hidden)} 个
      </Button>
      <div className="text-xs tabular-nums text-tertiary">已显示 {visibleCount} / {totalCount}</div>
    </div>
  )
}

export interface TrainingQueueItemRowProps {
  index: number
  active?: boolean
  dragging?: boolean
  title: string
  badges?: ReactNode
  meta?: ReactNode
  extra?: ReactNode
  leftActions?: ReactNode
  rightActions?: ReactNode
  containerRef?: Ref<HTMLDivElement>
  containerProps?: HTMLAttributes<HTMLDivElement>
}

export function TrainingQueueItemRow({
  index,
  active = false,
  dragging = false,
  title,
  badges,
  meta,
  extra,
  leftActions,
  rightActions,
  containerRef,
  containerProps,
}: TrainingQueueItemRowProps) {
  const { className: extraClassName, ...restContainerProps } = containerProps ?? {}
  return (
    <div
      ref={containerRef}
      {...restContainerProps}
      className={`px-3.5 py-2.5 ${active ? 'bg-[var(--app-surface-muted)]' : ''}${dragging ? ' shadow-lg' : ''}${extraClassName ? ` ${extraClassName}` : ''}`}
    >
      <div className="flex items-start gap-2.5">
        <div className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-semibold tabular-nums ${active ? 'brand-chip' : 'surface-soft text-secondary'}`}>
          {index + 1}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <TruncatedText as="span" className="min-w-0 flex-1 text-sm font-bold text-primary" tooltip={title} triggerClassName="min-w-0">
              {title}
            </TruncatedText>
            {badges && <div className="flex shrink-0 items-center gap-1">{badges}</div>}
          </div>
          {meta && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs tabular-nums text-tertiary">
              {meta}
            </div>
          )}
          {extra}
          {(leftActions || rightActions) && (
            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">{leftActions}</div>
              <div className="flex items-center gap-1">{rightActions}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function TrainingSklandSyncButton({
  configured,
  pending,
  onSync,
  onOpenModal,
}: {
  configured?: boolean
  pending: string | null
  onSync: () => void
  onOpenModal: () => void
}) {
  return (
    <Button
      variant="secondary"
      size="sm"
      loading={pending === 'sync'}
      loadingText="同步中"
      disabled={pending !== null}
      onClick={() => {
        if (configured) onSync()
        else onOpenModal()
      }}
      icon={<RefreshCw size={14} strokeWidth={1.9} aria-hidden="true" />}
    >
      {configured ? '同步森空岛' : '森空岛'}
    </Button>
  )
}
