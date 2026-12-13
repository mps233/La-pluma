import { getErrorMessage } from '@/utils/errorMessage'
import '../styles/pages/statistics.css'
import { memo, forwardRef, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { VirtuosoGrid } from 'react-virtuoso'
import type { GridComponents, GridItemProps, GridListProps } from 'react-virtuoso'
import { maaApi, getAllOperators, getDropStatistics, getItemIconUrl, getOperBoxData, fetchOperatorMaterials, getTrainingQueue } from '../services/api'
import { getOperatorAvatarUrl } from '../services/operatorQuotes'
import { motion, useReducedMotion } from 'framer-motion'
import { GlassCard, GlassSegmented } from '@/components/glass'
import { formatDateTime } from '../utils/format'
import { ArkSortChevron, ChessRook, Download, Ellipsis, MenuBars, Package as PackageIcon, Play, RotateCcw, Search, TrendingUp, Users } from '@/icons'
import Icons from './Icons'
import ProfessionIcon from './ProfessionIcon'
import type { ProfessionGlyphKey } from '@/icons/professionGlyphs'
import DropRecords from './DropRecords'
import StatisticsSummary from './StatisticsSummary'
import { PageHeader, Button, Card, EmptyState, Input, Loading, CjkText, SwipeModePager } from './common'
import { SPRING_PRESENCE, SpringLayoutGroup, SpringPresence, SpringReflow, refreshSpringReflowBaselines } from '@/components/motion'
import { keepNumberWithUnit } from '../utils/typography'
import { useSklandStore, useStatusStore, useUIStore } from '@/state'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import { useItemIconCacheVersion } from '../hooks/useItemIconCacheVersion'
import { useSwipeModeTrack } from '../hooks/useSwipeModeTrack'
import type {
  DepotDataDetailed, OperBoxData, OperatorDetailed, FilterRarity, FilterElite, FilterPotential,
  FilterOwnership, FilterProfession, SortBy, SortDirection, ActiveTask, ActiveTab, OpenMenu, DropRecordsProps,
} from '@/types/components'

type FilterMenuKey = Exclude<OpenMenu, null>
type DepotEntry = DepotDataDetailed['items'][number]
interface DepotGridContext { items: DepotEntry[]; label: string }
interface FilterMenuOption { value: string; label: string }
interface FilterMenuPosition { top: number; left: number; width: number; maxHeight: number; placement: 'top' | 'bottom' }

const DepotGridList = forwardRef<HTMLUListElement, GridListProps<HTMLUListElement> & { context?: DepotGridContext }>(
  function DepotGridList({ children, className, style, context, ...rest }, ref) {
    return <ul ref={ref} aria-label={context?.label} className={`depot-item-grid depot-item-grid-virtual ${className ?? ''}`.trim()} style={style} {...rest}>{children}</ul>
  },
)

const DepotGridItem = forwardRef<HTMLLIElement, GridItemProps & { context?: DepotGridContext }>(
  function DepotGridItem({ children, className, style, 'data-index': dataIndex, context, ...rest }, ref) {
    const empty = Number(context?.items[dataIndex]?.count ?? 0) === 0
    return <li ref={ref} className={`data-statistics-depot-item depot-item${empty ? ' is-empty' : ''} ${className ?? ''}`.trim()} style={style} {...rest}>{children}</li>
  },
)

const depotGridComponents = { List: DepotGridList, Item: DepotGridItem } as unknown as GridComponents<DepotGridContext, HTMLUListElement>

const AMIYA_IDS = ['char_002_amiya', 'char_1001_amiya2', 'char_1037_amiya3']
const STATISTICS_TAB_PARAM = 'tab'
const STATISTICS_TABS = [
  { id: 'operbox', title: '干员识别', Icon: Users },
  { id: 'depot', title: '仓库识别', Icon: PackageIcon },
  { id: 'drops', title: '掉落记录', Icon: TrendingUp },
] as const satisfies ReadonlyArray<{ id: ActiveTab; title: string; Icon: typeof Users }>

const chipClass = 'rounded-full bg-[var(--app-surface-muted)] px-2 py-0.5 text-xs whitespace-nowrap text-secondary'
const ownershipOptions: readonly FilterMenuOption[] = [{ value: 'all', label: '全部' }, { value: 'owned', label: '已拥有' }, { value: 'unowned', label: '未拥有' }]
const rarityOptions: readonly FilterMenuOption[] = [{ value: 'all', label: '全部' }, ...[6, 5, 4, 3, 2, 1].map(n => ({ value: String(n), label: `${n}星` }))]
const professionOptions: readonly FilterMenuOption[] = [
  { value: 'all', label: '全部职业' }, { value: 'PIONEER', label: '先锋' }, { value: 'WARRIOR', label: '近卫' },
  { value: 'TANK', label: '重装' }, { value: 'SNIPER', label: '狙击' }, { value: 'CASTER', label: '术师' },
  { value: 'MEDIC', label: '医疗' }, { value: 'SUPPORT', label: '辅助' }, { value: 'SPECIAL', label: '特种' },
]
const eliteOptions: readonly FilterMenuOption[] = [{ value: 'all', label: '全部' }, { value: '2', label: '精英2' }, { value: '1', label: '精英1' }, { value: '0', label: '精英0' }]
const potentialOptions: readonly FilterMenuOption[] = [{ value: 'all', label: '全部' }, ...[6, 5, 4, 3, 2, 1].map(n => ({ value: String(n), label: `潜能${n}` }))]
const primarySortTerms: readonly { value: SortBy; label: string }[] = [
  { value: 'level', label: '等级' },
  { value: 'rarity', label: '稀有度' },
  { value: 'favor', label: '信赖值' },
]
const secondarySortOptions: readonly { value: SortBy; label: string }[] = [
  { value: 'potential', label: '潜能' },
  { value: 'default', label: '默认排序' },
]
const naturalSortDirection: Record<SortBy, SortDirection> = { default: 'asc', level: 'desc', rarity: 'desc', favor: 'desc', potential: 'desc' }
const professionLabels: Record<FilterProfession, string> = {
  all: '职业', PIONEER: '先锋', WARRIOR: '近卫', TANK: '重装', SNIPER: '狙击', CASTER: '术师', MEDIC: '医疗', SUPPORT: '辅助', SPECIAL: '特种',
}
const depotTypeLabelMap: Record<string, string> = {
  NONE: '资源/凭证', NORMAL: '基础资源', MEMENTO: '活动纪念品', MATERIAL: '材料', CARD_EXP: '经验书',
  ACTIVITY_ITEM: '活动道具', CONSUME: '消耗品', CHARM: '养成凭证', DIAMOND: '源石/至纯源石', EXP_ITEM: '经验材料',
  FURN: '家具', FURN_PART: '家具零件', HGG_SHD: '黄票/凭证', LGG_SHD: '绿票/凭证', RECRUIT_TAG: '公招相关', TKT: '票券',
}
const depotTypeOrder = ['MATERIAL', 'CARD_EXP', 'CONSUME', 'NORMAL', 'DIAMOND', 'HGG_SHD', 'LGG_SHD', 'TKT', 'CHARM', 'EXP_ITEM', 'ACTIVITY_ITEM', 'FURN', 'FURN_PART', 'MEMENTO', 'RECRUIT_TAG']
const depotTypeRank = new Map(depotTypeOrder.map((t, i) => [t, i]))
const getDepotTypeLabel = (t?: string) => !t ? '未分类' : (depotTypeLabelMap[t] || '其他')

const readStatisticsTabFromUrl = (): ActiveTab => {
  if (typeof window === 'undefined') return 'operbox'
  const v = new URLSearchParams(window.location.search).get(STATISTICS_TAB_PARAM)
  return STATISTICS_TABS.find(t => t.id === v)?.id ?? 'operbox'
}
const writeStatisticsTabToUrl = (tab: ActiveTab) => {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  if (tab === 'operbox') url.searchParams.delete(STATISTICS_TAB_PARAM)
  else url.searchParams.set(STATISTICS_TAB_PARAM, tab)
  window.history.replaceState(window.history.state, '', url)
}

function computePopoverPosition(trigger: HTMLElement, menuWidth: number, naturalHeight: number, align: 'start' | 'end' = 'start'): FilterMenuPosition {
  const rect = trigger.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const margin = Math.min(16, vw / 2)
  const gap = 6
  const width = Math.min(menuWidth, Math.max(0, vw - margin * 2))
  const preferredLeft = align === 'end' ? rect.right - width : rect.left
  const left = Math.min(Math.max(preferredLeft, margin), Math.max(margin, vw - margin - width))
  const below = Math.max(0, vh - rect.bottom - gap - margin)
  const above = Math.max(0, rect.top - gap - margin)
  const placement = below < Math.min(naturalHeight, 180) && above > below ? 'top' : 'bottom'
  return {
    top: placement === 'top' ? rect.top - gap : rect.bottom + gap,
    left,
    width,
    maxHeight: Math.min(naturalHeight, placement === 'top' ? above : below),
    placement,
  }
}

function ArkPopoverHost({
  isOpen, triggerRef, menuKey, role, ariaLabel, width, naturalHeight, align = 'start', onClose, children,
}: {
  isOpen: boolean
  triggerRef: React.RefObject<HTMLButtonElement | null>
  menuKey: FilterMenuKey
  role: 'menu' | 'dialog'
  ariaLabel: string
  width: number
  naturalHeight: number
  align?: 'start' | 'end'
  onClose: (restoreFocus?: boolean) => void
  children: ReactNode
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [menuPos, setMenuPos] = useState<FilterMenuPosition | null>(null)
  const menuId = `ark-popover-${menuKey}-${useId()}`

  const updatePos = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    setMenuPos(computePopoverPosition(trigger, width, naturalHeight, align))
  }, [align, naturalHeight, triggerRef, width])

  useLayoutEffect(() => {
    if (!isOpen) return
    updatePos()
  }, [isOpen, updatePos])

  const hasPos = Boolean(menuPos)
  useEffect(() => {
    if (!isOpen || !hasPos) return
    if (role === 'menu') {
      const sel = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]')
      ;(sel ?? menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"], [role="menuitem"]'))?.focus({ preventScroll: true })
    } else {
      menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    }
  }, [isOpen, hasPos, role])

  useEffect(() => {
    if (!isOpen) return
    const onOutside = (e: Event) => {
      const t = e.target as Node
      if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t)) onClose(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose(true)
      }
    }
    document.addEventListener('pointerdown', onOutside)
    document.addEventListener('focusin', onOutside)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', updatePos)
    window.addEventListener('scroll', updatePos, true)
    return () => {
      document.removeEventListener('pointerdown', onOutside)
      document.removeEventListener('focusin', onOutside)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', updatePos)
      window.removeEventListener('scroll', updatePos, true)
    }
  }, [isOpen, onClose, triggerRef, updatePos])

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (role !== 'menu' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"], [role="menuitem"]:not(:disabled)') ?? [])
    if (!items.length) return
    e.preventDefault()
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowUp' ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length
    items[next]?.focus({ preventScroll: true })
  }

  if (!isOpen || !menuPos) return null

  return createPortal(
    <div
      ref={menuRef}
      id={menuId}
      role={role}
      aria-label={ariaLabel}
      data-placement={menuPos.placement}
      className="data-statistics-menu-surface fixed z-[2000]"
      style={{
        top: menuPos.top,
        left: menuPos.left,
        width: menuPos.width,
        maxHeight: menuPos.maxHeight,
        transform: menuPos.placement === 'top' ? 'translateY(-100%)' : undefined,
        transformOrigin: menuPos.placement === 'top' ? 'bottom' : 'top',
      }}
      onKeyDown={onKeyDown}
    >
      <GlassCard material="tinted" className="lg-host lg-card app-glass-panel data-statistics-menu-card flex max-h-full min-h-0 flex-col overflow-hidden rounded-[var(--app-radius-lg)] bg-[var(--app-surface-muted)] p-1">
        {children}
      </GlassCard>
    </div>,
    document.body,
  )
}

function InlineDataError({ title, description, isRetrying, onRetry }: { title: string; description: string; isRetrying: boolean; onRetry: () => void }) {
  return (
    <div className="form-error-surface flex flex-col items-start gap-4 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between" role="alert">
      <div className="min-w-0">
        <p className="font-semibold text-primary">{title}</p>
        <p className="mt-1 break-words text-sm leading-6 [overflow-wrap:anywhere] form-error-text">{description}</p>
      </div>
      <Button variant="secondary" size="sm" loading={isRetrying} loadingText="正在重试..." onClick={onRetry} className="w-full sm:w-auto" icon={<Icons.RefreshCw className="h-4 w-4" />}>重新加载</Button>
    </div>
  )
}

const OperatorCard = memo(function OperatorCard({ oper, owned }: { oper: OperatorDetailed; owned: boolean }) {
  const [imageLoaded, setImageLoaded] = useState(false)
  const [imageFailed, setImageFailed] = useState(false)
  const maxMastery = owned && oper.skills?.length
    ? oper.skills.reduce((max, sk) => Math.max(max, sk.level || 0), 0)
    : 0
  const maxEquipLevel = owned && oper.equips?.length
    ? oper.equips.reduce((max, eq) => (eq.locked ? max : Math.max(max, eq.level || 0)), 0)
    : 0
  return (
    <div className={`data-statistics-operator-item relative min-w-0 ${owned ? '' : 'opacity-70 grayscale-[0.15]'}`}>
      {!owned && <div className="absolute left-2 top-2 z-10 rounded-full bg-[var(--app-surface-solid)] px-2 py-0.5 text-xs font-semibold text-secondary">未拥有</div>}
      <div className="relative mb-2 aspect-square w-full overflow-hidden rounded-xl bg-[var(--app-surface-muted)]">
        {oper.id && !imageFailed ? (
          <>
            {!imageLoaded && <div className="absolute inset-0 motion-safe:animate-pulse bg-[var(--app-surface-muted)]" />}
            <img
              src={getOperatorAvatarUrl(oper.id)} alt={oper.name} width={120} height={120} loading="lazy" decoding="async"
              className={`h-full w-full object-cover transition-opacity duration-300 ${imageLoaded ? 'opacity-100' : 'opacity-0'}`}
              onLoad={() => setImageLoaded(true)}
              onError={() => { setImageFailed(true); setImageLoaded(true) }}
            />
            {!owned && imageLoaded && <div className="absolute inset-0 bg-[color-mix(in_srgb,var(--app-bg)_62%,transparent)]" />}
          </>
        ) : <div className="absolute inset-0 flex items-center justify-center text-secondary"><Users className="h-6 w-6 opacity-60" aria-hidden="true" /></div>}
        {oper.rarity !== undefined && oper.rarity > 0 && (
          <div className="absolute right-1.5 top-1.5 rounded-full bg-[color-mix(in_srgb,var(--app-surface-solid)_88%,transparent)] px-2 py-0.5 text-xs font-semibold tabular-nums text-primary shadow-[inset_0_0_0_1px_var(--app-border)]">{Math.min(oper.rarity, 6)}★</div>
        )}
      </div>
      <div className="text-center space-y-2">
        <div className="text-sm font-bold text-primary truncate" title={oper.name}>{oper.name || '未知干员'}</div>
        <div className="flex min-h-[1.375rem] flex-wrap items-center justify-center gap-1 text-xs tabular-nums">
          {owned && oper.elite !== undefined && <span className={chipClass}>精{oper.elite}</span>}
          {owned && oper.level !== undefined && <span className={chipClass}>Lv.{oper.level}</span>}
          {maxMastery > 0 && <span className="rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap brand-chip">专{maxMastery}</span>}
          {maxEquipLevel > 0 && <span className={chipClass}>模{maxEquipLevel}</span>}
        </div>
        <div className="min-h-4 text-xs tabular-nums text-secondary">
          {owned && oper.potential !== undefined ? `潜能 ${oper.potential}` : <span aria-hidden="true">{'\u00A0'}</span>}
        </div>
      </div>
    </div>
  )
})

export default function DataStatistics() {
  useItemIconCacheVersion()
  const [isRunning, setIsRunning] = useState(false)
  const [activeTask, setActiveTask] = useState<ActiveTask>(null)
  const setStatusMessage = useStatusStore(s => s.setMessage)
  const sklandConfigured = useSklandStore(s => Boolean(s.status?.configured))
  const sklandPending = useSklandStore(s => s.pending)
  const sklandSyncRev = useSklandStore(s => s.lastSyncedRevision)
  const syncSklandFromStore = useSklandStore(s => s.sync)
  const setSklandModalOpen = useSklandStore(s => s.setAccountModalOpen)
  const [depotData, setDepotData] = useState<DepotDataDetailed | null>(null)
  const [operBoxData, setOperBoxData] = useState<OperBoxData | null>(null)
  const [allOperators, setAllOperators] = useState<OperatorDetailed[]>([])
  const [depotDataLoading, setDepotDataLoading] = useState(true)
  const [operBoxDataLoading, setOperBoxDataLoading] = useState(true)
  const [operatorCatalogLoading, setOperatorCatalogLoading] = useState(true)
  const [depotDataError, setDepotDataError] = useState<string | null>(null)
  const [operBoxDataError, setOperBoxDataError] = useState<string | null>(null)
  const [operatorCatalogError, setOperatorCatalogError] = useState<string | null>(null)
  const depotReqRef = useRef(0)
  const operBoxReqRef = useRef(0)
  const catalogReqRef = useRef(0)
  const dropReqRef = useRef(0)
  const [failedDepotImages, setFailedDepotImages] = useState<Record<string, boolean>>({})

  const [filterRarity, setFilterRarity] = useState<FilterRarity>('all')
  const [filterElite, setFilterElite] = useState<FilterElite>('all')
  const [filterPotential, setFilterPotential] = useState<FilterPotential>('all')
  const [filterOwnership, setFilterOwnership] = useState<FilterOwnership>('all')
  const [filterProfession, setFilterProfession] = useState<FilterProfession>('all')
  const [sortBy, setSortBy] = useState<SortBy>('level')
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc')
  const [depotFilter, setDepotFilter] = useState('all')
  const [depotQuery, setDepotQuery] = useState('')
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null)
  const rookBtnRef = useRef<HTMLButtonElement>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const professionBtnRef = useRef<HTMLButtonElement>(null)
  const [activeTab, setActiveTab] = useState<ActiveTab>(readStatisticsTabFromUrl)
  const requestedStatisticsTab = useUIStore(s => s.statisticsTab)
  const setRequestedStatisticsTab = useUIStore(s => s.setStatisticsTab)
  const shouldReduceMotion = useReducedMotion()
  const statisticsTabsRef = useRef<HTMLDivElement>(null)
  const [scrollParent, setScrollParent] = useState<HTMLElement | null>(null)
  const [isSingleScreen, setIsSingleScreen] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 960px)').matches : false,
  )
  const [operboxScrollEl, setOperboxScrollEl] = useState<HTMLDivElement | null>(null)
  const [depotScrollEl, setDepotScrollEl] = useState<HTMLDivElement | null>(null)
  const [dropStatistics, setDropStatistics] = useState<DropRecordsProps['dropStatistics']>(null)
  const [dropDays, setDropDays] = useState(7)
  const [dropDataLoading, setDropDataLoading] = useState(true)
  const [dropDataError, setDropDataError] = useState<string | null>(null)

  useLayoutEffect(() => { setScrollParent(document.querySelector<HTMLElement>('.la-pluma-scroll-host')) }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(min-width: 960px)')
    const sync = () => setIsSingleScreen(mq.matches)
    sync()
    if (typeof mq.addEventListener === 'function') { mq.addEventListener('change', sync); return () => mq.removeEventListener('change', sync) }
    mq.addListener(sync)
    return () => mq.removeListener(sync)
  }, [])

  const activeOperboxScrollParent = isSingleScreen ? operboxScrollEl : scrollParent
  const activeDepotScrollParent = isSingleScreen ? depotScrollEl : scrollParent

  const selectStatisticsTab = useCallback((tab: ActiveTab) => { setActiveTab(tab); writeStatisticsTabToUrl(tab) }, [])

  useEffect(() => {
    if (!requestedStatisticsTab) return
    selectStatisticsTab(requestedStatisticsTab)
    setRequestedStatisticsTab(null)
  }, [requestedStatisticsTab, selectStatisticsTab, setRequestedStatisticsTab])

  useEffect(() => {
    statisticsTabsRef.current?.querySelectorAll<HTMLButtonElement>('[role="radiogroup"] > [role="radio"]').forEach((btn, i) => {
      const tab = STATISTICS_TABS[i]
      if (!tab) return
      btn.id = `data-statistics-tab-${tab.id}`
      btn.setAttribute('aria-controls', `data-statistics-panel-${tab.id}`)
    })
  }, [])

  const depotTypeSummary = useMemo(() => {
    const grouped = new Map<string, { count: number; kinds: number }>()
    for (const item of depotData?.items || []) {
      const k = item.classifyType || 'UNKNOWN'
      const prev = grouped.get(k) || { count: 0, kinds: 0 }
      grouped.set(k, { count: prev.count + item.count, kinds: prev.kinds + 1 })
    }
    return Array.from(grouped.entries())
      .map(([type, v]) => ({ type, ...v, label: getDepotTypeLabel(type) }))
      .sort((a, b) => (depotTypeRank.get(a.type) ?? depotTypeOrder.length) - (depotTypeRank.get(b.type) ?? depotTypeOrder.length) || b.count - a.count)
  }, [depotData])

  const depotFilteredItems = useMemo(() => {
    const q = depotQuery.trim().toLocaleLowerCase()
    return (depotData?.items || []).filter(item =>
      (depotFilter === 'all' || (item.classifyType || 'UNKNOWN') === depotFilter)
      && (!q || item.name.toLocaleLowerCase().includes(q)),
    )
  }, [depotData, depotFilter, depotQuery])

  const depotFilterSummary = useMemo(() => ({
    kinds: depotFilteredItems.length,
    count: depotFilteredItems.reduce((sum, i) => sum + (Number(i.count) || 0), 0),
  }), [depotFilteredItems])

  const renderDepotItemBody = useCallback((item: DepotEntry) => {
    const imgKey = `${item.id || item.iconId}:${item.iconId}`
    return (
      <>
        <div className="depot-item-icon">
          {failedDepotImages[imgKey] ? (
            <span className="depot-item-fallback" role="img" aria-label={`${item.name}图标不可用`}>
              <PackageIcon className="h-6 w-6" strokeWidth={1.6} aria-hidden="true" />
            </span>
          ) : (
            <img
              src={getItemIconUrl(item.iconId)} alt="" width={64} height={64} loading="lazy" decoding="async" className="maa-item-icon depot-item-image"
              onError={() => setFailedDepotImages(p => ({ ...p, [imgKey]: true }))}
            />
          )}
          <span className="depot-item-count">{(Number(item.count) || 0).toLocaleString()}<span className="sr-only"> 件</span></span>
        </div>
        <span className="depot-item-name">{item.name}</span>
      </>
    )
  }, [failedDepotImages])

  const depotFilterLabel = depotFilter === 'all' ? '全部' : depotTypeSummary.find(g => g.type === depotFilter)?.label || '其他'
  const depotGridContext = useMemo(() => ({ items: depotFilteredItems, label: `${depotFilterLabel}物品` }), [depotFilteredItems, depotFilterLabel])
  const isDepotFiltered = depotFilter !== 'all' || depotQuery.trim().length > 0
  const clearDepotFilters = useCallback(() => { setDepotFilter('all'); setDepotQuery('') }, [])

  const depotOverview = useMemo(() => {
    let materialKinds = 0, totalCount = 0
    let topItem: DepotEntry | null = null
    for (const item of depotData?.items || []) {
      if (item.classifyType === 'MATERIAL') materialKinds += 1
      totalCount += item.count
      if (!topItem || item.count > topItem.count) topItem = item
    }
    return { materialKinds, totalCount, topItemName: topItem?.name || '-' }
  }, [depotData])

  const loadDepotData = useCallback(async () => {
    const id = ++depotReqRef.current
    setDepotDataLoading(true); setDepotDataError(null)
    try {
      const res = await maaApi.getDepotData()
      if (id !== depotReqRef.current) return
      if (!res.success) { setDepotDataError('暂时无法读取仓库数据，请检查服务连接后重试。'); return }
      setDepotData(res.data ? { itemCount: res.data.itemCount, items: res.data.items || [], timestamp: res.data.timestamp, source: res.data.source, complete: res.data.complete } : null)
    } catch {
      if (id === depotReqRef.current) setDepotDataError('暂时无法读取仓库数据，请检查服务连接后重试。')
    } finally {
      if (id === depotReqRef.current) setDepotDataLoading(false)
    }
  }, [])

  const loadOperBoxData = useCallback(async () => {
    const id = ++operBoxReqRef.current
    setOperBoxDataLoading(true); setOperBoxDataError(null)
    try {
      const res = await getOperBoxData()
      if (id !== operBoxReqRef.current) return
      if (!res.success) { setOperBoxDataError('暂时无法读取干员识别结果，请检查服务连接后重试。'); return }
      setOperBoxData(res.data ? { operCount: res.data.operCount, totalOperCount: res.data.totalOperCount, data: res.data.data || [], allOpers: res.data.allOpers || [], timestamp: res.data.timestamp, source: res.data.source } : null)
    } catch {
      if (id === operBoxReqRef.current) setOperBoxDataError('暂时无法读取干员识别结果，请检查服务连接后重试。')
    } finally {
      if (id === operBoxReqRef.current) setOperBoxDataLoading(false)
    }
  }, [])

  const loadAllOperators = useCallback(async () => {
    const id = ++catalogReqRef.current
    setOperatorCatalogLoading(true); setOperatorCatalogError(null)
    try {
      const res = await getAllOperators()
      if (id !== catalogReqRef.current) return
      if (!res.success) { setOperatorCatalogError('暂时无法读取干员资料，请检查资源状态后重试。'); return }
      setAllOperators(Array.isArray(res.data) ? res.data : [])
    } catch {
      if (id === catalogReqRef.current) setOperatorCatalogError('暂时无法读取干员资料，请检查资源状态后重试。')
    } finally {
      if (id === catalogReqRef.current) setOperatorCatalogLoading(false)
    }
  }, [])

  const loadOperatorData = useCallback(async () => { await Promise.all([loadOperBoxData(), loadAllOperators()]) }, [loadAllOperators, loadOperBoxData])

  const loadDropData = useCallback(async () => {
    const id = ++dropReqRef.current
    setDropDataLoading(true); setDropDataError(null)
    try {
      const res = await getDropStatistics(dropDays)
      if (id !== dropReqRef.current) return
      if (!res.success) { setDropDataError('暂时无法读取掉落记录，请检查服务连接后重试。'); return }
      setDropStatistics(res.data || null)
    } catch {
      if (id === dropReqRef.current) setDropDataError('暂时无法读取掉落记录，请检查服务连接后重试。')
    } finally {
      if (id === dropReqRef.current) setDropDataLoading(false)
    }
  }, [dropDays])

  useEffect(() => {
    void loadDepotData()
    void loadOperatorData()
    return () => { depotReqRef.current += 1; operBoxReqRef.current += 1; catalogReqRef.current += 1 }
  }, [loadDepotData, loadOperatorData])

  useEffect(() => {
    if (sklandSyncRev <= 0) return
    void loadDepotData()
    void loadOperatorData()
  }, [sklandSyncRev, loadDepotData, loadOperatorData])

  const handleSklandSyncAction = async () => {
    if (!sklandConfigured) {
      setSklandModalOpen(true)
      return
    }
    const ok = await syncSklandFromStore()
    if (ok) setStatusMessage('森空岛干员与仓库数据已同步', 'success')
    else setStatusMessage(useSklandStore.getState().error || '森空岛同步失败', 'error')
  }

  useEffect(() => {
    void loadDropData()
    return () => { dropReqRef.current += 1 }
  }, [loadDropData])

  const operatorDataLoading = operBoxDataLoading || operatorCatalogLoading
  const operatorDataError = operBoxDataError || (operBoxData?.allOpers?.length ? null : operatorCatalogError)

  const ownedOperatorIds = useMemo(() => {
    const ids = new Set((operBoxData?.data || []).map(o => o.id))
    for (const o of operBoxData?.allOpers || []) if (o.own) ids.add(o.id)
    if (AMIYA_IDS.some(id => ids.has(id))) AMIYA_IDS.forEach(id => ids.add(id))
    return ids
  }, [operBoxData])

  const getFilteredAndSortedOperators = useMemo(() => {
    const allMap = new Map(allOperators.map(o => [o.id, o]))
    const catalog: OperatorDetailed[] = operBoxData?.allOpers?.length
      ? operBoxData.allOpers.map(o => {
          const full = allMap.get(o.id)
          return { id: o.id, name: o.name, rarity: o.rarity, profession: full?.profession || '', position: full?.position, level: 0, elite: 0, potential: 0 }
        })
      : allOperators
    const hasAnyAmiya = AMIYA_IDS.some(id => ownedOperatorIds.has(id))
    const ownedMap = new Map((operBoxData?.data || []).map(o => [o.id, o]))
    const ownedAmiya = hasAnyAmiya ? AMIYA_IDS.map(id => ownedMap.get(id)).find(Boolean) : undefined

    let dataSource: OperatorDetailed[] = []
    if (filterOwnership === 'unowned') {
      dataSource = catalog.filter(o => !ownedOperatorIds.has(o.id)).map(o => ({ ...o, level: 0, elite: 0, potential: 0 }))
    } else if (filterOwnership === 'owned') {
      if (!operBoxData?.data) return []
      const list: OperatorDetailed[] = operBoxData.data.map(o => {
        const full = allMap.get(o.id)
        return { ...o, profession: full?.profession || o.profession, position: full?.position || o.position }
      })
      if (hasAnyAmiya) {
        const present = new Set(list.map(o => o.id))
        AMIYA_IDS.forEach(id => {
          const info = !present.has(id) ? allMap.get(id) : undefined
          if (info) list.push({ ...info, level: ownedAmiya?.level || 1, elite: ownedAmiya?.elite || 0, potential: ownedAmiya?.potential || 1 })
        })
      }
      dataSource = list
    } else {
      dataSource = catalog.map(o => {
        const owned = ownedMap.get(o.id)
        if (owned) return { ...o, ...owned }
        if (hasAnyAmiya && AMIYA_IDS.includes(o.id)) return { ...o, level: ownedAmiya?.level || 1, elite: ownedAmiya?.elite || 0, potential: ownedAmiya?.potential || 1 }
        return { ...o, level: 0, elite: 0, potential: 0 }
      })
    }

    let filtered = dataSource
    if (filterRarity !== 'all') filtered = filtered.filter(o => Math.min(o.rarity || 0, 6) === parseInt(filterRarity))
    if (filterProfession !== 'all') filtered = filtered.filter(o => o.profession === filterProfession)
    if (filterElite !== 'all' && filterOwnership !== 'unowned') filtered = filtered.filter(o => (o.elite || 0) === parseInt(filterElite))
    if (filterPotential !== 'all' && filterOwnership !== 'unowned') filtered = filtered.filter(o => (o.potential || 1) === parseInt(filterPotential))

    const dir = sortDirection === 'asc' ? 1 : -1
    filtered.sort((a, b) => {
      const aRar = Math.min(a.rarity || 0, 6)
      const bRar = Math.min(b.rarity || 0, 6)
      const aElite = a.elite || 0
      const bElite = b.elite || 0
      const aLvl = a.level || 0
      const bLvl = b.level || 0
      const aPot = a.potential || 0
      const bPot = b.potential || 0
      const aFav = a.favor ?? -1
      const bFav = b.favor ?? -1

      if (sortBy === 'level') {
        return ((aElite - bElite) * dir)
          || ((aLvl - bLvl) * dir)
          || ((aRar - bRar) * dir)
          || ((aPot - bPot) * dir)
          || a.name.localeCompare(b.name, 'zh-CN')
      }
      if (sortBy === 'rarity') {
        return ((aRar - bRar) * dir)
          || ((aElite - bElite) * dir)
          || ((aLvl - bLvl) * dir)
          || a.name.localeCompare(b.name, 'zh-CN')
      }
      if (sortBy === 'favor') {
        return ((aFav - bFav) * dir)
          || ((aElite - bElite) * dir)
          || ((aLvl - bLvl) * dir)
          || ((aRar - bRar) * dir)
          || a.name.localeCompare(b.name, 'zh-CN')
      }
      if (sortBy === 'potential') {
        return ((aPot - bPot) * dir)
          || ((aRar - bRar) * dir)
          || ((aElite - bElite) * dir)
          || ((aLvl - bLvl) * dir)
          || a.name.localeCompare(b.name, 'zh-CN')
      }
      return ((bRar - aRar) * (sortDirection === 'desc' ? -1 : 1)) || a.name.localeCompare(b.name, 'zh-CN')
    })
    return filtered
  }, [filterOwnership, filterRarity, filterProfession, filterElite, filterPotential, sortBy, sortDirection, allOperators, operBoxData, ownedOperatorIds])

  const ownedOperatorCount = ownedOperatorIds.size
  const operatorCatalogCount = Math.max(allOperators.length, operBoxData?.totalOperCount || 0, operBoxData?.allOpers?.length || 0, ownedOperatorCount)
  const operatorCoverage = operatorCatalogCount > 0 ? Math.round((ownedOperatorCount / operatorCatalogCount) * 100) : 0
  const hasOperatorCatalog = operatorCatalogCount > 0

  const executeDepot = async () => {
    if (isRunning) return
    setIsRunning(true); setActiveTask('depot'); setStatusMessage('正在识别仓库物品...'); setDepotDataError(null)
    try {
      const res = await maaApi.executeCommand('depot', [], { name: '仓库识别', type: 'Depot', params: { enable: true } }, null, '仓库识别', 'statistics', true)
      if (!res.success) { setStatusMessage(`识别失败: ${maaApi.getErrorMessage(res)}`); return }
      setStatusMessage('识别完成，正在解析数据...')
      const parse = await maaApi.parseDepotData()
      if (!parse.success) { setStatusMessage(`识别完成，但数据解析失败: ${maaApi.getErrorMessage(parse)}`); return }
      const d = parse.data!
      setDepotDataError(null)
      setDepotData({ itemCount: d.itemCount, items: d.items || [], path: d.path, timestamp: new Date().toISOString(), complete: d.complete })
      try {
        setStatusMessage('正在更新智能养成系统...')
        const q = await getTrainingQueue()
        const suffix = q.success && Array.isArray(q.data) && q.data.length > 0 ? '，已更新养成进度' : ''
        setStatusMessage(keepNumberWithUnit(`识别完成！共识别 ${d.itemCount} 种物品${suffix}`))
      } catch {
        setStatusMessage(keepNumberWithUnit(`识别完成！共识别 ${d.itemCount} 种物品`))
      }
    } catch (e) { setStatusMessage(`识别失败: ${getErrorMessage(e)}`) }
    finally { setIsRunning(false); setActiveTask(null) }
  }

  const handleFetchMaterials = async () => {
    if (isRunning) return
    setIsRunning(true); setStatusMessage('正在获取干员材料数据...')
    try {
      const res = await fetchOperatorMaterials()
      if (res.success) { setStatusMessage('干员材料数据获取成功！'); await loadAllOperators() }
      else setStatusMessage(`获取失败: ${maaApi.getErrorMessage(res)}`)
    } catch (e) { setStatusMessage(`获取失败: ${getErrorMessage(e)}`) }
    finally { setIsRunning(false) }
  }

  const executeOperBox = async () => {
    if (isRunning) return
    setIsRunning(true); setActiveTask('operbox'); setStatusMessage('正在识别干员数据...'); setOperBoxDataError(null)
    try {
      const res = await maaApi.executeCommand('operbox', [], { name: '干员识别', type: 'OperBox', params: { enable: true } }, null, '干员识别', 'statistics', true)
      if (!res.success) { setStatusMessage(`识别失败: ${maaApi.getErrorMessage(res)}`); return }
      setStatusMessage('识别完成，正在解析数据...')
      const parse = await maaApi.parseOperBoxData()
      if (!parse.success) { setStatusMessage(`识别完成，但数据解析失败: ${maaApi.getErrorMessage(parse)}`); return }
      const d = parse.data!
      setOperBoxDataError(null)
      const total = d.totalOperCount || d.allOpers?.length
      setStatusMessage(keepNumberWithUnit(total ? `识别完成！已拥有 ${d.operCount} / ${total} 名干员` : `识别完成！共识别 ${d.operCount} 名干员`))
      setOperBoxData({ operCount: d.operCount, totalOperCount: total, data: d.data || [], allOpers: d.allOpers || [], path: d.path, timestamp: new Date().toISOString() })
    } catch (e) { setStatusMessage(`识别失败: ${getErrorMessage(e)}`) }
    finally { setIsRunning(false); setActiveTask(null) }
  }

  const rookFilterCount = Number(filterOwnership !== 'all') + Number(filterRarity !== 'all') + Number(filterElite !== 'all') + Number(filterPotential !== 'all')
  const isSecondarySortActive = sortBy === 'potential' || sortBy === 'default'
  const hasActiveOperatorFilters = rookFilterCount > 0 || filterProfession !== 'all' || sortBy !== 'level' || sortDirection !== 'desc'

  const resetRookFilters = () => {
    setFilterOwnership('all')
    setFilterRarity('all')
    setFilterElite('all')
    setFilterPotential('all')
  }

  const resetOperatorFilters = () => {
    resetRookFilters()
    setFilterProfession('all')
    setSortBy('level')
    setSortDirection('desc')
  }

  const closeOpenMenu = useCallback((restoreFocus = false) => {
    const active = openMenu
    setOpenMenu(null)
    if (!restoreFocus) return
    const ref = active === 'rook' ? rookBtnRef : active === 'more' ? moreBtnRef : active === 'profession' ? professionBtnRef : null
    if (ref) window.requestAnimationFrame(() => ref.current?.focus({ preventScroll: true }))
  }, [openMenu])

  const selectSortTerm = (term: SortBy) => {
    setSortBy(cur => {
      if (cur === term) { setSortDirection(d => d === 'asc' ? 'desc' : 'asc'); return cur }
      setSortDirection(naturalSortDirection[term])
      return term
    })
  }

  const activeTabIndex = Math.max(0, STATISTICS_TABS.findIndex(t => t.id === activeTab))
  const statisticsTrack = useSwipeModeTrack({
    count: STATISTICS_TABS.length,
    index: activeTabIndex,
    onChange: i => { if (STATISTICS_TABS[i]) selectStatisticsTab(STATISTICS_TABS[i].id) },
    extraIgnoreSelector: '.data-statistics-view-switcher, .data-statistics-mode-shell',
  })

  const panelMotion = {
    initial: shouldReduceMotion ? false as const : { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: shouldReduceMotion ? { duration: 0 } : SPRING_PRESENCE,
    onAnimationComplete: () => refreshSpringReflowBaselines(),
    className: 'data-statistics-tabpanel min-w-0',
  }

  return (
    <SpringLayoutGroup id="data-statistics">
      <div className="app-page ios-workspace-page ios-borderless-cards data-statistics-page app-swipe-surface" {...statisticsTrack.handlers}>
      <div className="app-stack-section">
        <PageHeader
          title="数据" subtitle="识别并查看仓库、干员与掉落数据" mobileLayout="inline"
          actions={<div className="data-statistics-status min-w-0 max-w-full"><FloatingStatusIndicator className="max-w-full" textClassName="truncate whitespace-nowrap" /></div>}
        />

        <div className="data-statistics-view-switcher data-statistics-mode-shell" ref={statisticsTabsRef}>
          <GlassSegmented
            options={STATISTICS_TABS.map(({ title, Icon }) => ({ label: title, icon: <Icon className="h-4 w-4" aria-hidden="true" /> }))}
            value={activeTabIndex}
            onChange={i => { if (!statisticsTrack.isAnimating() && STATISTICS_TABS[i]) selectStatisticsTab(STATISTICS_TABS[i].id) }}
            aria-label="数据统计视图" className="data-statistics-segmented"
          />
        </div>

        <div className="data-statistics-pager-shell">
          <SwipeModePager track={statisticsTrack} index={activeTabIndex}>
            <motion.div id="data-statistics-panel-operbox" role="tabpanel" aria-labelledby="data-statistics-tab-operbox" {...panelMotion}>
              <Card smoothCorners padding="none" className={`data-statistics-task-card${activeTask === 'operbox' && isRunning ? ' is-active' : ''}`}>
                <div className="data-statistics-task-content app-stack-card">
                  <div className="data-statistics-task-header flex items-start gap-4 sm:items-center">
                    <div className="flex w-full min-w-0 flex-1 items-center gap-4 sm:w-auto">
                      <div className="flex h-10 w-10 flex-none items-center justify-center rounded-[var(--app-radius-md)] surface-soft text-secondary" aria-hidden="true"><Users size={20} strokeWidth={1.9} /></div>
                      <div className="min-w-0">
                        <h2 className="text-lg font-semibold text-primary"><CjkText>干员识别</CjkText></h2>
                        <p className="mt-1 text-sm leading-relaxed text-secondary">读取档案、等级、精英化与潜能数据</p>
                      </div>
                    </div>
                    <div className="data-statistics-task-actions flex shrink-0 items-center gap-2">
                      <Button onClick={() => void handleSklandSyncAction()} disabled={isRunning || sklandPending !== null} loading={sklandPending === 'sync'} loadingText="同步中" variant="secondary" size="md" icon={<Icons.RefreshCw className="h-4 w-4" aria-hidden="true" />}>{sklandConfigured ? '同步森空岛' : '森空岛同步'}</Button>
                      <Button onClick={handleFetchMaterials} disabled={isRunning} loading={isRunning && activeTask === null} loadingText="正在获取" variant="outline" size="md" icon={<Download size={16} aria-hidden="true" />}>获取材料数据</Button>
                      <Button onClick={executeOperBox} disabled={isRunning} loading={activeTask === 'operbox' && isRunning} loadingText="正在执行" variant="primary" size="md" icon={<Play size={15} fill="currentColor" aria-hidden="true" />}>立即执行</Button>
                    </div>
                  </div>

                  {!operatorDataError && !operBoxData && (operatorDataLoading || (activeTask === 'operbox' && isRunning)) && (
                    <div className="py-12" aria-live="polite"><Loading text={activeTask === 'operbox' && isRunning ? '正在识别干员数据' : '正在读取干员数据'} /></div>
                  )}
                  <SpringPresence show={Boolean(operatorDataError)} preset="collapse">
                    {operatorDataError && <InlineDataError title="干员数据读取失败" description={operatorDataError} isRetrying={operatorDataLoading} onRetry={() => void loadOperatorData()} />}
                  </SpringPresence>
                  <SpringPresence show={!operatorDataLoading && !operatorDataError && !isRunning && (!operBoxData?.data || !operBoxData.data.length)} preset="fadeSlide">
                    <EmptyState compact className="py-10" icon={<Users className="h-7 w-7" strokeWidth={1.6} aria-hidden="true" />} title="还没有干员识别结果" description="完成一次干员识别后，清单会显示在这里。" />
                  </SpringPresence>
                  {Boolean(operBoxData?.data?.length) && operBoxData && (
                    <div className="data-statistics-loaded-body app-stack-card">
                      <StatisticsSummary
                        ariaLabel="干员数据概览"
                        reserveMeter
                        reserveMeta
                        primary={{
                          label: '收集率',
                          value: hasOperatorCatalog ? operatorCoverage : '—',
                          unit: hasOperatorCatalog ? '%' : undefined,
                          detail: hasOperatorCatalog ? keepNumberWithUnit(`${ownedOperatorCount} / ${operatorCatalogCount} 已收录`) : '档案总数暂不可用',
                          meter: hasOperatorCatalog ? operatorCoverage : undefined,
                          meterLabel: '干员收集率',
                          meterText: hasOperatorCatalog ? `${operatorCoverage}%，已拥有 ${ownedOperatorCount} 位，共 ${operatorCatalogCount} 位` : undefined,
                        }}
                        stats={[{ label: '已拥有', value: ownedOperatorCount, unit: '位' }, { label: '全干员', value: operatorCatalogCount, unit: '位' }]}
                        meta={[
                          ...(operBoxData.source ? [{ label: '来源', value: operBoxData.source === 'skland' ? '森空岛' : 'MAA 识别' }] : []),
                          ...(operBoxData.timestamp ? [{ label: '更新于', value: formatDateTime(operBoxData.timestamp) }] : []),
                        ]}
                      />

                      <SpringReflow as="section" className="data-statistics-filter-section" aria-label="干员筛选与排序">
                        <span className="sr-only" aria-live="polite">显示 {getFilteredAndSortedOperators.length} 位干员</span>

                        <div className="ark-sortbar-row">
                          <div className="ark-sortbar-main">
                            <button
                              ref={rookBtnRef}
                              type="button"
                              className={`ark-sortbar-rook${rookFilterCount > 0 ? ' is-active' : ''}${openMenu === 'rook' ? ' is-open' : ''}`}
                              aria-haspopup="dialog"
                              aria-expanded={openMenu === 'rook'}
                              aria-label={rookFilterCount > 0 ? `干员筛选，已启用 ${rookFilterCount} 项` : '干员筛选'}
                              title={rookFilterCount > 0 ? `干员筛选（已启用 ${rookFilterCount} 项）` : '干员筛选'}
                              onClick={() => setOpenMenu(cur => (cur === 'rook' ? null : 'rook'))}
                            >
                              <ChessRook size={22} className="ark-sortbar-rook-icon" aria-hidden="true" />
                              {rookFilterCount > 0 && <span className="ark-sortbar-rook-badge" aria-hidden="true">{rookFilterCount}</span>}
                            </button>

                            <div className="ark-sortbar-strip" role="group" aria-label="干员排序">
                              {primarySortTerms.map((term, i) => {
                                const active = sortBy === term.value
                                return (
                                  <span key={term.value} className="inline-flex items-stretch">
                                    {i > 0 && <span className="ark-sortbar-divider" aria-hidden="true" />}
                                    <button
                                      type="button"
                                      onClick={() => selectSortTerm(term.value)}
                                      className={`ark-sortbar-term${active ? ' is-active' : ''}`}
                                      aria-pressed={active}
                                      aria-label={active ? `${term.label}，当前${sortDirection === 'asc' ? '升序' : '降序'}，点击切换方向` : `按${term.label}排序`}
                                    >
                                      <span className="ark-sortbar-term-label">{term.label}</span>
                                      {active && (
                                        <ArkSortChevron
                                          size={26}
                                          className="ark-sortbar-chevron"
                                          data-direction={sortDirection}
                                          aria-hidden="true"
                                        />
                                      )}
                                    </button>
                                  </span>
                                )
                              })}

                              <button
                                ref={moreBtnRef}
                                type="button"
                                className={`ark-sortbar-more${isSecondarySortActive ? ' is-active' : ''}${openMenu === 'more' ? ' is-open' : ''}`}
                                aria-haspopup="menu"
                                aria-expanded={openMenu === 'more'}
                                aria-label="更多排序"
                                title="更多排序"
                                onClick={() => setOpenMenu(cur => (cur === 'more' ? null : 'more'))}
                                onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpenMenu('more') } }}
                              >
                                <Ellipsis size={20} className="ark-sortbar-more-icon" aria-hidden="true" />
                                {isSecondarySortActive && (
                                  <ArkSortChevron
                                    size={24}
                                    className="ark-sortbar-chevron"
                                    data-direction={sortDirection}
                                    aria-hidden="true"
                                  />
                                )}
                              </button>
                            </div>
                          </div>

                          <button
                            ref={professionBtnRef}
                            type="button"
                            className={`ark-sortbar-profession${filterProfession !== 'all' ? ' is-active' : ''}${openMenu === 'profession' ? ' is-open' : ''}`}
                            aria-haspopup="menu"
                            aria-expanded={openMenu === 'profession'}
                            aria-label={filterProfession === 'all' ? '职业筛选' : `职业筛选：${professionLabels[filterProfession]}`}
                            title={filterProfession === 'all' ? '职业筛选' : `职业：${professionLabels[filterProfession]}`}
                            onClick={() => setOpenMenu(cur => (cur === 'profession' ? null : 'profession'))}
                            onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpenMenu('profession') } }}
                          >
                            {filterProfession !== 'all' && <ProfessionIcon profession={filterProfession} size={16} className="flex-none" />}
                            <span>{professionLabels[filterProfession]}</span>
                            <MenuBars size={15} className="flex-none" aria-hidden="true" />
                          </button>
                        </div>

                        <ArkPopoverHost
                          isOpen={openMenu === 'rook'}
                          triggerRef={rookBtnRef}
                          menuKey="rook"
                          role="dialog"
                          ariaLabel="干员筛选"
                          width={320}
                          naturalHeight={380}
                          align="start"
                          onClose={closeOpenMenu}
                        >
                          <div className="ark-filter-popover-body">
                            <div className="ark-filter-group">
                              <p className="ark-filter-group-label">拥有状态</p>
                              <div className="ark-filter-chips" role="group" aria-label="拥有状态">
                                {ownershipOptions.map(opt => (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    aria-pressed={filterOwnership === opt.value}
                                    onClick={() => setFilterOwnership(opt.value as FilterOwnership)}
                                    className={`ark-filter-chip${filterOwnership === opt.value ? ' is-active' : ''}`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="ark-filter-group">
                              <p className="ark-filter-group-label">星级</p>
                              <div className="ark-filter-chips" role="group" aria-label="星级">
                                {rarityOptions.map(opt => (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    aria-pressed={filterRarity === opt.value}
                                    onClick={() => setFilterRarity(opt.value as FilterRarity)}
                                    className={`ark-filter-chip${filterRarity === opt.value ? ' is-active' : ''}`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="ark-filter-group">
                              <p className="ark-filter-group-label">精英化</p>
                              <div className="ark-filter-chips" role="group" aria-label="精英化">
                                {eliteOptions.map(opt => (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    aria-pressed={filterElite === opt.value}
                                    onClick={() => setFilterElite(opt.value as FilterElite)}
                                    className={`ark-filter-chip${filterElite === opt.value ? ' is-active' : ''}`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="ark-filter-group">
                              <p className="ark-filter-group-label">潜能</p>
                              <div className="ark-filter-chips" role="group" aria-label="潜能">
                                {potentialOptions.map(opt => (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    aria-pressed={filterPotential === opt.value}
                                    onClick={() => setFilterPotential(opt.value as FilterPotential)}
                                    className={`ark-filter-chip${filterPotential === opt.value ? ' is-active' : ''}`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                          <div className="ark-filter-popover-footer">
                            <span className="text-xs font-medium tabular-nums text-secondary">{keepNumberWithUnit(`${getFilteredAndSortedOperators.length} 位干员`)}</span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={rookFilterCount === 0}
                              onClick={resetRookFilters}
                              icon={<RotateCcw size={14} aria-hidden="true" />}
                            >
                              重置筛选
                            </Button>
                          </div>
                        </ArkPopoverHost>

                        <ArkPopoverHost
                          isOpen={openMenu === 'more'}
                          triggerRef={moreBtnRef}
                          menuKey="more"
                          role="menu"
                          ariaLabel="更多排序"
                          width={160}
                          naturalHeight={180}
                          align="end"
                          onClose={closeOpenMenu}
                        >
                          <div className="data-statistics-menu-scroll">
                            {secondarySortOptions.map(opt => (
                              <button
                                key={opt.value}
                                type="button"
                                role="menuitemradio"
                                aria-checked={sortBy === opt.value}
                                onClick={() => { selectSortTerm(opt.value); closeOpenMenu(true) }}
                                className={`flex min-h-11 w-full items-center justify-center rounded-[var(--app-radius-md)] px-3 text-center text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] ${sortBy === opt.value ? 'bg-[var(--app-accent-soft)] text-primary' : 'text-secondary hover:bg-[var(--app-surface-muted)] hover:text-primary'}`}
                              >
                                <span className="min-w-0 truncate">{opt.label}</span>
                              </button>
                            ))}
                            <div className="my-1 border-t border-[var(--app-border)]" aria-hidden="true" />
                            <button
                              type="button"
                              role="menuitem"
                              disabled={!hasActiveOperatorFilters}
                              onClick={() => { resetOperatorFilters(); closeOpenMenu(true) }}
                              className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-[var(--app-radius-md)] px-3 text-center text-sm font-medium text-secondary transition-colors hover:bg-[var(--app-surface-muted)] hover:text-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-default disabled:opacity-40"
                            >
                              <RotateCcw size={14} aria-hidden="true" />
                              <span>重置筛选与排序</span>
                            </button>
                          </div>
                        </ArkPopoverHost>

                        <ArkPopoverHost
                          isOpen={openMenu === 'profession'}
                          triggerRef={professionBtnRef}
                          menuKey="profession"
                          role="menu"
                          ariaLabel="职业筛选"
                          width={140}
                          naturalHeight={360}
                          align="end"
                          onClose={closeOpenMenu}
                        >
                          <div className="data-statistics-menu-scroll">
                            {professionOptions.map(opt => (
                              <button
                                key={opt.value}
                                type="button"
                                role="menuitemradio"
                                aria-checked={filterProfession === opt.value}
                                onClick={() => { setFilterProfession(opt.value as FilterProfession); closeOpenMenu(true) }}
                                className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-[var(--app-radius-md)] px-3 text-center text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] ${filterProfession === opt.value ? 'bg-[var(--app-accent-soft)] text-primary' : 'text-secondary hover:bg-[var(--app-surface-muted)] hover:text-primary'}`}
                              >
                                {opt.value !== 'all' && <ProfessionIcon profession={opt.value as ProfessionGlyphKey} size={16} className="flex-none" />}
                                <span className="min-w-0 truncate">{opt.label}</span>
                              </button>
                            ))}
                          </div>
                        </ArkPopoverHost>
                      </SpringReflow>

                      <div ref={setOperboxScrollEl} className="data-statistics-grid-scroll app-single-screen-scroll app-scroll-stable">
                        {!getFilteredAndSortedOperators.length ? (
                          <EmptyState
                            compact className="py-10" icon={<Users className="h-7 w-7" strokeWidth={1.6} aria-hidden="true" />}
                            title="没有符合条件的干员" description="调整筛选条件后再查看。"
                            action={hasActiveOperatorFilters ? <Button variant="secondary" size="sm" onClick={resetOperatorFilters}>清除筛选</Button> : undefined}
                          />
                        ) : activeOperboxScrollParent ? (
                          <VirtuosoGrid
                            data={getFilteredAndSortedOperators}
                            customScrollParent={activeOperboxScrollParent}
                            computeItemKey={(_, oper) => oper.id}
                            itemContent={(_, oper) => <OperatorCard oper={oper} owned={oper.level > 0 || ownedOperatorIds.has(oper.id)} />}
                            listClassName="data-statistics-item-grid data-statistics-operator-grid grid gap-4"
                            itemClassName="min-w-0"
                            increaseViewportBy={400}
                          />
                        ) : (
                          <div className="data-statistics-item-grid data-statistics-operator-grid grid gap-4">
                            {getFilteredAndSortedOperators.map(oper => <OperatorCard key={oper.id} oper={oper} owned={oper.level > 0 || ownedOperatorIds.has(oper.id)} />)}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </Card>
            </motion.div>

            <motion.div id="data-statistics-panel-depot" role="tabpanel" aria-labelledby="data-statistics-tab-depot" {...panelMotion}>
              <Card smoothCorners padding="none" className={`data-statistics-task-card${activeTask === 'depot' && isRunning ? ' is-active' : ''}`}>
                <div className="data-statistics-task-content app-stack-card">
                  <div className="data-statistics-task-header flex items-start gap-4 sm:items-center">
                    <div className="flex w-full min-w-0 flex-1 items-center gap-4 sm:w-auto">
                      <div className="flex h-10 w-10 flex-none items-center justify-center rounded-[var(--app-radius-md)] surface-soft text-secondary" aria-hidden="true"><PackageIcon size={20} strokeWidth={1.9} /></div>
                      <div className="min-w-0">
                        <h2 className="text-lg font-semibold text-primary"><CjkText>仓库识别</CjkText></h2>
                        <p className="mt-1 text-sm leading-relaxed text-secondary">汇总物品库存、材料分类与数量</p>
                      </div>
                    </div>
                    <div className="data-statistics-task-actions flex shrink-0 items-center gap-2">
                      <Button onClick={() => void handleSklandSyncAction()} disabled={isRunning || sklandPending !== null} loading={sklandPending === 'sync'} loadingText="同步中" variant="secondary" size="md" icon={<Icons.RefreshCw className="h-4 w-4" aria-hidden="true" />}>{sklandConfigured ? '同步森空岛' : '森空岛同步'}</Button>
                      <Button onClick={executeDepot} disabled={isRunning} loading={activeTask === 'depot' && isRunning} loadingText="正在执行" variant="primary" size="md" icon={<Play size={15} fill="currentColor" aria-hidden="true" />}>立即执行</Button>
                    </div>
                  </div>

                  {!depotDataError && !depotData && (depotDataLoading || (activeTask === 'depot' && isRunning)) && (
                    <div className="py-12" aria-live="polite"><Loading text={activeTask === 'depot' && isRunning ? '正在识别仓库数据' : '正在读取仓库数据'} /></div>
                  )}
                  <SpringPresence show={Boolean(depotDataError)} preset="collapse">
                    {depotDataError && <InlineDataError title="仓库数据读取失败" description={depotDataError} isRetrying={depotDataLoading} onRetry={() => void loadDepotData()} />}
                  </SpringPresence>
                  <SpringPresence show={!depotDataLoading && !depotDataError && !isRunning && !depotData} preset="fadeSlide">
                    <EmptyState compact className="py-10" icon={<PackageIcon className="h-7 w-7" strokeWidth={1.6} aria-hidden="true" />} title="还没有仓库识别结果" description="完成一次仓库识别后，物品清单会显示在这里。" />
                  </SpringPresence>
                  {depotData && (
                    <div className="data-statistics-loaded-body app-stack-card">
                      <SpringPresence show={depotData.complete === false} preset="collapse">
                        {depotData.complete === false && (
                          <div role="status" className="status-warning flex min-h-11 items-center rounded-lg px-3 py-2 text-sm leading-6">
                            最近一次仓库识别没有完整结束，物品清单可能缺少部分内容。
                          </div>
                        )}
                      </SpringPresence>
                      <StatisticsSummary
                        ariaLabel="仓库数据概览"
                        reserveMeta
                        primary={{ label: '库存总量', value: depotOverview.totalCount.toLocaleString(), unit: '件', detail: '含货币与经验道具' }}
                        stats={[{ label: '物品种类', value: depotData.itemCount, unit: '种' }, { label: '材料种类', value: depotOverview.materialKinds, unit: '种' }]}
                        meta={[
                          { label: '库存最多', value: depotOverview.topItemName },
                          ...(depotData.source ? [{ label: '来源', value: depotData.source === 'skland' ? '森空岛' : 'MAA 识别' }] : []),
                          ...(depotData.timestamp ? [{ label: '最近更新', value: formatDateTime(depotData.timestamp) }] : []),
                        ]}
                      />

                      <section className="depot-inventory" aria-labelledby="depot-inventory-title">
                        <div className="depot-inventory-head">
                          <h3 id="depot-inventory-title" className="depot-inventory-title"><CjkText>物品清单</CjkText></h3>
                          <Input value={depotQuery} onChange={setDepotQuery} placeholder="搜索物品名称" aria-label="搜索仓库物品" icon={<Search size={16} strokeWidth={1.9} aria-hidden="true" />} className="depot-inventory-search" />
                        </div>

                        {depotTypeSummary.length > 0 && (
                          <div className="depot-filter-rail" role="group" aria-label="按分类筛选仓库物品">
                            <button
                              type="button" className={`depot-filter-chip${depotFilter === 'all' ? ' is-active' : ''}`}
                              aria-pressed={depotFilter === 'all'} aria-label={`全部，${depotData.items.length} 种，共 ${depotOverview.totalCount.toLocaleString()} 件`}
                              onClick={() => setDepotFilter('all')}
                            >
                              <span>全部</span>
                              <span className="depot-filter-count" aria-hidden="true">{depotData.items.length.toLocaleString()}</span>
                            </button>
                            {depotTypeSummary.map(g => (
                              <button
                                key={g.type} type="button" className={`depot-filter-chip${depotFilter === g.type ? ' is-active' : ''}`}
                                aria-pressed={depotFilter === g.type} aria-label={`${g.label}，${g.kinds} 种，共 ${g.count.toLocaleString()} 件`}
                                onClick={() => setDepotFilter(g.type)}
                              >
                                <span>{g.label}</span>
                                <span className="depot-filter-count" aria-hidden="true">{g.kinds.toLocaleString()}</span>
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="depot-inventory-result">
                          <p className="depot-inventory-meta" aria-live="polite">
                            <span className="depot-inventory-meta-strong">{depotFilterLabel}</span>
                            {depotQuery.trim() && <span className="depot-inventory-query">“{depotQuery.trim()}”</span>}
                            <span aria-hidden="true">·</span>
                            <span>{keepNumberWithUnit(`${depotFilterSummary.kinds} 种`)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{keepNumberWithUnit(`${depotFilterSummary.count.toLocaleString()} 件`)}</span>
                          </p>
                          {isDepotFiltered && depotFilteredItems.length > 0
                            ? <Button variant="ghost" size="sm" onClick={clearDepotFilters}>清除筛选</Button>
                            : <span className="inline-block h-9 w-[4.5rem] shrink-0" aria-hidden="true" />}
                        </div>

                        <div ref={setDepotScrollEl} className="data-statistics-grid-scroll app-single-screen-scroll app-scroll-stable">
                          {!depotData.items.length ? (
                            <EmptyState compact className="depot-inventory-empty" icon={<PackageIcon className="h-7 w-7" strokeWidth={1.6} aria-hidden="true" />} title="还没有物品记录" description="下一次仓库识别会重新读取物品清单。" />
                          ) : depotFilteredItems.length > 0 ? (
                            activeDepotScrollParent ? (
                              <VirtuosoGrid<DepotEntry, DepotGridContext>
                                data={depotFilteredItems} customScrollParent={activeDepotScrollParent} context={depotGridContext}
                                components={depotGridComponents} computeItemKey={(_, item) => item.id || item.iconId}
                                itemContent={(_, item) => renderDepotItemBody(item)} increaseViewportBy={400}
                              />
                            ) : (
                              <ul className="depot-item-grid depot-item-grid-static" aria-label={`${depotFilterLabel}物品`}>
                                {depotFilteredItems.map(item => (
                                  <li key={item.id || item.iconId} className={`data-statistics-depot-item depot-item${Number(item.count) === 0 ? ' is-empty' : ''}`}>
                                    {renderDepotItemBody(item)}
                                  </li>
                                ))}
                              </ul>
                            )
                          ) : (
                            <EmptyState compact className="depot-inventory-empty" icon={<Search className="h-7 w-7" strokeWidth={1.6} aria-hidden="true" />} title="没有匹配的物品" description="试着换一个分类，或者检查搜索关键词。" action={<Button variant="secondary" size="sm" onClick={clearDepotFilters}>清除筛选</Button>} />
                          )}
                        </div>
                      </section>
                    </div>
                  )}
                </div>
              </Card>
            </motion.div>

            <motion.div id="data-statistics-panel-drops" role="tabpanel" aria-labelledby="data-statistics-tab-drops" {...panelMotion}>
              <DropRecords dropStatistics={dropStatistics} dropDays={dropDays} setDropDays={setDropDays} onRefresh={loadDropData} isLoading={dropDataLoading} error={dropDataError} />
            </motion.div>
          </SwipeModePager>
        </div>
      </div>
    </div>
    </SpringLayoutGroup>
  )
}
