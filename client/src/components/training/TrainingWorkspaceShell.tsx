import type { HTMLAttributes, ReactNode, Ref, RefObject } from 'react'
import { GraduationCap } from '@/icons'
import { getOperatorAvatarUrl } from '@/services/operatorQuotes'
import { SpringCard, SpringLayoutGroup, SpringReflow } from '@/components/motion'
import { Button, Card, CjkText, TruncatedText } from '../common'

export interface TrainingWorkspaceLayoutProps {
  catalogTitleId: string
  catalogTitle: string
  catalogSubtitle: string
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
              <p className="text-xs text-secondary">{catalogSubtitle}</p>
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
    <div className={`training-operator-grid grid grid-cols-3 gap-2.5 transition-opacity sm:gap-4 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 ${dimmed ? 'opacity-60' : ''}`}>
      {children}
    </div>
  )
}

export function TrainingOperatorGridSkeleton({
  badgeSample = '精二 · 3 技能',
}: {
  badgeSample?: string
}) {
  return (
    <div className="training-operator-grid grid grid-cols-3 gap-2.5 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
      {Array.from({ length: 9 }, (_, idx) => (
        <div key={idx} className="flex min-h-36 flex-col items-center rounded-2xl p-2.5 text-center surface-panel sm:min-h-44 sm:p-3">
          <span className="relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-xl surface-soft sm:h-16 sm:w-16 sm:rounded-2xl" />
          <span className="mt-2 w-full truncate text-[13px] font-semibold text-primary sm:mt-3 sm:text-sm">干员名称</span>
          <span className="mt-0.5 text-[11px] tabular-nums text-tertiary sm:mt-1 sm:text-xs">医疗 · 6★</span>
          <span className="mt-1.5 max-w-full truncate rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums brand-chip sm:mt-2 sm:px-2 sm:text-xs">{badgeSample}</span>
        </div>
      ))}
    </div>
  )
}

export interface TrainingOperatorCardProps {
  operatorId?: string
  name: string
  subtitle: string
  badgeText: string
  badgeClassName: string
  meta?: string | null
  footer?: ReactNode
  interactive: boolean
  disabled?: boolean
  eager?: boolean
  ariaLabel: string
  onClick: () => void
}

export function TrainingOperatorCard({
  operatorId,
  name,
  subtitle,
  badgeText,
  badgeClassName,
  meta,
  footer,
  interactive,
  disabled = false,
  eager = false,
  ariaLabel,
  onClick,
}: TrainingOperatorCardProps) {
  return (
    <button
      type="button"
      className={`group flex min-h-36 flex-col items-center rounded-2xl p-2.5 text-center transition-colors sm:min-h-44 sm:p-3 ${
        interactive
          ? 'surface-panel hover:bg-[var(--app-surface-muted)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]'
          : 'surface-soft opacity-70'
      }`}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
    >
      <span className="relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-xl surface-soft sm:h-16 sm:w-16 sm:rounded-2xl">
        <GraduationCap size={22} className="text-tertiary" aria-hidden="true" />
        {operatorId && (
          <img
            src={getOperatorAvatarUrl(operatorId)}
            alt=""
            width={64}
            height={64}
            decoding="async"
            loading={eager ? 'eager' : 'lazy'}
            className="absolute inset-0 h-full w-full object-cover"
            onError={e => { e.currentTarget.style.display = 'none' }}
          />
        )}
      </span>
      <span className="mt-2 w-full truncate text-[13px] font-semibold text-primary sm:mt-3 sm:text-sm">{name}</span>
      <span className="mt-0.5 text-[11px] tabular-nums text-tertiary sm:mt-1 sm:text-xs">{subtitle}</span>
      <span className={`mt-1.5 max-w-full truncate rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums sm:mt-2 sm:px-2 sm:text-xs ${badgeClassName}`}>
        {badgeText}
      </span>
      {meta && <span className="mt-1 w-full truncate text-[11px] tabular-nums text-tertiary sm:mt-1.5 sm:text-xs">{meta}</span>}
      {footer}
    </button>
  )
}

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
