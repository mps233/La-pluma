import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  SpringCard,
  SpringLayoutGroup,
  SpringPanelTransition,
  SpringPresence,
  SpringReflow,
} from '@/components/motion'
import { Crown, Eraser, FlaskConical, Paintbrush, Play, ShieldCheck, ShoppingBag, Sparkles, Wrench } from '@/icons'
import { maaApi } from '../services/api'
import { useStatusStore } from '@/state'
import { Button, Card, CardContent, EmptyState, Input, Loading, PageHeader, Select, Switch, CjkText } from './common'
import { ConfirmDialog } from './common/Modal'
import { keepNumberWithUnit } from '../utils/typography'
import FloatingStatusIndicator from './FloatingStatusIndicator'

interface CustomTool { id: string; name: string; description: string; requiresParams: boolean; paramsKey: string | null }

const GRID_SIZE = 24
const PALETTE = Array.from({ length: 40 }, (_, i) => `oklch(0.68 0.14 ${Math.round(i * 9)})`)
const TOOL_ICONS: Record<string, ReactNode> = {
  'pixel-paint': <Paintbrush size={18} aria-hidden="true" />,
  'auto-raise-potential': <Sparkles size={18} aria-hidden="true" />,
  'material-synthesis': <FlaskConical size={18} aria-hidden="true" />,
  'cursed-relic': <Crown size={18} aria-hidden="true" />,
  'event-shop-blacklist': <ShoppingBag size={18} aria-hidden="true" />,
  'green-ticket-store': <ShoppingBag size={18} aria-hidden="true" />,
  'yellow-ticket-store': <ShoppingBag size={18} aria-hidden="true" />,
  'red-ticket-store': <ShoppingBag size={18} aria-hidden="true" />,
  'stronghold-protocol': <ShieldCheck size={18} aria-hidden="true" />,
}

function groupCells(cells: Record<string, number>) {
  const groups = new Map<number, Array<[number, number]>>()
  for (const [key, color] of Object.entries(cells)) {
    const [x, y] = key.split(':').map(Number)
    const pts = groups.get(color) || []
    pts.push([x!, y!])
    groups.set(color, pts)
  }
  return [...groups.entries()].map(([color, points]) => ({ color, points }))
}

export default function CustomTools() {
  const setMessage = useStatusStore(s => s.setMessage)
  const [tools, setTools] = useState<CustomTool[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState('pixel-paint')
  const [runningId, setRunningId] = useState<string | null>(null)
  const [runningAction, setRunningAction] = useState<'check' | 'run' | null>(null)
  const [lastResult, setLastResult] = useState<string | null>(null)
  const [color, setColor] = useState(0)
  const [cells, setCells] = useState<Record<string, number>>({})
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)
  const [swipe, setSwipe] = useState(true)
  const [gridDelay, setGridDelay] = useState(0)
  const [useNormalToken, setUseNormalToken] = useState(false)
  const [blacklistText, setBlacklistText] = useState('')
  const [yellowHeadhunting, setYellowHeadhunting] = useState(true)
  const [yellowModuleBlock, setYellowModuleBlock] = useState(false)
  const [strongholdMode, setStrongholdMode] = useState<'badge' | 'score'>('badge')
  const [strongholdTarget, setStrongholdTarget] = useState<'3' | '6'>('3')
  const [strongholdRuns, setStrongholdRuns] = useState(60)
  const [strongholdAttempts, setStrongholdAttempts] = useState(0)
  const isPainting = useRef(false)

  const loadTools = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const res = await maaApi.listCustomTools()
      const next = Array.isArray(res.data?.tools) ? res.data.tools as CustomTool[] : []
      setTools(next)
      setSelectedId(cur => (next.length > 0 && !next.some(t => t.id === cur) ? next[0]!.id : cur))
    } catch (e) { setError((e as Error).message || '工具列表加载失败') } finally { setLoading(false) }
  }, [])

  useEffect(() => { void loadTools() }, [loadTools])
  useEffect(() => {
    const stop = () => { isPainting.current = false }
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    return () => { window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop) }
  }, [])

  const paintCell = (x: number, y: number) => setCells(cur => ({ ...cur, [`${x}:${y}`]: color }))
  const selectedTool = tools.find(t => t.id === selectedId) || null
  const cellCount = Object.keys(cells).length

  const buildParams = (tool: CustomTool): Record<string, unknown> | null => {
    if (tool.id === 'pixel-paint') {
      const groups = groupCells(cells)
      if (!groups.length) { setMessage('请先在 24×24 点阵上选择颜色并点击格子', 'error'); return null }
      return { groups, swipe, grid_delay: Number(gridDelay) || 0 }
    }
    if (tool.id === 'auto-raise-potential') return { use_normal_token: useNormalToken }
    if (tool.id === 'event-shop-blacklist') return { blacklist: blacklistText.split(/\n+/).map(s => s.trim()).filter(Boolean) }
    if (tool.id === 'yellow-ticket-store') {
      if (!yellowHeadhunting && !yellowModuleBlock) {
        setMessage('请至少勾选一项黄票商店兑换目标', 'error')
        return null
      }
      return { headhunting_permit: yellowHeadhunting, module_data_block: yellowModuleBlock }
    }
    if (tool.id === 'stronghold-protocol') {
      if (strongholdMode === 'score') return { mode: 'score' }
      return {
        mode: 'badge',
        theme: 'Regulation',
        target: Number(strongholdTarget) === 6 ? 6 : 3,
        runs: Math.max(1, Math.min(999, Number(strongholdRuns) || 60)),
        attempts: Math.max(0, Math.min(999, Number(strongholdAttempts) || 0)),
      }
    }
    return {}
  }

  const handleRun = async (tool: CustomTool, dryRun = false) => {
    const params = buildParams(tool)
    if (params === null) return
    setRunningId(tool.id); setRunningAction(dryRun ? 'check' : 'run'); setLastResult(null)
    try {
      const res = await maaApi.runCustomTool(tool.id, params, { dryRun })
      if (res.success) {
        setMessage(dryRun ? '参数检查通过' : `${tool.name}执行完成`, 'success')
        if (dryRun) setLastResult(JSON.stringify(res.data, null, 2))
      } else {
        setMessage(maaApi.getErrorMessage(res), 'error')
      }
    } catch (e) { setMessage(`执行失败：${(e as Error).message}`, 'error') } finally { setRunningId(null); setRunningAction(null) }
  }

  return (
    <div className="app-page ios-workspace-page ios-borderless-cards tools-page" data-page="tools">
      <div className="app-stack-section">
        <PageHeader title="小工具" mobileLayout="inline" actions={<FloatingStatusIndicator />} />

        {loading ? (
          <div className="flex min-h-40 flex-1 items-center justify-center"><Loading text="正在读取工具列表" /></div>
        ) : error ? (
          <EmptyState icon={<Wrench size={26} aria-hidden="true" />} title="工具列表暂不可用" description={error} action={<Button variant="secondary" onClick={() => void loadTools()}>重试</Button>} />
        ) : !tools.length ? (
          <EmptyState icon={<Wrench size={26} aria-hidden="true" />} title="暂无可用工具" />
        ) : (
          <SpringLayoutGroup id="custom-tools-workspace">
            <div className="tools-workspace-grid grid min-w-0 gap-[var(--app-space-section)] lg:grid-cols-[minmax(14rem,16.5rem)_minmax(0,1fr)] xl:grid-cols-[minmax(16.5rem,19.5rem)_minmax(0,1fr)] lg:items-start">
              <SpringReflow as="section" className="tools-list-column app-single-screen-scroll app-scroll-stable min-w-0" aria-label="工具列表">
                <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-1">
                  {tools.map(tool => {
                    const selected = tool.id === selectedId
                    return (
                      <SpringCard key={tool.id} className="flex min-w-0">
                        <button
                          type="button" onClick={() => { setSelectedId(tool.id); setLastResult(null) }} aria-pressed={selected}
                          className={`app-card surface-panel flex w-full min-w-0 items-start gap-3 p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] ${selected ? '!border-[var(--app-accent)]' : 'hover:bg-[var(--app-surface-muted)]'}`}
                        >
                          <span className="icon-well flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--app-radius-md)] brand-text">{TOOL_ICONS[tool.id] || <Wrench size={18} aria-hidden="true" />}</span>
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="text-sm font-semibold text-primary">{tool.name}</span>
                            <span className="line-clamp-2 text-xs leading-5 text-tertiary">{tool.description}</span>
                          </span>
                        </button>
                      </SpringCard>
                    )
                  })}
                </div>
              </SpringReflow>

              {selectedTool && (
                <SpringReflow className="flex h-full min-h-0 min-w-0 flex-col">
                  <Card smoothCorners padding="none" className="tools-detail-card min-w-0">
                    <div className="app-card-header flex flex-wrap items-center justify-between gap-4">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 brand-text">{TOOL_ICONS[selectedTool.id] || <Wrench size={18} aria-hidden="true" />}</span>
                        <h3 className="app-section-title min-w-0 break-words text-primary"><CjkText>{selectedTool.name}</CjkText></h3>
                      </div>
                      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                        <Button variant="secondary" size="sm" disabled={runningId !== null && runningAction !== 'check'} loading={runningId === selectedTool.id && runningAction === 'check'} loadingText="检查中" onClick={() => void handleRun(selectedTool, true)}>检查参数</Button>
                        <Button size="sm" disabled={runningId !== null && runningAction !== 'run'} loading={runningId === selectedTool.id && runningAction === 'run'} loadingText="执行中" onClick={() => void handleRun(selectedTool)} icon={<Play size={15} aria-hidden="true" />}>立即执行</Button>
                      </div>
                    </div>
                    <CardContent className="tools-detail-body app-single-screen-scroll app-scroll-stable relative flex flex-col gap-3">
                      <SpringPanelTransition panelKey={selectedTool.id} className="flex min-h-0 flex-1 flex-col gap-3">
                        <p className="shrink-0 text-sm leading-6 text-secondary">{selectedTool.description}</p>

                        {selectedTool.id === 'pixel-paint' && (
                          <SpringLayoutGroup id="custom-tools-pixel">
                            <div className="tools-pixel-layout grid min-w-0 flex-1 gap-4 lg:grid-cols-[minmax(13.5rem,18.5rem)_minmax(14rem,1fr)] xl:grid-cols-[minmax(16rem,21.5rem)_minmax(16.5rem,1fr)]">
                              <SpringReflow className="tools-pixel-canvas-col flex min-w-0 flex-col gap-2.5">
                                <div className="tools-pixel-grid grid aspect-square w-full max-w-[26rem] touch-none select-none gap-px overflow-hidden rounded-[var(--app-radius-md)] border border-[var(--app-border)]" style={{ gridTemplateColumns: `repeat(${GRID_SIZE}, minmax(0, 1fr))` }} role="grid" aria-label="24×24 点阵">
                                  {Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, idx) => {
                                    const x = idx % GRID_SIZE, y = Math.floor(idx / GRID_SIZE), painted = cells[`${x}:${y}`]
                                    return (
                                      <button
                                        key={idx} type="button" aria-label={`格子 ${x},${y}`} title={`${x},${y}`}
                                        onPointerDown={() => { isPainting.current = true; paintCell(x, y) }}
                                        onPointerEnter={() => { if (isPainting.current) paintCell(x, y) }}
                                        className="aspect-square min-h-0 border-0 p-0 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--app-accent)]"
                                        style={{ background: painted === undefined ? 'var(--app-surface-muted)' : PALETTE[painted] }}
                                      />
                                    )
                                  })}
                                </div>
                                <div className="flex flex-wrap items-center gap-3">
                                  <Button variant="secondary" size="sm" icon={<Eraser size={15} aria-hidden="true" />} onClick={() => setConfirmClearOpen(true)} disabled={cellCount === 0}>清空点阵</Button>
                                  <span className="min-w-[6.5ch] text-xs tabular-nums text-tertiary">{keepNumberWithUnit(`已填 ${cellCount} 格`)}</span>
                                </div>
                              </SpringReflow>
                              <SpringReflow className="flex min-w-0 flex-col gap-3">
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-medium text-secondary">色板</span>
                                    <span className="min-w-[5ch] text-right text-xs tabular-nums text-tertiary">当前 {color}</span>
                                  </div>
                                  <div className="grid grid-cols-10 gap-1" role="group" aria-label="色板序号">
                                    {PALETTE.map((background, idx) => (
                                      <button
                                        key={idx} type="button" aria-label={`色板 ${idx}`} aria-pressed={color === idx} title={`色板 ${idx}`}
                                        onClick={() => setColor(idx)}
                                        className={`aspect-square w-full max-w-7 rounded-md border transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] ${color === idx ? 'scale-110 border-[var(--app-accent)]' : 'border-[var(--app-border)]'}`}
                                        style={{ background }}
                                      />
                                    ))}
                                  </div>
                                </div>
                                <div className="flex items-center justify-between gap-4 rounded-[var(--app-radius-md)] surface-soft px-3 py-2.5">
                                  <label htmlFor="pixel-paint-swipe" className="text-sm font-medium text-primary">同色同行拖动填色</label>
                                  <Switch id="pixel-paint-swipe" label="同色同行拖动填色" checked={swipe} onChange={setSwipe} compact />
                                </div>
                                <Input label="每格额外等待（毫秒）" type="number" value={gridDelay} onChange={v => setGridDelay(Number(v) || 0)} hint="默认 0，触控不稳定时调大" />
                              </SpringReflow>
                            </div>
                          </SpringLayoutGroup>
                        )}

                        {selectedTool.id === 'auto-raise-potential' && (
                          <div className="flex items-center justify-between gap-4 rounded-[var(--app-radius-md)] surface-soft px-3.5 py-3">
                            <div className="min-w-0">
                              <label htmlFor="auto-raise-potential-normal-token" className="text-sm font-medium text-primary">使用普通信物继续</label>
                              <p className="text-xs text-tertiary">中坚信物不足时生效</p>
                            </div>
                            <Switch id="auto-raise-potential-normal-token" label="中坚信物不足时使用普通信物继续" checked={useNormalToken} onChange={setUseNormalToken} />
                          </div>
                        )}

                        {selectedTool.id === 'event-shop-blacklist' && (
                          <div className="min-w-0">
                            <label className="mb-1.5 block text-sm font-medium text-primary" htmlFor="custom-tool-blacklist">不购买的商品名</label>
                            <textarea id="custom-tool-blacklist" className="app-input app-scroll-stable control-surface !h-auto !min-h-28 w-full resize-y px-3 py-2 text-sm" value={blacklistText} onChange={e => setBlacklistText(e.target.value)} placeholder="每行一个商品名，例如：固源岩" />
                            <p className="mt-1.5 text-xs leading-5 text-tertiary">按包含匹配跳过，最多 100{'\u00A0'}项</p>
                          </div>
                        )}

                        {selectedTool.id === 'stronghold-protocol' && (
                          <div className="flex min-w-0 flex-col gap-3">
                            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                              <Select
                                label="运行模式"
                                value={strongholdMode}
                                onChange={v => setStrongholdMode(v === 'score' ? 'score' : 'badge')}
                                options={[
                                  { value: 'badge', label: '刷策略角标（完整通关）' },
                                  { value: 'score', label: '刷等级分（放生速通）' },
                                ]}
                              />
                              {strongholdMode === 'badge' && (
                                <Select
                                  label="角标目标"
                                  value={strongholdTarget}
                                  onChange={v => setStrongholdTarget(v === '6' ? '6' : '3')}
                                  options={[
                                    { value: '3', label: '金色角标（单策略 3 次）' },
                                    { value: '6', label: '彩色角标（单策略 6 次）' },
                                  ]}
                                />
                              )}
                            </div>

                            {strongholdMode === 'badge' && (
                              <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                                <Input
                                  label="目标通关次数"
                                  type="number"
                                  value={strongholdRuns}
                                  onChange={v => setStrongholdRuns(Math.max(1, Math.min(999, Number(v) || 1)))}
                                  hint="1-999，默认 60"
                                />
                                <Input
                                  label="最大尝试次数"
                                  type="number"
                                  value={strongholdAttempts}
                                  onChange={v => setStrongholdAttempts(Math.max(0, Math.min(999, Number(v) || 0)))}
                                  hint="0 表示不限次数"
                                />
                              </div>
                            )}

                            <p className="surface-soft rounded-[var(--app-radius-md)] px-3.5 py-2.5 text-xs leading-5 text-secondary">
                              第 3 期「规程」：启动前请先在游戏内进入卫戍协议「极速模拟」界面，并确认已使用默认装扮。
                            </p>
                          </div>
                        )}

                        {selectedTool.id === 'yellow-ticket-store' && (
                          <div className="flex min-w-0 flex-col gap-2.5">
                            <div className="flex items-center justify-between gap-4 rounded-[var(--app-radius-md)] surface-soft px-3.5 py-3">
                              <div className="min-w-0">
                                <label htmlFor="yellow-ticket-headhunting" className="text-sm font-medium text-primary">兑换全部寻访凭证（258 黄票）</label>
                                <p className="text-xs text-tertiary">仅在高级凭证 ≥ 258 时执行，防止半途买断档</p>
                              </div>
                              <Switch id="yellow-ticket-headhunting" label="兑换黄票寻访凭证" checked={yellowHeadhunting} onChange={setYellowHeadhunting} />
                            </div>
                            <div className="flex items-center justify-between gap-4 rounded-[var(--app-radius-md)] surface-soft px-3.5 py-3">
                              <div className="min-w-0">
                                <label htmlFor="yellow-ticket-module" className="text-sm font-medium text-primary">兑换模组数据块</label>
                                <p className="text-xs text-tertiary">同时勾选两项时将启用 sequential 模式按顺序连续兑换</p>
                              </div>
                              <Switch id="yellow-ticket-module" label="兑换黄票模组数据块" checked={yellowModuleBlock} onChange={setYellowModuleBlock} />
                            </div>
                          </div>
                        )}

                        {(selectedTool.id === 'material-synthesis' || selectedTool.id === 'cursed-relic' || selectedTool.id === 'green-ticket-store' || selectedTool.id === 'red-ticket-store') && (
                          <p className="surface-soft rounded-[var(--app-radius-md)] p-3 text-xs leading-5 text-tertiary">无需配置参数</p>
                        )}
                      </SpringPanelTransition>

                      <SpringPresence show={Boolean(lastResult)} preset="collapse" spring="collapse" presenceKey="custom-tools-result" className="shrink-0">
                        <pre className="app-scroll-stable max-h-40 overflow-auto rounded-[var(--app-radius-md)] bg-[var(--app-surface-muted)] p-3 text-xs leading-5 tabular-nums text-secondary">{lastResult}</pre>
                      </SpringPresence>
                    </CardContent>
                  </Card>
                </SpringReflow>
              )}
            </div>
          </SpringLayoutGroup>
        )}
      </div>

      <ConfirmDialog
        isOpen={confirmClearOpen} onClose={() => setConfirmClearOpen(false)} onConfirm={() => setCells({})}
        title="清空点阵？" message={keepNumberWithUnit(`将清除当前已填的 ${cellCount} 格点阵，此操作无法撤销。`)} confirmText="清空" variant="danger"
      />
    </div>
  )
}
