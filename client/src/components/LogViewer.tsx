import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import '../styles/pages/logs.css'
import { GlassSegmented } from '@/components/glass'
import { getErrorMessageOr } from '@/utils/errorMessage'
import { AlertCircle, ArrowDown, ArrowLeft, CheckCircle2, ChevronRight, Download, FileText, List, Search, Trash2, X } from '@/icons'
import { maaApi } from '../services/api'
import { useRunStore } from '@/state'
import { useSwipeModeTrack } from '../hooks/useSwipeModeTrack'
import { PageHeader, Card, CardHeader, CardContent, Button, IconButton, Select, Input, Loading, SmoothPanel, Switch, SwipeModePager } from './common'
import { ConfirmDialog } from './common/Modal'
import SmoothCollapse from './common/SmoothCollapse'
import { SpringCard, SpringLayoutGroup, SpringPresence, SpringReflow } from '@/components/motion'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import { summarizeMaaCliMessage, summarizeMaaCliSummaryBlock } from '../utils/maaLogSummary'
import { keepNumberWithUnit } from '../utils/typography'
import type { LogEntry, LogFile } from '@/types/components'

type LogFilter = 'all' | LogEntry['level']
type LogContentMode = 'summary' | 'raw'
type IndexedLogEntry = LogEntry & { uid: number }
type VisibleLog = IndexedLogEntry & { count: number }

let nextLogUid = 1
const withLogUid = (entry: LogEntry): IndexedLogEntry => ({ ...entry, uid: nextLogUid++ })
const getLogRowKey = (log: IndexedLogEntry) => (typeof log.sequence === 'number' ? `seq-${log.sequence}` : `uid-${log.uid}`)

const LOG_LEVELS: LogEntry['level'][] = ['ERROR', 'WARN', 'INFO', 'DEBUG']
const CONTENT_MODES = [{ id: 'summary', label: '摘要' }, { id: 'raw', label: '原始' }] as const
const LEVEL_ALIASES: Record<string, LogEntry['level']> = { ERR: 'ERROR', ERROR: 'ERROR', WRN: 'WARN', WARN: 'WARN', WARNING: 'WARN', INF: 'INFO', INFO: 'INFO', DBG: 'DEBUG', DEBUG: 'DEBUG', TRC: 'DEBUG', TRACE: 'DEBUG' }
const TASK_NAMES: Record<string, string> = {
  StartUp: '启动游戏', CloseDown: '关闭游戏', Fight: '作战', Award: '领取奖励', Mall: '信用商店', Recruit: '自动公招',
  Infrast: '基建换班', Depot: '仓库识别', OperBox: '干员识别', OperProgress: '干员专精', Roguelike: '集成战略',
  Reclamation: '生息演算', ReclamationAlgorithm: '生息演算',
  Copilot: '作业执行', SSSCopilot: '保全作业', ParadoxCopilot: '悖论模拟', StrongholdProtocol: '卫戍协议', Custom: '自定义导航',
}
const FACILITY_NAMES: Record<string, string> = {
  Mfg: '制造站', Trade: '贸易站', Power: '发电站', Control: '控制中枢', Reception: '会客室',
  Office: '办公室', Dorm: '宿舍', Processing: '加工站', Training: '训练室', Recycle: '回收站', AssistantChange: '副手',
}
const PRODUCT_NAMES: Record<string, string> = {
  PureGold: '赤金', BattleRecord: '作战记录', Exp: '作战记录', OriginiumShard: '源石碎片', Originium: '源石碎片',
  Chip: '芯片组', LMD: '龙门币', Money: '龙门币', Orundum: '合成玉',
  Drone: '无人机', HR: '公招加速', MoodAddition: '心情恢复', General: '线索', Placeholder: '回收产物', SkillLevel: '技能专精',
}
const COPILOT_ACTION_NAMES: Record<string, string> = {
  Deploy: '部署', Skill: '开技能', Retreat: '撤退', SpeedUp: '二倍速', SwitchSpeed: '切换二倍速', BulletTime: '子弹时间', SkillDaemon: '技能托管', MoveCamera: '移动视角', Output: '提示',
}
const PROBE_SUBTASK_NOTES: Record<string, { level: LogEntry['level']; message: string }> = {
  NotUsePrts: { level: 'INFO', message: '检查代理指挥：未勾选（正常，继续执行作业）' },
  LastBattleStageName: { level: 'INFO', message: '检查上次作战关卡：未匹配（改用常规寻关）' },
  Annihilation: { level: 'INFO', message: '检查当期剿灭入口：未找到（尝试其他入口）' },
  BattleStartPre: { level: 'WARN', message: '未识别到开始行动按钮（继续尝试下一步）' },
  BattleStartAll: { level: 'ERROR', message: '未识别到关卡备战界面（请确认是否已进入目标关卡）' },
  'CreditShop-NoMoney': { level: 'INFO', message: '信用商店：信用点数不足或已全部购完' },
  EndOfClueExchange: { level: 'INFO', message: '会客室：暂无已结束的线索交流' },
  UnlockClues: { level: 'INFO', message: '会客室：无可解锁的新线索' },
  InfrastClueSelfFull: { level: 'INFO', message: '会客室：自有线索未满（无需清理）' },
  InfrastClearButton: { level: 'INFO', message: '基建排班：当前设施无需清空干员' },
  InfrastOperListTabSkillUnClicked: { level: 'INFO', message: '基建排班：技能排序标签已选中' },
  InfrastTrainingCompleted: { level: 'INFO', message: '训练室：当前专精尚未完成' },
  InfrastTrainingCompleted2: { level: 'INFO', message: '训练室：当前专精尚未完成' },
  InfrastTrainingMasterybusy: { level: 'INFO', message: '训练室：当前空闲（无人正在专精）' },
  ShamareThumbnail: { level: 'INFO', message: '基建排班：未检测到巫恋排班缩略图' },
}
const NOISY_INFO = /^(Call `|record path |load |already loaded |load ret |set_instance_option |append_task \| task_id|Candidate templates count:|Item id:|command server start |touch_program |pipe str|minitouch key props|adb -s |Try to find |Raw\w+ is not supported|screencap_end_of_line|Encode cost |The fastest way is )/

const normLevel = (v: unknown): LogEntry['level'] => { const u = String(v || '').toUpperCase(); const l = LEVEL_ALIASES[u] || u as LogEntry['level']; return LOG_LEVELS.includes(l) ? l : 'INFO' }
const getTaskName = (v: unknown) => { const n = String(v || '').trim(); return TASK_NAMES[n] || n.replace(/Task(?:Plugin)?$/, '') || '未知任务' }
const asRec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const textOf = (r: Record<string, unknown>, k: string) => (typeof r[k] === 'string' && r[k].trim() ? r[k].trim() : null)
const numOf = (r: Record<string, unknown>, k: string) => (typeof r[k] === 'number' && Number.isFinite(r[k]) ? r[k] : null)
const clearText = (m: unknown) => m === 'StageDrops-Stars-3' ? '三星通关' : (m === 'StageDrops-Adverse' || m === 'StageDrops-Stars-Adverse') ? '险情通关' : null

function parseHistoryLine(line: string): LogEntry {
  const b = line.match(/^\[(\d{4}-\d{2}-\d{2} (\d{2}:\d{2}:\d{2})(?:\.\d+)?)\]\[([A-Za-z]+)\](?:\[[^\]]*\])*\s*(.*)$/)
  if (b) return { time: b[2] || '', level: normLevel(b[3]), message: b[4] || line }
  const m = line.match(/\[(\d{4}-\d{2}-\d{2} (\d{2}:\d{2}:\d{2})) (\w+)\] (.+)/)
  return m ? { time: m[2] || '', level: normLevel(m[3]), message: m[4] || line } : { time: '', level: 'INFO', message: line }
}

function parseRealtimeLog(value: unknown): LogEntry {
  const log = asRec(value), msg = String(log.message ?? ''), parsed = parseHistoryLine(msg)
  const meta = {
    ...(typeof log.sequence === 'number' ? { sequence: log.sequence } : {}),
    ...(typeof log.runId === 'string' || log.runId === null ? { runId: log.runId as string | null } : {}),
    ...(typeof log.operationId === 'string' || log.operationId === null ? { operationId: log.operationId as string | null } : {}),
  }
  if (parsed.time) return { ...parsed, ...meta }
  const d = new Date(String(log.time || ''))
  const time = Number.isNaN(d.getTime()) ? '' : [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
  return { time, level: normLevel(log.level), message: msg, ...meta }
}

function summarizeCallback(log: LogEntry): LogEntry | null {
  const m = log.message.match(/^Assistant::append_callback \| (\w+)\s+(\{.*\})$/)
  if (!m) return null
  let payload: Record<string, unknown>
  try { payload = asRec(JSON.parse(m[2] || '{}')) } catch { return log }
  const details = asRec(payload.details), taskName = getTaskName(payload.taskchain || payload.subtask || payload.class)
  switch (m[1]) {
    case 'TaskChainStart': return { ...log, message: `任务开始：${taskName}` }
    case 'TaskChainCompleted': return { ...log, message: `任务完成：${taskName}` }
    case 'TaskChainStopped': return { ...log, level: 'WARN', message: `任务已停止：${taskName}` }
    case 'TaskChainError': return { ...log, level: 'ERROR', message: `任务失败：${taskName}` }
    case 'SubTaskError': {
      const firstStep = Array.isArray(payload.first) && typeof payload.first[0] === 'string' ? payload.first[0] : ''
      const note = firstStep ? PROBE_SUBTASK_NOTES[firstStep] : undefined
      if (note) return { ...log, level: note.level, message: note.message }
      if (firstStep.startsWith('MiniGame@MaterialSynthesis@')) return { ...log, level: 'INFO', message: '加工站合成：检查子材料与干员状态' }
      if (firstStep.startsWith('OperProgress@')) return { ...log, level: 'INFO', message: '专精准备：核对干员技能与材料状态' }
      return { ...log, level: 'ERROR', message: firstStep ? `执行步骤失败：${taskName}（${firstStep}）` : `执行步骤失败：${taskName}` }
    }
    case 'SubTaskStart': {
      const clear = clearText(details.task)
      if (clear) return { ...log, message: clear }
      return typeof details.task === 'string' && details.task.endsWith('FightMissionFailed') ? { ...log, level: 'ERROR', message: '作战失败' } : null
    }
    case 'SubTaskExtraInfo': {
      const clear = clearText(payload.what)
      if (clear) return { ...log, message: clear }
      if (payload.what === 'DepotInfo') return { ...log, message: '仓库识别数据已生成' }
      if (payload.what === 'OperBoxInfo') return { ...log, message: '干员识别数据已生成' }
      if (payload.what === 'EnterFacility' || payload.what === 'InfrastConfirmButton' || payload.what === 'ProductOfFacility') {
        const rawFac = textOf(details, 'facility')
        const fac = (rawFac && FACILITY_NAMES[rawFac]) || rawFac || '基建设施'
        const idx = numOf(details, 'index')
        const facLabel = idx !== null ? `${fac} ${idx + 1}` : fac
        if (payload.what === 'EnterFacility') return { ...log, message: `基建换班：进入${facLabel}` }
        if (payload.what === 'InfrastConfirmButton') return { ...log, message: `基建换班：已确认${facLabel}排班` }
        const rawProd = textOf(details, 'product')
        const prod = (rawProd && PRODUCT_NAMES[rawProd]) || rawProd
        return { ...log, message: prod ? `基建产物：${facLabel} · ${prod}` : `基建产物：${facLabel}` }
      }
      if (payload.what === 'RecruitTagsDetected') {
        const tags = (Array.isArray(details.tags) ? details.tags : []).map(t => String(t).trim()).filter(Boolean)
        return tags.length ? { ...log, message: `公招识别标签：${tags.join('、')}` } : null
      }
      if (payload.what === 'RecruitSpecialTag') {
        const tag = textOf(details, 'tag') || (Array.isArray(details.tags) ? details.tags.map(t => String(t).trim()).filter(Boolean).join('、') : '')
        return { ...log, level: 'WARN', message: tag ? `公招发现稀有标签：${tag}` : '公招发现稀有标签' }
      }
      if (payload.what === 'RecruitResult') {
        const lvl = numOf(details, 'level')
        const tags = (Array.isArray(details.tags) ? details.tags : []).map(t => String(t).trim()).filter(Boolean)
        const parts = [lvl !== null ? `${lvl}★` : null, tags.length ? tags.join('、') : null].filter(Boolean)
        return parts.length ? { ...log, message: `公招选择：${parts.join(' · ')}` } : { ...log, message: '公招已完成选择' }
      }
      if (payload.what === 'RecruitNoPermit') return { ...log, level: 'WARN', message: '公招：已无招聘许可' }
      if (payload.what === 'RecruitRefresh') return { ...log, message: '公招：已刷新标签' }
      if (payload.what === 'SanityBeforeStage' || payload.what === 'SanityAfterStage') {
        const cur = numOf(details, 'current_sanity') ?? numOf(details, 'current')
        const max = numOf(details, 'max_sanity') ?? numOf(details, 'max')
        const prefix = payload.what === 'SanityBeforeStage' ? '战前理智' : '战后理智'
        if (cur !== null && max !== null) return { ...log, message: `${prefix}：${cur}/${max}` }
        if (cur !== null) return { ...log, message: `${prefix}：${cur}` }
        return null
      }
      if (payload.what === 'CopilotListLoadTaskFileSuccess') {
        const s = textOf(details, 'stage_name'), f = textOf(details, 'file_name')
        return { ...log, message: s && f ? `开始作业：${s}（${f}）` : s ? `开始作业：${s}` : f ? `开始作业：${f}` : '开始加载作业文件' }
      }
      if (payload.what === 'CopilotAction') {
        const rawAct = textOf(details, 'action')
        const act = (rawAct && COPILOT_ACTION_NAMES[rawAct]) || rawAct
        const t = textOf(details, 'target'), e = numOf(details, 'elapsed_time')
        const body = [act, t].filter(Boolean).join(' ')
        const timeText = e !== null && e >= 0 ? ` · 已用 ${e}ms` : ''
        return { ...log, message: body ? `战斗进行中：${body}${timeText}` : timeText ? `战斗进行中${timeText}` : '战斗进行中' }
      }
      if (payload.what === 'StageDrops') {
        const parts = (Array.isArray(details.drops) ? details.drops : []).flatMap(item => {
          const r = asRec(item), name = textOf(r, 'itemName') || textOf(r, 'item_name')
          if (!name) return []
          const qty = numOf(r, 'quantity') ?? numOf(r, 'count')
          return [qty !== null ? `${name} ×${qty}` : name]
        })
        return parts.length ? { ...log, message: `掉落：${parts.join('、')}` } : null
      }
      if (payload.what === 'RoguelikeSettlement') {
        const floor = numOf(details, 'floor'), step = numOf(details, 'step'), recruit = numOf(details, 'recruit'), score = numOf(details, 'score')
        const prog = [floor !== null && `${floor}层`, step !== null && `${step}步`].filter(Boolean).join(' ')
        const parts = [prog || null, recruit !== null && `招募 ${recruit}`, score !== null && `得分 ${score}`].filter(Boolean)
        return { ...log, message: parts.length ? `肉鸽结算：${parts.join(' · ')}` : '肉鸽结算完成' }
      }
      if (payload.what === 'RoguelikeInvestment') {
        const cnt = numOf(details, 'count'), dep = numOf(details, 'deposit')
        const depTxt = dep !== null && dep >= 0 ? `（存款 ${dep}）` : ''
        return { ...log, message: cnt !== null && cnt >= 0 ? `投资：${cnt}${depTxt}` : depTxt ? `投资完成${depTxt}` : '投资完成' }
      }
      if (payload.what === 'BattleFormation') {
        const ops = (Array.isArray(details.formation) ? details.formation : []).map(o => String(o).trim()).filter(Boolean)
        return { ...log, message: ops.length ? `作业编队目标：${ops.join('、')}` : '开始自动编队' }
      }
      if (payload.what === 'BattleFormationSelected') {
        const group = textOf(details, 'group_name'), sel = textOf(details, 'selected')
        if (sel) return { ...log, message: group && group !== sel ? `自动编队已选：${group} → ${sel}` : `自动编队已选：${sel}` }
      }
      if (payload.what === 'InfrastTrainingTimeLeft') {
        const op = textOf(details, 'operator'), sk = textOf(details, 'skill'), lvl = numOf(details, 'level'), rem = textOf(details, 'time')
        const target = [op, sk].filter(Boolean).join('·')
        return { ...log, message: target ? `训练室专精中：${target}${lvl !== null ? ` M${lvl}` : ''}${rem ? `（剩余 ${rem}）` : ''}` : '训练室专精进行中' }
      }
      if (payload.what === 'FightTimes') {
        const series = numOf(details, 'series'), sanity = numOf(details, 'sanity_cost'), done = numOf(details, 'times_finished')
        const parts = [series !== null && `连战 ${series} 次`, sanity !== null && `预计消耗 ${sanity} 理智`, done !== null && done > 0 && `已完成 ${done} 次`].filter(Boolean)
        return { ...log, message: parts.length ? `理智作战：${parts.join(' · ')}` : '理智作战次数已计算' }
      }
      if (payload.what === 'RecruitTagsRefreshed') {
        const cnt = numOf(details, 'count'), lim = numOf(details, 'refresh_limit')
        return { ...log, message: cnt !== null && lim !== null ? `公招：已刷新标签（第 ${cnt}/${lim} 次）` : '公招：已刷新标签' }
      }
      if (payload.what === 'RecruitTagsSelected') {
        const tags = (Array.isArray(details.tags) ? details.tags : []).map(t => String(t).trim()).filter(Boolean)
        return { ...log, message: tags.length ? `公招已选标签：${tags.join('、')}` : '公招已选定标签' }
      }
      if (payload.what === 'RoguelikeEvent') { const n = textOf(details, 'name'); return n ? { ...log, message: `事件：${n}` } : null }
      return null
    }
    case 'AsyncCallInfo':
      return payload.what === 'Connect'
        ? { ...log, message: details.ret === true ? `设备连接完成${details.cost ? `，耗时 ${details.cost} ms` : ''}` : '设备连接失败', level: details.ret === true ? log.level : 'ERROR' }
        : null
    case 'ConnectionInfo':
      if (payload.what === 'Connected') return { ...log, message: `设备连接成功${details.address ? `：${details.address}` : ''}` }
      if (payload.what === 'ResolutionGot' || payload.what === 'ResolutionInfo') return details.width && details.height ? { ...log, message: `设备分辨率：${details.width} x ${details.height}` } : null
      if (payload.what === 'FastestWayToScreencap') return details.method ? { ...log, message: `已选择截图方式：${details.method}${details.cost ? `（${details.cost} ms）` : ''}` } : null
      return null
    default: return null
  }
}

function summarizeLog(log: LogEntry): LogEntry | null {
  const inner = ((): LogEntry | null => {
    if (log.level === 'DEBUG' || !log.time) return null
    if (log.message.startsWith('Assistant::append_callback |')) return summarizeCallback(log)
    const msg = log.message.trim()
    if (!msg || /^[{}"]/.test(msg) || /^执行命令:\s+maa\s+(?:dir log|activity\b)/.test(msg)) return null
    const st = msg.match(/^任务状态更新:\s+(\{.*\})$/)
    if (st) {
      try { const s = asRec(JSON.parse(st[1] || '{}')); return { ...log, message: s.isRunning === true ? `任务开始：${getTaskName(s.taskName || s.taskType)}` : '任务执行结束' } } catch { return null }
    }
    const rawOut = msg.startsWith('stdout:') ? msg.slice(7).trim() : null
    const cli = summarizeMaaCliSummaryBlock(rawOut ?? msg) ?? summarizeMaaCliMessage(msg)
    if (cli) return { ...log, message: cli.message, level: cli.level || log.level }
    if (msg.startsWith('临时任务文件已创建:')) return null
    if (msg.startsWith('stdout:')) return { ...log, message: `MAA 输出：${msg.slice(7).trim()}` }
    if (msg.startsWith('stderr:')) return { ...log, level: 'WARN', message: `MAA 提示：${msg.slice(7).trim()}` }
    const q = msg.match(/^append_task\s+(\w+)\s*\{?$/)
    if (q) return { ...log, message: `任务已加入队列：${getTaskName(q[1])}` }
    if (msg === 'Start | block') return { ...log, message: '任务执行开始' }
    if (msg === 'Stop | block') return { ...log, message: '任务执行结束' }
    if (msg.startsWith('timeout when waiting socket connection')) return { ...log, level: 'WARN', message: '截图通道连接超时，正在切换备用方案' }
    if (msg.startsWith('Killing child `')) return { ...log, level: 'ERROR', message: '已终止超时的截图进程' }
    if (msg.startsWith('Call `') && msg.endsWith('failed')) return { ...log, level: 'WARN', message: 'ADB 调用失败，正在尝试备用方案' }
    if (msg === 'data is empty!') return { ...log, level: 'WARN', message: '截图数据为空，正在切换备用方案' }
    return log.level === 'INFO' && NOISY_INFO.test(msg) ? null : { ...log, message: msg }
  })()
  return inner ? { ...inner, rawMessage: log.rawMessage ?? log.message } : null
}

function LogRow({
  rowKey,
  log,
  collapseRepeats,
}: {
  rowKey: string
  log: VisibleLog
  collapseRepeats: boolean
}) {
  const [open, setOpen] = useState(false)
  const hasRaw = Boolean(log.rawMessage && log.rawMessage !== log.message)
  return (
    <div className={`log-row${open ? ' is-expanded' : ''}`} data-log-key={rowKey}>
      <div className="log-row-meta">
        {log.time && <time>{log.time}</time>}
        <span className={`log-level is-${log.level.toLowerCase()}`}>{log.level}</span>
      </div>
      <div className="log-message">
        <div className="log-message-line">
          <span className="log-message-text">
            {keepNumberWithUnit(log.message)}
            {collapseRepeats && log.count > 1 && <span className="log-repeat">x{log.count}</span>}
          </span>
          {hasRaw && (
            <button
              type="button"
              className="log-row-details-trigger"
              aria-expanded={open}
              onClick={() => setOpen(v => !v)}
            >
              {open ? '收起' : '原文'}
            </button>
          )}
        </div>
        {hasRaw && (
          <SmoothCollapse open={open}>
            <pre className="log-row-raw">{log.rawMessage}</pre>
          </SmoothCollapse>
        )}
      </div>
    </div>
  )
}

function LogModeCard({
  active, title, count, viewingHistory, onBackToRealtime, selectedFile, loading, activeError, logsCount, visibleLogs,
  summaryEmpty, filteredEmpty, autoScroll, atLogTop, atLogBottom, newLogCount, collapseRepeats, containerRef, onScroll, onRetry, onJumpToLatest,
}: {
  active: boolean; title: string; count: number; viewingHistory: boolean; onBackToRealtime: () => void; selectedFile: LogFile | null
  loading: boolean; activeError: string | null; logsCount: number; visibleLogs: VisibleLog[]; summaryEmpty: boolean; filteredEmpty: boolean
  autoScroll: boolean; atLogTop: boolean; atLogBottom: boolean; newLogCount: number; collapseRepeats: boolean
  containerRef: RefObject<HTMLDivElement | null>; onScroll: () => void; onRetry: () => void; onJumpToLatest: () => void
}) {
  return (
    <Card className="log-card min-w-0" padding="none" smoothCorners>
      <CardHeader
        title={title}
        actions={
          <div className="log-console-heading-actions">
            {viewingHistory && <Button onClick={onBackToRealtime} variant="outline" size="sm" icon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}>返回实时</Button>}
            <span className="log-count">{keepNumberWithUnit(`${count} 条`)}</span>
          </div>
        }
      />
      <CardContent className="log-console-content">
        <SpringPresence show={Boolean(viewingHistory && selectedFile)} preset="collapse" className="shrink-0">
          {selectedFile && (
            <div className="surface-soft mb-3 flex min-w-0 items-center gap-2 rounded-xl px-3 py-2 text-xs text-secondary">
              <FileText className="h-4 w-4 shrink-0 text-tertiary" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-medium text-primary" title={selectedFile.name}>{selectedFile.name}</span>
              <span className="hidden shrink-0 tabular-nums text-tertiary sm:inline">{(selectedFile.size / 1024).toFixed(2)} KB</span>
            </div>
          )}
        </SpringPresence>
        {loading ? (
          <div id={active ? 'log-console-panel' : undefined} className="log-console" aria-busy="true">
            <div className="flex min-h-full items-center justify-center font-sans"><Loading text="正在读取日志..." /></div>
          </div>
        ) : (
          <div className="log-console-frame">
            <div
              id={active ? 'log-console-panel' : undefined} ref={active ? containerRef : undefined}
              className="log-console focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]"
              role="log" aria-label="日志内容" aria-live={active && autoScroll && !viewingHistory ? 'polite' : 'off'}
              aria-relevant="additions text" tabIndex={0} onScroll={active ? onScroll : undefined}
            >
              <SpringPresence show={Boolean(activeError && logsCount > 0)} preset="collapse">
                {activeError && logsCount > 0 && (
                  <div className="log-console-state is-error status-danger m-3 flex-wrap !min-h-0 !justify-start !p-3 text-left font-sans text-sm" role="alert">
                    <AlertCircle className="h-5 w-5" aria-hidden="true" /><span>{activeError}</span>
                    <Button type="button" variant="outline" size="sm" onClick={onRetry}>重新加载</Button>
                  </div>
                )}
              </SpringPresence>
              {activeError && logsCount === 0 && (
                <div className="log-console-state is-error flex-wrap" role="alert">
                  <AlertCircle className="h-5 w-5" aria-hidden="true" /><span>{activeError}</span>
                  <Button type="button" variant="outline" size="sm" onClick={onRetry}>重新加载</Button>
                </div>
              )}
              {!activeError && logsCount === 0 && <div className="log-console-state"><FileText className="h-5 w-5" aria-hidden="true" /><span>{viewingHistory ? '日志文件为空' : '暂无实时日志'}</span></div>}
              {!activeError && summaryEmpty && <div className="log-console-state"><FileText className="h-5 w-5" aria-hidden="true" /><span>暂无关键事件</span></div>}
              {!activeError && filteredEmpty && <div className="log-console-state"><Search className="h-5 w-5" aria-hidden="true" /><span>无匹配日志</span></div>}
              {visibleLogs.map(log => {
                const rowKey = getLogRowKey(log)
                return <LogRow key={rowKey} rowKey={rowKey} log={log} collapseRepeats={collapseRepeats} />
              })}
            </div>
            <div className={`log-console-fade is-top${atLogTop ? '' : ' is-visible'}`} aria-hidden="true" />
            <div className={`log-console-fade is-bottom${atLogBottom ? '' : ' is-visible'}`} aria-hidden="true" />
            <SpringPresence show={!atLogBottom} preset="slideUp" className="log-console-jump">
              <Button type="button" variant="secondary" size="sm" className="min-w-[8.5rem] tabular-nums" icon={<ArrowDown className="h-4 w-4" aria-hidden="true" />} onClick={onJumpToLatest}>
                {viewingHistory ? '回到底部' : newLogCount > 0 ? keepNumberWithUnit(`回到最新 · ${newLogCount} 条`) : '回到最新'}
              </Button>
            </SpringPresence>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export default function LogViewer() {
  const [logs, setLogs] = useState<IndexedLogEntry[]>([])
  const [autoScroll, setAutoScroll] = useState(true)
  const [atLogTop, setAtLogTop] = useState(true)
  const [atLogBottom, setAtLogBottom] = useState(true)
  const [newLogCount, setNewLogCount] = useState(0)
  const [contentMode, setContentMode] = useState<LogContentMode>('summary')
  const [filter, setFilter] = useState<LogFilter>('all')
  const [search, setSearch] = useState('')
  const [collapseRepeats, setCollapseRepeats] = useState(true)
  const [runOnly, setRunOnly] = useState(false)
  const currentRunId = useRunStore(s => s.run?.runId ?? null)
  const [historyFiles, setHistoryFiles] = useState<LogFile[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedFile, setSelectedFile] = useState<LogFile | null>(null)
  const [viewingHistory, setViewingHistory] = useState(false)
  const [realtimeError, setRealtimeError] = useState<string | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [confirmAction, setConfirmAction] = useState<'clear' | 'cleanup' | null>(null)
  const [actionBusy, setActionBusy] = useState(false)

  const priorLenRef = useRef(0), clearedSeqRef = useRef(0), latestSeqRef = useRef(0), emptyPollsRef = useRef(0)
  const logContainerRef = useRef<HTMLDivElement>(null), logModeRef = useRef<HTMLDivElement>(null)
  const viewingHistRef = useRef(false), mountedRef = useRef(true)
  const rtAbortRef = useRef<AbortController | null>(null), rtReqIdRef = useRef(0), histReqIdRef = useRef(0)
  const scrollAnchorRef = useRef<{ key: string; offset: number } | null>(null)

  const captureScrollAnchor = useCallback(() => {
    const c = logContainerRef.current
    if (!c || c.clientHeight <= 0) return
    const cTop = c.getBoundingClientRect().top
    const rows = c.querySelectorAll<HTMLElement>('.log-row[data-log-key]')
    for (const row of rows) {
      const rect = row.getBoundingClientRect()
      if (rect.bottom > cTop && row.dataset.logKey) {
        scrollAnchorRef.current = { key: row.dataset.logKey, offset: rect.top - cTop }
        return
      }
    }
    scrollAnchorRef.current = null
  }, [])

  const updateScroll = useCallback(() => {
    const c = logContainerRef.current
    if (!c) return
    const top = c.scrollTop <= 16, bottom = c.scrollHeight - c.scrollTop - c.clientHeight <= 16
    setAtLogTop(cur => (cur === top ? cur : top))
    setAtLogBottom(cur => (cur === bottom ? cur : bottom))
    if (!viewingHistRef.current) {
      if (!bottom) setAutoScroll(cur => (cur ? false : cur))
      else { setAutoScroll(true); setNewLogCount(0) }
    }
  }, [])

  const scrollToLatest = useCallback(() => {
    const c = logContainerRef.current
    if (!c) return
    c.scrollTop = c.scrollHeight
    setAutoScroll(true); setNewLogCount(0); setAtLogBottom(true); setAtLogTop(c.scrollHeight <= c.clientHeight)
    c.focus({ preventScroll: true })
  }, [])

  const loadRealtimeLogs = useCallback(async () => {
    if (viewingHistRef.current || document.hidden || rtAbortRef.current) return
    const ctrl = new AbortController(), reqId = ++rtReqIdRef.current, afterSeq = latestSeqRef.current
    rtAbortRef.current = ctrl
    try {
      const res = await maaApi.getRealtimeLogs(200, ctrl.signal, afterSeq)
      if (!res.success) throw new Error(res.message || '实时日志请求失败')
      if (!mountedRef.current || reqId !== rtReqIdRef.current || viewingHistRef.current || document.hidden) return
      const parsed = (Array.isArray(res.data) ? res.data : []).map(v => withLogUid(parseRealtimeLog(v))).filter(l => typeof l.sequence !== 'number' || l.sequence > clearedSeqRef.current)
      if (afterSeq > 0) {
        if (!parsed.length) {
          if (++emptyPollsRef.current >= 20) { emptyPollsRef.current = 0; latestSeqRef.current = 0 }
          setRealtimeError(null); return
        }
        emptyPollsRef.current = 0
        captureScrollAnchor()
        setLogs(prev => {
          const seen = new Set(prev.map(e => e.sequence).filter((s): s is number => typeof s === 'number'))
          const fresh = parsed.filter(e => typeof e.sequence !== 'number' || (!seen.has(e.sequence) && Boolean(seen.add(e.sequence))))
          if (!fresh.length) return prev
          const merged = prev.concat(fresh)
          return merged.length > 500 ? merged.slice(merged.length - 500) : merged
        })
      } else { emptyPollsRef.current = 0; captureScrollAnchor(); setLogs(parsed) }
      const newest = parsed.reduce((m, l) => (typeof l.sequence === 'number' ? Math.max(m, l.sequence) : m), 0)
      if (newest > 0) latestSeqRef.current = Math.max(latestSeqRef.current, newest)
      setRealtimeError(null)
    } catch (e) {
      if (mountedRef.current && !ctrl.signal.aborted && reqId === rtReqIdRef.current && !viewingHistRef.current) setRealtimeError(getErrorMessageOr(e, '暂时无法获取实时日志'))
    } finally { if (rtAbortRef.current === ctrl) rtAbortRef.current = null }
  }, [captureScrollAnchor])

  const loadHistoryFiles = useCallback(async () => {
    try {
      const res = await maaApi.getLogFiles()
      if (!res.success) throw new Error(res.message || '历史日志请求失败')
      if (mountedRef.current) { setHistoryFiles(Array.isArray(res.data) ? res.data : []); setHistoryError(null) }
    } catch (e) { if (mountedRef.current) setHistoryError(getErrorMessageOr(e, '暂时无法获取历史日志')) }
  }, [])

  const stopRealtime = useCallback(() => { rtReqIdRef.current += 1; rtAbortRef.current?.abort(); rtAbortRef.current = null }, [])

  const viewHistoryFile = async (file: LogFile) => {
    const reqId = ++histReqIdRef.current
    viewingHistRef.current = true; stopRealtime()
    setViewingHistory(true); setSelectedFile(file); setAutoScroll(false); setLoading(true); setRealtimeError(null); setHistoryError(null)
    try {
      const res = await maaApi.readLogFile(file.path, 1000)
      if (!res.success) throw new Error(res.message || '读取日志文件失败')
      if (!mountedRef.current || !viewingHistRef.current || reqId !== histReqIdRef.current) return
      setLogs((typeof res.data?.content === 'string' ? res.data.content : '').split('\n').filter(l => l.trim()).map(l => withLogUid(parseHistoryLine(l))))
    } catch (e) {
      if (mountedRef.current && viewingHistRef.current && reqId === histReqIdRef.current) { setLogs([]); setHistoryError(getErrorMessageOr(e, '读取日志文件失败')) }
    } finally { if (mountedRef.current && reqId === histReqIdRef.current) setLoading(false) }
  }

  const backToRealtime = () => {
    histReqIdRef.current += 1; viewingHistRef.current = false
    setViewingHistory(false); setSelectedFile(null); setAutoScroll(true); setHistoryError(null); setLoading(false); setLogs([])
    latestSeqRef.current = 0; emptyPollsRef.current = 0
    void loadRealtimeLogs()
  }

  useEffect(() => {
    const isLogsInactive = () => {
      const host = document.querySelector<HTMLElement>('.la-pluma-content[data-active-tab]')
      return Boolean(host && host.dataset.activeTab !== 'logs')
    }
    mountedRef.current = true; void loadHistoryFiles(); void loadRealtimeLogs()
    const timer = window.setInterval(() => {
      if (document.hidden || isLogsInactive()) return
      void loadRealtimeLogs()
    }, 2_000)
    const onVis = () => { if (document.hidden || isLogsInactive()) stopRealtime(); else if (!viewingHistRef.current) void loadRealtimeLogs() }
    document.addEventListener('visibilitychange', onVis)
    return () => { mountedRef.current = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVis); stopRealtime() }
  }, [loadHistoryFiles, loadRealtimeLogs, stopRealtime])

  useEffect(() => {
    const c = logContainerRef.current
    if (!c || !autoScroll || viewingHistory) return
    c.scrollTop = c.scrollHeight; setAtLogBottom(true); setAtLogTop(c.scrollHeight <= c.clientHeight)
  }, [logs, autoScroll, viewingHistory, contentMode])

  useEffect(() => {
    logModeRef.current?.querySelectorAll<HTMLButtonElement>('[role="radiogroup"] > [role="radio"]').forEach(b => b.setAttribute('aria-controls', 'log-console-panel'))
  }, [])

  const readableByMode = useMemo<Record<LogContentMode, IndexedLogEntry[]>>(() => ({
    summary: logs.map(l => { const s = summarizeLog(l); return s ? { ...s, uid: l.uid } : null }).filter((l): l is IndexedLogEntry => l !== null), raw: logs,
  }), [logs])

  const filteredByMode = useMemo<Record<LogContentMode, IndexedLogEntry[]>>(() => {
    const q = search.trim().toLocaleLowerCase('zh-CN')
    const run = (src: IndexedLogEntry[]) => src.filter(l => (filter === 'all' || l.level === filter) && (!q || `${l.time} ${l.level} ${l.message}`.toLocaleLowerCase('zh-CN').includes(q)) && (!runOnly || !currentRunId || l.runId === currentRunId))
    return { summary: run(readableByMode.summary), raw: run(readableByMode.raw) }
  }, [currentRunId, filter, readableByMode, runOnly, search])

  const visibleByMode = useMemo<Record<LogContentMode, VisibleLog[]>>(() => {
    const collapse = (src: IndexedLogEntry[]) => !collapseRepeats ? src.map(l => ({ ...l, count: 1 })) : src.reduce<VisibleLog[]>((acc, l) => {
      const prev = acc[acc.length - 1]
      if (prev && prev.level === l.level && prev.message === l.message && prev.runId === l.runId && prev.operationId === l.operationId) {
        prev.count += 1; prev.time = l.time || prev.time
      } else acc.push({ ...l, count: 1 })
      return acc
    }, [])
    return { summary: collapse(filteredByMode.summary), raw: collapse(filteredByMode.raw) }
  }, [collapseRepeats, filteredByMode])

  const filteredLogs = filteredByMode[contentMode], visibleLogs = visibleByMode[contentMode]

  useLayoutEffect(() => {
    const anchor = scrollAnchorRef.current
    scrollAnchorRef.current = null
    const c = logContainerRef.current
    if (!anchor || !c || autoScroll || viewingHistory || c.clientHeight <= 0) return
    const rows = c.querySelectorAll<HTMLElement>('.log-row[data-log-key]')
    let target: HTMLElement | null = null
    for (const row of rows) {
      if (row.dataset.logKey === anchor.key) { target = row; break }
    }
    if (!target) return
    const delta = (target.getBoundingClientRect().top - c.getBoundingClientRect().top) - anchor.offset
    if (Math.abs(delta) > 0.5) c.scrollTop += delta
  }, [visibleLogs, autoScroll, viewingHistory])

  useEffect(() => { updateScroll() }, [visibleLogs, collapseRepeats, filter, search, viewingHistory, updateScroll])
  useEffect(() => {
    const prev = priorLenRef.current; priorLenRef.current = logs.length
    if (!autoScroll && !viewingHistory && logs.length > prev) setNewLogCount(c => c + logs.length - prev)
  }, [autoScroll, logs.length, viewingHistory])

  const handleConfirm = async () => {
    if (confirmAction === 'clear') {
      if (viewingHistRef.current) return false
      const maxSeq = logs.reduce((m, l) => (typeof l.sequence === 'number' ? Math.max(m, l.sequence) : m), 0)
      clearedSeqRef.current = Math.max(clearedSeqRef.current, maxSeq)
      latestSeqRef.current = Math.max(latestSeqRef.current, maxSeq)
      emptyPollsRef.current = 0; setLogs([]); setNewLogCount(0); setRealtimeError(null)
      setNotice({ type: 'success', text: '当前视图已清空，服务端日志保留' })
      return true
    }
    if (confirmAction === 'cleanup') {
      setActionBusy(true); setNotice(null)
      try {
        const res = await maaApi.cleanupLogs(10)
        if (!res.success) throw new Error(res.message || '清理历史日志失败')
        setNotice({ type: 'success', text: res.message || '历史日志清理完成' })
        await loadHistoryFiles()
      } catch (e) { const msg = getErrorMessageOr(e, '清理历史日志失败'); setNotice({ type: 'error', text: msg }); throw new Error(msg) } finally { setActionBusy(false) }
    }
    return false
  }

  const exportLogs = () => {
    const url = URL.createObjectURL(new Blob([filteredLogs.map(l => `[${l.time}] [${l.level}] ${l.message}`).join('\n')], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = `maa-log-${new Date().toISOString().split('T')[0]}.txt`; a.click()
    URL.revokeObjectURL(url)
  }

  const modeIdx = CONTENT_MODES.findIndex(o => o.id === contentMode)
  const logTrack = useSwipeModeTrack({
    count: CONTENT_MODES.length, index: modeIdx,
    onChange: i => { if (CONTENT_MODES[i]) setContentMode(CONTENT_MODES[i].id) },
    extraIgnoreSelector: '.log-mode-shell, .log-toolbar-card',
  })

  return (
    <SpringLayoutGroup id="log-viewer">
      <div className="app-page log-viewer ios-workspace-page ios-borderless-cards app-swipe-surface" {...logTrack.handlers}>
        <div className="app-stack-section">
          <PageHeader title="日志" mobileLayout="inline" actions={<FloatingStatusIndicator />} />

          <SpringPresence show={Boolean(notice)} preset="collapse" className="shrink-0">
            {notice && (
              <SmoothPanel cornerSize="compact" surfaceClassName={`log-notice ${notice.type === 'error' ? 'is-error' : 'is-success'}`} role={notice.type === 'error' ? 'alert' : 'status'} aria-live={notice.type === 'error' ? 'assertive' : 'polite'}>
                {notice.type === 'error' ? <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />}
                <span>{notice.text}</span>
                <IconButton icon={<X className="h-4 w-4" aria-hidden="true" />} onClick={() => setNotice(null)} variant="ghost" size="sm" title="关闭提示" aria-label="关闭提示" />
              </SmoothPanel>
            )}
          </SpringPresence>

          <SpringReflow className="log-controls-bar">
            <div className="log-mode-shell" ref={logModeRef}>
              <GlassSegmented
                options={CONTENT_MODES.map(o => ({ label: o.label, icon: o.id === 'summary' ? <List className="h-4 w-4" aria-hidden="true" /> : <FileText className="h-4 w-4" aria-hidden="true" /> }))}
                value={modeIdx} onChange={i => { if (!logTrack.isAnimating() && CONTENT_MODES[i]) setContentMode(CONTENT_MODES[i].id) }}
                aria-label="日志内容模式" className="log-mode-segmented"
              />
            </div>

            <Card className="log-card log-toolbar-card" padding="none" smoothCorners>
              <CardContent className="log-toolbar">
                <div className="log-toolbar-controls">
                  <div className={`log-toggle-control flex min-h-11 min-w-0 items-center justify-between gap-4 ${viewingHistory ? 'opacity-50' : ''}`}>
                    <span className="truncate text-xs font-medium text-secondary">自动滚动</span>
                    <Switch compact checked={autoScroll} onChange={setAutoScroll} label="自动滚动" disabled={viewingHistory} />
                  </div>
                  <div className={`log-toggle-control flex min-h-11 min-w-0 items-center justify-between gap-4 ${currentRunId ? '' : 'opacity-50'}`}>
                    <span className="truncate text-xs font-medium text-secondary">仅本次运行</span>
                    <Switch compact checked={runOnly && Boolean(currentRunId)} onChange={setRunOnly} label="仅显示本次运行日志" disabled={!currentRunId} />
                  </div>
                  <div className="log-toggle-control flex min-h-11 min-w-0 items-center justify-between gap-4">
                    <span className="truncate text-xs font-medium text-secondary">折叠重复</span>
                    <Switch compact checked={collapseRepeats} onChange={setCollapseRepeats} label="折叠重复日志" />
                  </div>
                  <Select value={filter} onChange={v => setFilter(v as LogFilter)} aria-label="日志级别" className="log-level-select col-span-2 w-full sm:col-auto sm:w-36" options={[{ value: 'all', label: '全部级别' }, { value: 'ERROR', label: '错误' }, { value: 'WARN', label: '警告' }, { value: 'INFO', label: '信息' }, { value: 'DEBUG', label: '调试' }]} />
                  <Input value={search} onChange={setSearch} placeholder="搜索日志内容" aria-label="搜索日志内容" icon={<Search className="h-4 w-4" aria-hidden="true" />} className="log-search-input col-span-2 w-full sm:col-auto sm:min-w-44 sm:flex-1" />
                </div>
                <div className="log-toolbar-actions">
                  <Button onClick={() => setConfirmAction('clear')} variant="outline" size="sm" icon={<Trash2 className="h-4 w-4" aria-hidden="true" />} disabled={actionBusy || viewingHistory}>清空</Button>
                  <Button onClick={exportLogs} variant="primary" size="sm" liquid icon={<Download className="h-4 w-4" aria-hidden="true" />} disabled={filteredLogs.length === 0}>导出</Button>
                </div>
              </CardContent>
            </Card>
          </SpringReflow>

          <div className="log-workspace-grid">
            <SpringReflow className="flex min-h-0 min-w-0 flex-1 flex-col">
              <SwipeModePager track={logTrack} index={modeIdx} className="log-console-pager">
                {CONTENT_MODES.map(({ id: mode }) => {
                  const modeReadable = readableByMode[mode], modeLogs = visibleByMode[mode]
                  return (
                    <LogModeCard
                      key={mode} active={mode === contentMode} title={viewingHistory ? '历史日志' : '实时日志'} count={modeLogs.length}
                      viewingHistory={viewingHistory} onBackToRealtime={backToRealtime} selectedFile={selectedFile} loading={loading}
                      activeError={viewingHistory ? historyError : realtimeError} logsCount={logs.length} visibleLogs={modeLogs}
                      summaryEmpty={logs.length > 0 && modeReadable.length === 0} filteredEmpty={modeReadable.length > 0 && modeLogs.length === 0}
                      autoScroll={autoScroll} atLogTop={atLogTop} atLogBottom={atLogBottom} newLogCount={newLogCount}
                      collapseRepeats={collapseRepeats} containerRef={logContainerRef} onScroll={updateScroll}
                      onRetry={() => { if (viewingHistory && selectedFile) void viewHistoryFile(selectedFile); else void loadRealtimeLogs() }}
                      onJumpToLatest={scrollToLatest}
                    />
                  )
                })}
              </SwipeModePager>
            </SpringReflow>

            <SpringCard className="flex min-h-0 min-w-0 flex-col">
              <Card className="log-card log-history-card min-w-0" padding="none" smoothCorners>
                <CardHeader
                  title="历史日志文件"
                  actions={
                    <div className="log-console-heading-actions">
                      <span className="log-count hidden sm:inline-flex">{keepNumberWithUnit(`${historyFiles.length} 个`)}</span>
                      <Button onClick={() => setConfirmAction('cleanup')} variant="outline" size="sm" icon={<Trash2 className="h-4 w-4" aria-hidden="true" />} disabled={actionBusy || historyFiles.length === 0 || viewingHistory}>清理旧日志</Button>
                    </div>
                  }
                />
                <CardContent className="log-history-content app-single-screen-scroll app-scroll-stable">
                  <SpringPresence show={Boolean(historyError && !viewingHistory)} preset="fadeSlide">
                    {historyError && !viewingHistory && (
                      <div className="log-history-state is-error flex-wrap px-4 py-6" role="alert">
                        <AlertCircle className="h-5 w-5" aria-hidden="true" /><span>{historyError}</span>
                        <Button type="button" variant="outline" size="sm" onClick={() => void loadHistoryFiles()}>重新加载</Button>
                      </div>
                    )}
                  </SpringPresence>
                  <SpringPresence show={!historyError && historyFiles.length === 0} preset="fadeSlide">
                    <div className="log-history-state"><FileText className="h-5 w-5" aria-hidden="true" /><p>暂无历史日志</p></div>
                  </SpringPresence>
                  {!historyError && historyFiles.length > 0 && (
                    <div className="log-history-list">
                      {historyFiles.map(file => (
                        <button key={file.path} type="button" onClick={() => void viewHistoryFile(file)} className={`log-history-row ${selectedFile?.path === file.path ? 'is-active' : ''}`} aria-current={selectedFile?.path === file.path ? 'true' : undefined}>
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
            </SpringCard>
          </div>

          <ConfirmDialog
            isOpen={confirmAction !== null} onClose={() => setConfirmAction(null)} onConfirm={handleConfirm}
            title={confirmAction === 'clear' ? '清空当前日志视图？' : '清理旧日志文件？'}
            message={confirmAction === 'clear' ? '只隐藏当前页面已经显示的日志，不删除服务端共享日志；新日志仍会继续显示。' : '系统会删除较旧的日志文件，只保留最新的 10 MB。此操作无法撤销。'}
            confirmText={confirmAction === 'clear' ? '清空视图' : '确认清理'} variant="danger"
          />
        </div>
      </div>
    </SpringLayoutGroup>
  )
}
