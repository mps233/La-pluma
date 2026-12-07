import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import '../styles/pages/logs.css'
import { GlassSegmented } from '@/components/glass'
import { getErrorMessageOr } from '@/utils/errorMessage'
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Download,
  FileText,
  List,
  Search,
  Trash2,
  X,
} from '@/icons'
import { maaApi } from '../services/api'
import { useRunStore } from '@/state'
import { useSwipeModeTrack } from '../hooks/useSwipeModeTrack'
import {
  PageHeader,
  Card,
  CardHeader,
  CardContent,
  Button,
  IconButton,
  Select,
  Input,
  Loading,
  SmoothPanel,
  Switch,
  SwipeModePager,
} from './common'
import { ConfirmDialog } from './common/Modal'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import { summarizeMaaCliMessage, summarizeMaaCliSummaryBlock } from '../utils/maaLogSummary'
import { keepNumberWithUnit } from '../utils/typography'
import type { LogEntry, LogFile } from '@/types/components'

type LogFilter = 'all' | LogEntry['level']
type LogContentMode = 'summary' | 'raw'
type ConfirmAction = 'clear' | 'cleanup'
type Notice = { type: 'success' | 'error'; text: string }
type VisibleLog = LogEntry & { count: number }

const LOG_LEVELS: LogEntry['level'][] = ['ERROR', 'WARN', 'INFO', 'DEBUG']
const LOG_SCROLL_EDGE_THRESHOLD = 16
const REALTIME_LOG_WINDOW = 500
const REALTIME_LOG_POLL_MS = 2_000
const FULL_RESYNC_AFTER_EMPTY_POLLS = 20
const CONTENT_MODE_OPTIONS: ReadonlyArray<{ id: LogContentMode; label: string; description: string }> = [
  { id: 'summary', label: '摘要', description: '关键事件' },
  { id: 'raw', label: '原始', description: '完整内容' },
]
const LOG_LEVEL_ALIASES: Record<string, LogEntry['level']> = {
  ERR: 'ERROR',
  ERROR: 'ERROR',
  WRN: 'WARN',
  WARN: 'WARN',
  WARNING: 'WARN',
  INF: 'INFO',
  INFO: 'INFO',
  DBG: 'DEBUG',
  DEBUG: 'DEBUG',
  TRC: 'DEBUG',
  TRACE: 'DEBUG',
}

function normalizeLevel(value: unknown): LogEntry['level'] {
  const rawLevel = String(value || '').toUpperCase()
  const level = LOG_LEVEL_ALIASES[rawLevel] || rawLevel as LogEntry['level']
  return LOG_LEVELS.includes(level) ? level : 'INFO'
}

function formatLogTime(value: unknown): string {
  const date = new Date(String(value || ''))
  if (Number.isNaN(date.getTime())) return ''

  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map(part => part.toString().padStart(2, '0'))
    .join(':')
}

function parseRealtimeLog(value: unknown): LogEntry {
  const log = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const message = String(log.message ?? '')
  const parsedOutput = parseHistoryLine(message)
  const metadata = {
    ...(typeof log.sequence === 'number' ? { sequence: log.sequence } : {}),
    ...(typeof log.runId === 'string' || log.runId === null ? { runId: log.runId as string | null } : {}),
    ...(typeof log.operationId === 'string' || log.operationId === null
      ? { operationId: log.operationId as string | null }
      : {}),
  }
  if (parsedOutput.time) return { ...parsedOutput, ...metadata }

  return {
    time: formatLogTime(log.time),
    level: normalizeLevel(log.level),
    message,
    ...metadata,
  }
}

function parseHistoryLine(line: string): LogEntry {
  const bracketedMatch = line.match(/^\[(\d{4}-\d{2}-\d{2} (\d{2}:\d{2}:\d{2})(?:\.\d+)?)\]\[([A-Za-z]+)\](?:\[[^\]]*\])*\s*(.*)$/)
  if (bracketedMatch) {
    return {
      time: bracketedMatch[2] || '',
      level: normalizeLevel(bracketedMatch[3]),
      message: bracketedMatch[4] || line,
    }
  }

  const match = line.match(/\[(\d{4}-\d{2}-\d{2} (\d{2}:\d{2}:\d{2})) (\w+)\] (.+)/)
  if (!match) return { time: '', level: 'INFO', message: line }

  return {
    time: match[2] || '',
    level: normalizeLevel(match[3]),
    message: match[4] || line,
  }
}

const TASK_NAMES: Record<string, string> = {
  StartUp: '启动游戏',
  CloseDown: '关闭游戏',
  Fight: '作战',
  Award: '领取奖励',
  Mall: '信用商店',
  Recruit: '自动公招',
  Infrast: '基建换班',
  Depot: '仓库识别',
  Roguelike: '集成战略',
  ReclamationAlgorithm: '生息演算',
  Copilot: '作业执行',
  SSSCopilot: '保全作业',
}

function getTaskName(value: unknown): string {
  const name = String(value || '').trim()
  return TASK_NAMES[name] || name.replace(/Task(?:Plugin)?$/, '') || '未知任务'
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function readText(record: Record<string, unknown>, key: string): string | null {
  const value = record[key]
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function readNumber(record: Record<string, unknown>, key: string): number | null {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function summarizeStageClear(marker: unknown): string | null {
  switch (marker) {
    case 'StageDrops-Stars-3':
      return '三星通关'
    case 'StageDrops-Adverse':
    case 'StageDrops-Stars-Adverse':
      return '险情通关'
    default:
      return null
  }
}

function summarizeCopilotFileLoad(details: Record<string, unknown>): string {
  const stage = readText(details, 'stage_name')
  const file = readText(details, 'file_name')
  if (stage && file) return `开始作业：${stage}（${file}）`
  if (stage) return `开始作业：${stage}`
  if (file) return `开始作业：${file}`
  return '开始加载作业文件'
}

function summarizeCopilotAction(details: Record<string, unknown>): string {
  const target = readText(details, 'target')
  const elapsed = readNumber(details, 'elapsed_time')
  if (target && elapsed !== null) return `战斗进行中：${target} · 已用 ${elapsed}ms`
  if (target) return `战斗进行中：${target}`
  if (elapsed !== null) return `战斗进行中 · 已用 ${elapsed}ms`
  return '战斗进行中'
}

function summarizeStageDrops(details: Record<string, unknown>): string | null {
  const drops = Array.isArray(details.drops) ? details.drops : []
  const parts: string[] = []
  for (const item of drops) {
    const record = asRecord(item)
    const name = readText(record, 'itemName') || readText(record, 'item_name')
    if (!name) continue
    const quantity = readNumber(record, 'quantity') ?? readNumber(record, 'count')
    parts.push(quantity !== null ? `${name} ×${quantity}` : name)
  }
  return parts.length ? `掉落：${parts.join('、')}` : null
}

function summarizeRoguelikeSettlement(details: Record<string, unknown>): string {
  const floor = readNumber(details, 'floor')
  const step = readNumber(details, 'step')
  const recruit = readNumber(details, 'recruit')
  const score = readNumber(details, 'score')
  const progress = [
    floor !== null ? `${floor}层` : null,
    step !== null ? `${step}步` : null,
  ].filter(Boolean).join(' ')
  const parts = [
    progress || null,
    recruit !== null ? `招募 ${recruit}` : null,
    score !== null ? `得分 ${score}` : null,
  ].filter(Boolean)
  return parts.length ? `肉鸽结算：${parts.join(' · ')}` : '肉鸽结算完成'
}

function summarizeCallback(log: LogEntry): LogEntry | null {
  const match = log.message.match(/^Assistant::append_callback \| (\w+)\s+(\{.*\})$/)
  if (!match) return null

  let payload: Record<string, unknown>
  try {
    payload = asRecord(JSON.parse(match[2] || '{}'))
  } catch {
    return log
  }

  const event = match[1]
  const details = asRecord(payload.details)
  const taskName = getTaskName(payload.taskchain || payload.subtask || payload.class)

  switch (event) {
    case 'TaskChainStart':
      return { ...log, message: `任务开始：${taskName}` }
    case 'TaskChainCompleted':
      return { ...log, message: `任务完成：${taskName}` }
    case 'TaskChainError':
      return { ...log, level: 'ERROR', message: `任务失败：${taskName}` }
    case 'SubTaskError':
      return { ...log, level: 'ERROR', message: `执行步骤失败：${taskName}` }
    case 'AllTasksCompleted':
    case 'SubTaskCompleted':
      return null
    case 'SubTaskStart': {
      const stageClear = summarizeStageClear(details.task)
      if (stageClear) return { ...log, message: stageClear }
      if (typeof details.task === 'string' && details.task.endsWith('FightMissionFailed')) {
        return { ...log, level: 'ERROR', message: '作战失败' }
      }
      return null
    }
    case 'SubTaskExtraInfo': {
      const stageClear = summarizeStageClear(payload.what)
      if (stageClear) return { ...log, message: stageClear }
      switch (payload.what) {
        case 'DepotInfo':
          return { ...log, message: '仓库识别数据已生成' }
        case 'CopilotListLoadTaskFileSuccess':
          return { ...log, message: summarizeCopilotFileLoad(details) }
        case 'CopilotAction':
          return { ...log, message: summarizeCopilotAction(details) }
        case 'StageDrops': {
          const drops = summarizeStageDrops(details)
          return drops ? { ...log, message: drops } : null
        }
        case 'RoguelikeSettlement':
          return { ...log, message: summarizeRoguelikeSettlement(details) }
        case 'RoguelikeInvestment': {
          const count = readNumber(details, 'count')
          const deposit = readNumber(details, 'deposit')
          const depositText = deposit !== null && deposit >= 0 ? `（存款 ${deposit}）` : ''
          if (count !== null && count >= 0) return { ...log, message: `投资：${count}${depositText}` }
          return { ...log, message: depositText ? `投资完成${depositText}` : '投资完成' }
        }
        case 'RoguelikeEvent': {
          const eventName = readText(details, 'name')
          return eventName ? { ...log, message: `事件：${eventName}` } : null
        }
        default:
          return null
      }
    }
    case 'AsyncCallInfo':
      if (payload.what !== 'Connect') return null
      return {
        ...log,
        message: details.ret === true
          ? `设备连接完成${details.cost ? `，耗时 ${details.cost} ms` : ''}`
          : '设备连接失败',
        level: details.ret === true ? log.level : 'ERROR',
      }
    case 'ConnectionInfo':
      switch (payload.what) {
        case 'Connected':
          return { ...log, message: `设备连接成功${details.address ? `：${details.address}` : ''}` }
        case 'ResolutionGot':
        case 'ResolutionInfo':
          return details.width && details.height
            ? { ...log, message: `设备分辨率：${details.width} x ${details.height}` }
            : null
        case 'FastestWayToScreencap':
          return details.method
            ? { ...log, message: `已选择截图方式：${details.method}${details.cost ? `（${details.cost} ms）` : ''}` }
            : null
        default:
          return null
      }
    default:
      return null
  }
}

function summarizeLogInner(log: LogEntry): LogEntry | null {
  if (log.level === 'DEBUG' || !log.time) return null

  const callback = summarizeCallback(log)
  if (log.message.startsWith('Assistant::append_callback |')) return callback

  const message = log.message.trim()
  if (!message || /^[{}"]/.test(message) || message.startsWith('{')) return null

  if (/^执行命令:\s+maa\s+(?:dir log|activity\b)/.test(message)) return null

  const stateUpdate = message.match(/^任务状态更新:\s+(\{.*\})$/)
  if (stateUpdate) {
    try {
      const state = asRecord(JSON.parse(stateUpdate[1] || '{}'))
      return state.isRunning === true
        ? { ...log, message: `任务开始：${getTaskName(state.taskName || state.taskType)}` }
        : { ...log, message: '任务执行结束' }
    } catch {
      return null
    }
  }

  const rawOutput = message.startsWith('stdout:') ? message.slice(7).trim() : null
  const cliSummary = rawOutput !== null
    ? summarizeMaaCliSummaryBlock(rawOutput)
    : summarizeMaaCliSummaryBlock(message)
  if (cliSummary) {
    return { ...log, message: cliSummary.message, level: cliSummary.level || log.level }
  }

  const cliMessage = summarizeMaaCliMessage(message)
  if (cliMessage) {
    return { ...log, message: cliMessage.message, level: cliMessage.level || log.level }
  }

  const commandStart = message.match(/^执行命令:\s+maa\s+(\w+)(?:\s+.*?)?,\s*等待完成:\s*(?:true|false)$/)
  if (commandStart) {
    const commandNames: Record<string, string> = {
      run: '自动化任务',
      startup: '启动游戏',
      fight: '理智作战',
      roguelike: '集成战略',
      copilot: '作业执行',
    }
    return { ...log, message: `开始执行：${commandNames[commandStart[1] || ''] || commandStart[1]}` }
  }

  const commandEnd = message.match(/^命令执行完成:\s+maa\s+(.+?),\s*退出码:\s*(-?\d+)$/)
  if (commandEnd) {
    const exitCode = Number(commandEnd[2])
    return {
      ...log,
      level: exitCode === 0 ? log.level : 'ERROR',
      message: exitCode === 0 ? 'MAA 命令执行完成' : `MAA 命令执行失败，退出码 ${exitCode}`,
    }
  }

  if (message.startsWith('临时任务文件已创建:')) return null
  if (message.startsWith('stdout:')) return { ...log, message: `MAA 输出：${message.slice(7).trim()}` }
  if (message.startsWith('stderr:')) return { ...log, level: 'WARN', message: `MAA 提示：${message.slice(7).trim()}` }

  const queuedTask = message.match(/^append_task\s+(\w+)\s*\{?$/)
  if (queuedTask) return { ...log, message: `任务已加入队列：${getTaskName(queuedTask[1])}` }

  if (message === 'Start | block') return { ...log, message: '任务执行开始' }
  if (message === 'Stop | block') return { ...log, message: '任务执行结束' }
  if (message.startsWith('timeout when waiting socket connection')) {
    return { ...log, level: 'WARN', message: '截图通道连接超时，正在切换备用方案' }
  }
  if (message.startsWith('Killing child `')) {
    return { ...log, level: 'ERROR', message: '已终止超时的截图进程' }
  }
  if (message.startsWith('Call `') && message.endsWith('failed')) {
    return { ...log, level: 'WARN', message: 'ADB 调用失败，正在尝试备用方案' }
  }
  if (message === 'data is empty!') {
    return { ...log, level: 'WARN', message: '截图数据为空，正在切换备用方案' }
  }

  const noisyInfo = /^(Call `|record path |load |already loaded |load ret |set_instance_option |append_task \| task_id|Candidate templates count:|Item id:|command server start |touch_program |pipe str|minitouch key props|adb -s |Try to find |Raw\w+ is not supported|screencap_end_of_line|Encode cost |The fastest way is )/
  if (log.level === 'INFO' && noisyInfo.test(message)) return null

  return { ...log, message }
}

function summarizeLog(log: LogEntry): LogEntry | null {
  const summarized = summarizeLogInner(log)
  return summarized
    ? { ...summarized, rawMessage: log.rawMessage ?? log.message }
    : null
}

interface LogModeCardProps {
  active: boolean
  title: string
  count: number
  viewingHistory: boolean
  onBackToRealtime: () => void
  selectedFile: LogFile | null
  loading: boolean
  activeError: string | null
  logsCount: number
  visibleLogs: VisibleLog[]
  summaryEmpty: boolean
  filteredEmpty: boolean
  autoScroll: boolean
  atLogTop: boolean
  atLogBottom: boolean
  newLogCount: number
  collapseRepeats: boolean
  containerRef: RefObject<HTMLDivElement | null>
  onScroll: () => void
  onRetry: () => void
  onJumpToLatest: () => void
}

/**
 * One content-mode log card. Both cards stay mounted in the mode track so the
 * incoming card is visible while swiping; only the active card owns the scroll
 * container and aria-controls target.
 */
function LogModeCard({
  active,
  title,
  count,
  viewingHistory,
  onBackToRealtime,
  selectedFile,
  loading,
  activeError,
  logsCount,
  visibleLogs,
  summaryEmpty,
  filteredEmpty,
  autoScroll,
  atLogTop,
  atLogBottom,
  newLogCount,
  collapseRepeats,
  containerRef,
  onScroll,
  onRetry,
  onJumpToLatest,
}: LogModeCardProps) {
  return (
    <Card className="log-card min-w-0" padding="none" smoothCorners>
      <CardHeader
        title={title}
        actions={(
          <div className="log-console-heading-actions">
            <span className="log-count">{keepNumberWithUnit(`${count} 条`)}</span>
            {viewingHistory && (
              <Button
                onClick={onBackToRealtime}
                variant="outline"
                size="sm"
                icon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
              >
                返回实时
              </Button>
            )}
          </div>
        )}
      />
      <CardContent className="log-console-content">
        {viewingHistory && selectedFile && (
          <div className="surface-soft mb-3 flex min-w-0 items-center gap-2 rounded-xl px-3 py-2 text-xs text-secondary">
            <FileText className="h-4 w-4 shrink-0 text-tertiary" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate font-medium text-primary" title={selectedFile.name}>
              {selectedFile.name}
            </span>
            <span className="hidden shrink-0 text-tertiary sm:inline">
              {(selectedFile.size / 1024).toFixed(2)} KB
            </span>
          </div>
        )}
        {loading ? (
          <div id={active ? 'log-console-panel' : undefined} className="log-console" aria-busy="true">
            <div className="flex min-h-full items-center justify-center font-sans">
              <Loading text="正在读取日志..." />
            </div>
          </div>
        ) : (
          <div className="log-console-frame">
            <div
              id={active ? 'log-console-panel' : undefined}
              ref={active ? containerRef : undefined}
              className="log-console focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]"
              role="log"
              aria-label="日志内容"
              aria-live={active && autoScroll && !viewingHistory ? 'polite' : 'off'}
              aria-relevant="additions text"
              tabIndex={0}
              onScroll={active ? onScroll : undefined}
            >
              {activeError && (
                <div
                  className={`log-console-state is-error flex-wrap ${logsCount > 0 ? 'status-danger m-3 !min-h-0 !justify-start !p-3 text-left font-sans text-sm' : ''}`}
                  role="alert"
                >
                  <AlertCircle className="h-5 w-5" aria-hidden="true" />
                  <span>{activeError}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onRetry}
                  >
                    重新加载
                  </Button>
                </div>
              )}
              {!activeError && logsCount === 0 && (
                <div className="log-console-state">
                  <FileText className="h-5 w-5" aria-hidden="true" />
                  <span>{viewingHistory ? '这个日志文件没有内容' : '暂无实时日志，等待任务执行'}</span>
                </div>
              )}
              {!activeError && summaryEmpty && (
                <div className="log-console-state">
                  <FileText className="h-5 w-5" aria-hidden="true" />
                  <span>当前日志没有需要关注的事件</span>
                </div>
              )}
              {!activeError && filteredEmpty && (
                <div className="log-console-state">
                  <Search className="h-5 w-5" aria-hidden="true" />
                  <span>没有符合当前筛选条件的日志</span>
                </div>
              )}
              {visibleLogs.map((log, index) => (
                <div className="log-row" key={typeof log.sequence === 'number'
                  ? `seq-${log.sequence}`
                  : `${log.time}-${log.level}-${log.message}-${index}`}>
                  <div className="log-row-meta">
                    {log.time && <time>{log.time}</time>}
                    <span className={`log-level is-${log.level.toLowerCase()}`}>{log.level}</span>
                  </div>
                  <div className="log-message">
                    <span>{keepNumberWithUnit(log.message)}</span>
                    {collapseRepeats && log.count > 1 && <span className="log-repeat">x{log.count}</span>}
                    {log.rawMessage && log.rawMessage !== log.message && (
                      <details className="log-row-details">
                        <summary>原文</summary>
                        <pre>{log.rawMessage}</pre>
                      </details>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className={`log-console-fade is-top${atLogTop ? '' : ' is-visible'}`} aria-hidden="true" />
            <div className={`log-console-fade is-bottom${atLogBottom ? '' : ' is-visible'}`} aria-hidden="true" />
            {!atLogBottom && (
              <div className="log-console-jump">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  icon={<ArrowDown className="h-4 w-4" aria-hidden="true" />}
                  onClick={onJumpToLatest}
                >
                  {viewingHistory ? '回到底部' : newLogCount > 0 ? keepNumberWithUnit(`回到最新 · ${newLogCount} 条`) : '回到最新'}
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export default function LogViewer() {
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [autoScroll, setAutoScroll] = useState(true)
  const [atLogTop, setAtLogTop] = useState(true)
  const [atLogBottom, setAtLogBottom] = useState(true)
  const [newLogCount, setNewLogCount] = useState(0)
  const priorLogsLengthRef = useRef(0)
  const clearedThroughSequenceRef = useRef(0)
  const [contentMode, setContentMode] = useState<LogContentMode>('summary')
  const [filter, setFilter] = useState<LogFilter>('all')
  const [search, setSearch] = useState('')
  const [collapseRepeats, setCollapseRepeats] = useState(true)
  const [runOnly, setRunOnly] = useState(false)
  const currentRunId = useRunStore(state => state.run?.runId ?? null)
  const [historyFiles, setHistoryFiles] = useState<LogFile[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedFile, setSelectedFile] = useState<LogFile | null>(null)
  const [viewingHistory, setViewingHistory] = useState(false)
  const [realtimeError, setRealtimeError] = useState<string | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const logContainerRef = useRef<HTMLDivElement>(null)
  const logModeRef = useRef<HTMLDivElement>(null)
  const viewingHistoryRef = useRef(false)
  const mountedRef = useRef(true)
  const realtimeAbortRef = useRef<AbortController | null>(null)
  const realtimeRequestIdRef = useRef(0)
  const latestSequenceRef = useRef(0)
  const emptyIncrementalPollsRef = useRef(0)
  const historyRequestIdRef = useRef(0)

  const updateLogScrollState = useCallback(() => {
    const container = logContainerRef.current
    if (!container) return
    const nextAtTop = container.scrollTop <= LOG_SCROLL_EDGE_THRESHOLD
    const nextAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight <= LOG_SCROLL_EDGE_THRESHOLD
    setAtLogTop(current => current === nextAtTop ? current : nextAtTop)
    setAtLogBottom(current => current === nextAtBottom ? current : nextAtBottom)
    if (!nextAtBottom && !viewingHistoryRef.current) {
      setAutoScroll(current => current ? false : current)
    } else if (nextAtBottom && !viewingHistoryRef.current) {
      setAutoScroll(true)
      setNewLogCount(0)
    }
  }, [])

  const scrollToLatest = useCallback(() => {
    const container = logContainerRef.current
    if (!container) return
    container.scrollTop = container.scrollHeight
    setAutoScroll(true)
    setNewLogCount(0)
    setAtLogBottom(true)
    setAtLogTop(container.scrollHeight <= container.clientHeight)
    container.focus({ preventScroll: true })
  }, [])

  const loadRealtimeLogs = useCallback(async () => {
    if (viewingHistoryRef.current || document.hidden || realtimeAbortRef.current) return

    const controller = new AbortController()
    const requestId = ++realtimeRequestIdRef.current
    const afterSequence = latestSequenceRef.current
    realtimeAbortRef.current = controller

    try {
      const result = await maaApi.getRealtimeLogs(200, controller.signal, afterSequence)
      if (!result.success) throw new Error(result.message || '实时日志请求失败')

      if (
        mountedRef.current
        && requestId === realtimeRequestIdRef.current
        && !viewingHistoryRef.current
        && !document.hidden
      ) {
        const values = Array.isArray(result.data) ? result.data : []
        const parsed = values
          .map(parseRealtimeLog)
          .filter(log => typeof log.sequence !== 'number' || log.sequence > clearedThroughSequenceRef.current)

        if (afterSequence > 0) {
          if (parsed.length === 0) {
            // No new entries: skip the state replacement, list diff and scroll
            // write entirely. Periodically fall back to a full window so a
            // server restart (sequence reset) can resynchronize.
            emptyIncrementalPollsRef.current += 1
            if (emptyIncrementalPollsRef.current >= FULL_RESYNC_AFTER_EMPTY_POLLS) {
              emptyIncrementalPollsRef.current = 0
              latestSequenceRef.current = 0
            }
            setRealtimeError(null)
            return
          }
          emptyIncrementalPollsRef.current = 0
          setLogs(previous => {
            const seen = new Set<number>()
            for (const entry of previous) {
              if (typeof entry.sequence === 'number') seen.add(entry.sequence)
            }
            const fresh = parsed.filter(entry => {
              if (typeof entry.sequence !== 'number') return true
              if (seen.has(entry.sequence)) return false
              seen.add(entry.sequence)
              return true
            })
            if (fresh.length === 0) return previous

            const merged = previous.concat(fresh)
            return merged.length > REALTIME_LOG_WINDOW
              ? merged.slice(merged.length - REALTIME_LOG_WINDOW)
              : merged
          })
        } else {
          emptyIncrementalPollsRef.current = 0
          setLogs(parsed)
        }

        const newestSequence = parsed.reduce((max, log) => (
          typeof log.sequence === 'number' ? Math.max(max, log.sequence) : max
        ), 0)
        if (newestSequence > 0) {
          latestSequenceRef.current = Math.max(latestSequenceRef.current, newestSequence)
        }
        setRealtimeError(null)
      }
    } catch (error) {
      if (
        mountedRef.current
        && !controller.signal.aborted
        && requestId === realtimeRequestIdRef.current
        && !viewingHistoryRef.current
      ) {
        setRealtimeError(getErrorMessageOr(error, '暂时无法获取实时日志'))
      }
    } finally {
      if (realtimeAbortRef.current === controller) realtimeAbortRef.current = null
    }
  }, [])

  const loadHistoryFiles = useCallback(async () => {
    try {
      const result = await maaApi.getLogFiles()
      if (!result.success) throw new Error(result.message || '历史日志请求失败')
      if (!mountedRef.current) return

      setHistoryFiles(Array.isArray(result.data) ? result.data : [])
      setHistoryError(null)
    } catch (error) {
      if (mountedRef.current) {
        setHistoryError(getErrorMessageOr(error, '暂时无法获取历史日志'))
      }
    }
  }, [])

  const stopRealtimeRequest = useCallback(() => {
    realtimeRequestIdRef.current += 1
    realtimeAbortRef.current?.abort()
    realtimeAbortRef.current = null
  }, [])

  const viewHistoryFile = async (file: LogFile) => {
    const requestId = ++historyRequestIdRef.current
    viewingHistoryRef.current = true
    stopRealtimeRequest()
    setViewingHistory(true)
    setSelectedFile(file)
    setAutoScroll(false)
    setLoading(true)
    setRealtimeError(null)
    setHistoryError(null)

    try {
      const result = await maaApi.readLogFile(file.path, 1000)
      if (!result.success) throw new Error(result.message || '读取日志文件失败')
      if (!mountedRef.current || !viewingHistoryRef.current || requestId !== historyRequestIdRef.current) return

      const content = typeof result.data?.content === 'string' ? result.data.content : ''
      setLogs(content.split('\n').filter((line: string) => line.trim()).map(parseHistoryLine))
    } catch (error) {
      if (!mountedRef.current || !viewingHistoryRef.current || requestId !== historyRequestIdRef.current) return
      setLogs([])
      setHistoryError(getErrorMessageOr(error, '读取日志文件失败'))
    } finally {
      if (mountedRef.current && requestId === historyRequestIdRef.current) setLoading(false)
    }
  }

  const backToRealtime = () => {
    historyRequestIdRef.current += 1
    viewingHistoryRef.current = false
    setViewingHistory(false)
    setSelectedFile(null)
    setAutoScroll(true)
    setHistoryError(null)
    setLoading(false)
    setLogs([])
    latestSequenceRef.current = 0
    emptyIncrementalPollsRef.current = 0
    void loadRealtimeLogs()
  }

  useEffect(() => {
    mountedRef.current = true
    void loadHistoryFiles()
    void loadRealtimeLogs()

    const intervalId = window.setInterval(() => void loadRealtimeLogs(), REALTIME_LOG_POLL_MS)
    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopRealtimeRequest()
      } else if (!viewingHistoryRef.current) {
        void loadRealtimeLogs()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      mountedRef.current = false
      window.clearInterval(intervalId)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      stopRealtimeRequest()
    }
  }, [loadHistoryFiles, loadRealtimeLogs, stopRealtimeRequest])

  useEffect(() => {
    const container = logContainerRef.current
    if (!container || !autoScroll || viewingHistory) return
    container.scrollTop = container.scrollHeight
    setAtLogBottom(true)
    setAtLogTop(container.scrollHeight <= container.clientHeight)
  }, [logs, autoScroll, viewingHistory, contentMode])

  useEffect(() => {
    const buttons = logModeRef.current?.querySelectorAll<HTMLButtonElement>(
      '[role="radiogroup"] > [role="radio"]',
    )
    buttons?.forEach(button => button.setAttribute('aria-controls', 'log-console-panel'))
  }, [])

  const readableLogsByMode = useMemo<Record<LogContentMode, LogEntry[]>>(() => {
    const summary = logs.map(summarizeLog).filter((log): log is LogEntry => log !== null)
    return { summary, raw: logs }
  }, [logs])

  const filteredLogsByMode = useMemo<Record<LogContentMode, LogEntry[]>>(() => {
    const query = search.trim().toLocaleLowerCase('zh-CN')
    const filterMode = (source: LogEntry[]) => source.filter(log => {
      const matchesLevel = filter === 'all' || log.level === filter
      const matchesSearch = !query || `${log.time} ${log.level} ${log.message}`.toLocaleLowerCase('zh-CN').includes(query)
      const matchesRun = !runOnly || !currentRunId || log.runId === currentRunId
      return matchesLevel && matchesSearch && matchesRun
    })
    return {
      summary: filterMode(readableLogsByMode.summary),
      raw: filterMode(readableLogsByMode.raw),
    }
  }, [currentRunId, filter, readableLogsByMode, runOnly, search])

  const visibleLogsByMode = useMemo<Record<LogContentMode, VisibleLog[]>>(() => {
    const collapse = (source: LogEntry[]): VisibleLog[] => {
      if (!collapseRepeats) return source.map(log => ({ ...log, count: 1 }))
      return source.reduce<VisibleLog[]>((entries, log) => {
        const previous = entries[entries.length - 1]
        if (previous && previous.level === log.level && previous.message === log.message
          && previous.runId === log.runId && previous.operationId === log.operationId) {
          previous.count += 1
          previous.time = log.time || previous.time
        } else {
          entries.push({ ...log, count: 1 })
        }
        return entries
      }, [])
    }
    return {
      summary: collapse(filteredLogsByMode.summary),
      raw: collapse(filteredLogsByMode.raw),
    }
  }, [collapseRepeats, filteredLogsByMode])

  const filteredLogs = filteredLogsByMode[contentMode]
  const visibleLogs = visibleLogsByMode[contentMode]

  useEffect(() => {
    updateLogScrollState()
  }, [visibleLogs, collapseRepeats, filter, search, viewingHistory, updateLogScrollState])

  useEffect(() => {
    const previous = priorLogsLengthRef.current
    priorLogsLengthRef.current = logs.length
    if (autoScroll || viewingHistory || logs.length <= previous) return
    setNewLogCount(count => count + logs.length - previous)
  }, [autoScroll, logs.length, viewingHistory])

  const clearLogs = async () => {
    if (viewingHistoryRef.current) return false
    // 只清空当前观察窗口，不删除服务端共享日志；其他标签页/API 仍可读取。
    const maxSequence = logs.reduce((max, log) => (
      typeof log.sequence === 'number' ? Math.max(max, log.sequence) : max
    ), 0)
    clearedThroughSequenceRef.current = Math.max(clearedThroughSequenceRef.current, maxSequence)
    latestSequenceRef.current = Math.max(latestSequenceRef.current, maxSequence)
    emptyIncrementalPollsRef.current = 0
    setLogs([])
    setNewLogCount(0)
    setRealtimeError(null)
    setNotice({ type: 'success', text: '当前视图已清空，服务端日志保留' })
    return true
  }

  const cleanupHistoryLogs = async () => {
    setActionBusy(true)
    setNotice(null)
    try {
      const result = await maaApi.cleanupLogs(10)
      if (!result.success) throw new Error(result.message || '清理历史日志失败')
      setNotice({ type: 'success', text: result.message || '历史日志清理完成' })
      await loadHistoryFiles()
    } catch (error) {
      const message = getErrorMessageOr(error, '清理历史日志失败')
      setNotice({ type: 'error', text: message })
      throw new Error(message)
    } finally {
      setActionBusy(false)
    }
  }

  const handleConfirm = async () => {
    if (confirmAction === 'clear') return clearLogs()
    if (confirmAction === 'cleanup') return cleanupHistoryLogs()
    return false
  }

  const exportLogs = () => {
    const logText = filteredLogs.map(log => `[${log.time}] [${log.level}] ${log.message}`).join('\n')
    const blob = new Blob([logText], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `maa-log-${new Date().toISOString().split('T')[0]}.txt`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const activeError = viewingHistory ? historyError : realtimeError
  const retryActiveLogs = () => {
    if (viewingHistory && selectedFile) void viewHistoryFile(selectedFile)
    else void loadRealtimeLogs()
  }

  const contentModeIndex = Math.max(0, CONTENT_MODE_OPTIONS.findIndex(option => option.id === contentMode))
  const logTrack = useSwipeModeTrack({
    count: CONTENT_MODE_OPTIONS.length,
    index: contentModeIndex,
    onChange: (index) => {
      const option = CONTENT_MODE_OPTIONS[index]
      if (option) setContentMode(option.id)
    },
    extraIgnoreSelector: '.log-mode-shell, .log-toolbar-card',
  })

  return (
    <div
      className="app-page log-viewer ios-workspace-page ios-borderless-cards app-swipe-surface"
      {...logTrack.handlers}
    >
      <div className="app-stack-section">
        <PageHeader
          title="日志"
          subtitle="实时查看任务执行与历史记录"
          mobileLayout="inline"
          actions={<FloatingStatusIndicator />}
        />

        {notice && (
          <SmoothPanel
            cornerSize="compact"
            surfaceClassName={`log-notice ${notice.type === 'error' ? 'is-error' : 'is-success'}`}
            role={notice.type === 'error' ? 'alert' : 'status'}
            aria-live={notice.type === 'error' ? 'assertive' : 'polite'}
          >
            {notice.type === 'error'
              ? <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              : <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />}
            <span>{notice.text}</span>
            <IconButton
              icon={<X className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setNotice(null)}
              variant="ghost"
              size="sm"
              title="关闭提示"
              aria-label="关闭提示"
            />
          </SmoothPanel>
        )}

        <div className="log-controls-bar">
          <div className="log-mode-shell" ref={logModeRef}>
            <GlassSegmented
              options={CONTENT_MODE_OPTIONS.map(option => {
                const ModeIcon = option.id === 'summary' ? List : FileText
                return {
                  label: option.label,
                  icon: <ModeIcon className="h-4 w-4" aria-hidden="true" />,
                }
              })}
              value={Math.max(0, CONTENT_MODE_OPTIONS.findIndex(option => option.id === contentMode))}
              onChange={(index) => {
                if (logTrack.isAnimating()) return
                const option = CONTENT_MODE_OPTIONS[index]
                if (option) setContentMode(option.id)
              }}
              aria-label="日志内容模式"
              className="log-mode-segmented"
            />
          </div>

          <Card className="log-card log-toolbar-card" padding="none" smoothCorners>
            <CardContent className="log-toolbar">
              <div className="log-toolbar-controls">
                <div className={`log-toggle-control flex min-h-11 min-w-0 items-center justify-between gap-4 ${viewingHistory ? 'opacity-50' : ''}`}>
                  <span className="truncate text-xs font-medium text-secondary">自动滚动</span>
                  <Switch
                    compact
                    checked={autoScroll}
                    onChange={setAutoScroll}
                    label="自动滚动"
                    disabled={viewingHistory}
                  />
                </div>
                <div className={`log-toggle-control flex min-h-11 min-w-0 items-center justify-between gap-4 ${currentRunId ? '' : 'opacity-50'}`}>
                  <span className="truncate text-xs font-medium text-secondary">仅本次运行</span>
                  <Switch
                    compact
                    checked={runOnly && Boolean(currentRunId)}
                    onChange={setRunOnly}
                    label="仅显示本次运行日志"
                    disabled={!currentRunId}
                  />
                </div>
                <div className="log-toggle-control flex min-h-11 min-w-0 items-center justify-between gap-4">
                  <span className="truncate text-xs font-medium text-secondary">折叠重复</span>
                  <Switch
                    compact
                    checked={collapseRepeats}
                    onChange={setCollapseRepeats}
                    label="折叠重复日志"
                  />
                </div>
                <Select
                  value={filter}
                  onChange={value => setFilter(value as LogFilter)}
                  aria-label="日志级别"
                  className="log-level-select col-span-2 w-full sm:col-auto sm:w-36"
                  options={[
                    { value: 'all', label: '全部级别' },
                    { value: 'ERROR', label: '错误' },
                    { value: 'WARN', label: '警告' },
                    { value: 'INFO', label: '信息' },
                    { value: 'DEBUG', label: '调试' },
                  ]}
                />
                <Input
                  value={search}
                  onChange={setSearch}
                  placeholder="搜索日志内容"
                  aria-label="搜索日志内容"
                  icon={<Search className="h-4 w-4" aria-hidden="true" />}
                  className="log-search-input col-span-2 w-full sm:col-auto sm:min-w-44 sm:flex-1"
                />
              </div>
              <div className="log-toolbar-actions">
                {!viewingHistory && (
                  <Button
                    onClick={() => setConfirmAction('clear')}
                    variant="outline"
                    size="sm"
                    icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                    disabled={actionBusy}
                  >
                    清空
                  </Button>
                )}
                <Button
                  onClick={exportLogs}
                  variant="primary"
                  size="sm"
                  icon={<Download className="h-4 w-4" aria-hidden="true" />}
                  disabled={filteredLogs.length === 0}
                >
                  导出
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="log-workspace-grid">
          <SwipeModePager track={logTrack} index={contentModeIndex} className="log-console-pager">
            {CONTENT_MODE_OPTIONS.map(option => {
              const mode = option.id
              const modeReadable = readableLogsByMode[mode]
              const modeLogs = visibleLogsByMode[mode]
              return (
                <LogModeCard
                  key={mode}
                  active={mode === contentMode}
                  title={viewingHistory ? '历史日志' : '实时日志'}
                  count={modeLogs.length}
                  viewingHistory={viewingHistory}
                  onBackToRealtime={backToRealtime}
                  selectedFile={selectedFile}
                  loading={loading}
                  activeError={activeError}
                  logsCount={logs.length}
                  visibleLogs={modeLogs}
                  summaryEmpty={logs.length > 0 && modeReadable.length === 0}
                  filteredEmpty={modeReadable.length > 0 && modeLogs.length === 0}
                  autoScroll={autoScroll}
                  atLogTop={atLogTop}
                  atLogBottom={atLogBottom}
                  newLogCount={newLogCount}
                  collapseRepeats={collapseRepeats}
                  containerRef={logContainerRef}
                  onScroll={updateLogScrollState}
                  onRetry={retryActiveLogs}
                  onJumpToLatest={scrollToLatest}
                />
              )
            })}
          </SwipeModePager>

          <Card className="log-card log-history-card min-w-0" padding="none" smoothCorners>
            <CardHeader
              title="历史日志文件"
              actions={
                <div className="log-console-heading-actions">
                  <span className="log-count hidden sm:inline-flex">{keepNumberWithUnit(`${historyFiles.length} 个`)}</span>
                  <Button
                    onClick={() => setConfirmAction('cleanup')}
                    variant="outline"
                    size="sm"
                    icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                    disabled={actionBusy || historyFiles.length === 0 || viewingHistory}
                  >
                    清理旧日志
                  </Button>
                </div>
              }
            />
            <CardContent className="log-history-content app-single-screen-scroll">
              {historyError && !viewingHistory && (
                <div className="log-history-state is-error flex-wrap px-4 py-6" role="alert">
                  <AlertCircle className="h-5 w-5" aria-hidden="true" />
                  <span>{historyError}</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => void loadHistoryFiles()}>
                    重新加载
                  </Button>
                </div>
              )}
              {!historyError && historyFiles.length === 0 && (
                <div className="log-history-state">
                  <FileText className="h-5 w-5" aria-hidden="true" />
                  <div>
                    <p>暂无历史日志文件</p>
                    <span>执行任务后会自动生成</span>
                  </div>
                </div>
              )}
              {!historyError && historyFiles.length > 0 && (
                <div className="log-history-list">
                  {historyFiles.map(file => (
                    <button
                      type="button"
                      key={file.path}
                      onClick={() => void viewHistoryFile(file)}
                      className={`log-history-row ${selectedFile?.path === file.path ? 'is-active' : ''}`}
                      aria-current={selectedFile?.path === file.path ? 'true' : undefined}
                    >
                      <span className="log-history-icon"><FileText className="h-4 w-4" aria-hidden="true" /></span>
                      <span className="log-history-copy">
                        <strong title={file.name}>{file.name}</strong>
                        <small>{new Date(file.modified).toLocaleString('zh-CN')} · {keepNumberWithUnit(`${(file.size / 1024).toFixed(2)} KB`)}</small>
                      </span>
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <ConfirmDialog
          isOpen={confirmAction !== null}
          onClose={() => setConfirmAction(null)}
          onConfirm={handleConfirm}
          title={confirmAction === 'clear' ? '清空当前日志视图？' : '清理旧日志文件？'}
          message={confirmAction === 'clear'
            ? '只隐藏当前页面已经显示的日志，不删除服务端共享日志；新日志仍会继续显示。'
            : '系统会删除较旧的日志文件，只保留最新的 10 MB。此操作无法撤销。'}
          confirmText={confirmAction === 'clear' ? '清空视图' : '确认清理'}
          variant="danger"
        />
      </div>
    </div>
  )
}
