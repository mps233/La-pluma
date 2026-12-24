interface LogMessageRewrite { message: string; level?: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' }

const TASK_NAMES: Record<string, string> = {
  StartUp: '启动游戏', CloseDown: '关闭游戏', Fight: '作战', Award: '领取奖励', Mall: '信用商店', Recruit: '自动公招',
  Infrast: '基建换班', Depot: '仓库识别', Roguelike: '集成战略', ReclamationAlgorithm: '生息演算', Copilot: '作业执行', SSSCopilot: '保全作业',
}
const REASONS: Record<string, LogMessageRewrite> = {
  Completed: { message: '完成' }, Stopped: { message: '已停止', level: 'WARN' }, Error: { message: '失败', level: 'ERROR' },
  Unfinished: { message: '未完成' }, Unstarted: { message: '未开始' },
}
const EXPLORE_STATE: Record<string, string> = { Passed: '通过', Failed: '失败', Abandoned: '放弃', Unknown: '未知' }
const COMMAND_NAMES: Record<string, string> = {
  run: '自动化任务', startup: '启动游戏', fight: '理智作战', roguelike: '集成战略', copilot: '作业执行',
  dir: '读取配置', log: '读取日志', activity: '读取活动', version: '读取版本',
}

function summarizeTaskSummaryLine(message: string): LogMessageRewrite | null {
  const m = message.match(/^\[([^\]]+)\](.*)$/)
  const reason = m?.[2]?.match(/\s(Completed|Stopped|Error|Unfinished|Unstarted)$/)?.[1]
  const reasonText = reason ? REASONS[reason] : undefined
  if (!m || !reasonText) return null
  const tail = m[2] ?? ''
  const times = [...tail.matchAll(/\b\d{2}:\d{2}:\d{2}\b/g)].map(i => i[0])
  const duration = tail.match(/\(([^)]+)\)/)?.[1]
  const rawName = String(m[1] || '').trim()
  const taskName = TASK_NAMES[rawName] || rawName.replace(/Task(?:Plugin)?$/, '') || '未知任务'
  return {
    message: [`任务总结：${taskName}`, times[0] && `${times[0]} 开始`, times[1] && `${times[1]} 结束`, duration && `耗时 ${duration}`, reasonText.message].filter(Boolean).join(' · '),
    level: reasonText.level,
  }
}

function summarizeSummaryDetail(message: string): LogMessageRewrite | null {
  if (message === 'Explorations:') return { message: '探索记录' }
  if (message === 'Detected tags:') return { message: '识别候选标签' }
  const exp = message.match(/^(\d+)\.\s+(Passed|Failed|Abandoned|Unknown);$/)
  if (exp) return { message: `第 ${exp[1]} 次探索：${EXPLORE_STATE[exp[2]!]}` }
  if (/^(?:(?:Passed|Failed|Abandoned|Unknown) \d+)(?:, (?:Passed|Failed|Abandoned|Unknown) \d+)*$/.test(message)) {
    return { message: `结局：${message.replace(/(Passed|Failed|Abandoned|Unknown) (\d+)/g, (_, s: string, c: string) => `${EXPLORE_STATE[s]} ${c}`).replace(/, /g, ' · ')}` }
  }
  const invest = message.match(/^Total invest (-?\d+) originium ingotes$/)
  if (invest) return { message: `累计投资 ${invest[1]} 源石锭` }
  const gained = message.match(/^Total gained (-?\d+) exp$/)
  if (gained) return { message: `累计获得 ${gained[1]} 经验` }
  const fight = message.match(/^Fight (\S+?)(?: (\d+) times)?(?:, used (\d+) medicine)?(?: \(\d+ expiring\))?(?:, used (\d+) stone)?(, drops:)?$/)
  if (fight) {
    return { message: [`作战 ${fight[1]}${fight[2] ? ` ×${fight[2]}` : ''}`, fight[3] && `使用 ${fight[3]} 瓶理智药`, fight[4] && `使用 ${fight[4]} 源石`, fight[5] && '掉落：'].filter(Boolean).join(' · ') }
  }
  const totalDrops = message.match(/^total drops: (.+)$/)
  if (totalDrops) return { message: `合计掉落：${totalDrops[1]!.replace(/,\s*/g, '、')}` }
  const recruit = message.match(/^(\d+)\. (★+) (.+)$/)
  if (recruit) {
    const tail = recruit[3]!
    const state = tail.match(/, (Refreshed|Recruited)$/)?.[1]
    const tags = tail.replace(/, (Refreshed|Recruited)$/, '').replace(/, /g, '、')
    return { message: `第 ${recruit[1]} 条：${recruit[2]} ${tags}${state === 'Refreshed' ? '（已刷新）' : state === 'Recruited' ? '（已招募）' : ''}` }
  }
  const dropList = message.match(/^(\d+)\. ([^,×]+ × \d+(?:, [^,×]+ × \d+)*)$/)
  if (dropList) return { message: `第 ${dropList[1]} 次：${dropList[2]!.replace(/, /g, '、')}` }
  const recruited = message.match(/^Recruited (\d+) times$/)
  if (recruited) return { message: `已招募 ${recruited[1]} 次` }
  const refreshed = message.match(/^Refreshed (\d+) times$/)
  if (refreshed) return { message: `已刷新 ${refreshed[1]} 次` }
  return null
}

function summarizeCliError(message: string): LogMessageRewrite | null {
  const m = message.match(/^Error: (.+)$/)
  if (!m) return null
  const d = m[1]!
  if (d === 'Interrupted by user!') return { message: '任务已按请求停止', level: 'WARN' }
  return { message: d === 'Some error occurred during running task!' ? '任务执行期间发生错误' : `MAA 执行出错：${d}`, level: 'ERROR' }
}

function summarizeCommand(message: string): LogMessageRewrite | null {
  const start = message.match(/^执行命令:\s+maa\s+(\w+)(?:\s+.*?)?,\s*等待完成:\s*(?:true|false)$/)
  if (start) return { message: `开始执行：${COMMAND_NAMES[start[1] || ''] || start[1] || ''}` }
  if (message.startsWith('命令执行已停止:')) return { message: 'MAA 命令已停止', level: 'WARN' }
  const end = message.match(/^命令执行完成:\s+maa\s+(.+?),\s*退出码:\s*(-?\d+)$/)
  if (!end) return null
  const code = Number(end[2])
  return code === 0 ? { message: 'MAA 命令执行完成' } : { message: `MAA 命令执行失败，退出码 ${code}`, level: 'ERROR' }
}

export function summarizeMaaCliSummaryBlock(message: string): LogMessageRewrite | null {
  const lines = String(message || '').split('\n').map(l => l.trim()).filter(Boolean)
  if (lines[0] !== 'Summary') return null
  let header: LogMessageRewrite | null = null
  const details: string[] = []
  for (const line of lines.slice(1)) {
    if (/^-{10,}$/.test(line) || line === 'Summary:') continue
    const task = summarizeTaskSummaryLine(line)
    if (task) { header = task; continue }
    const detail = summarizeSummaryDetail(line)
    if (detail && detail.message !== '探索记录' && detail.message !== '识别候选标签') details.push(detail.message)
  }
  if (!header) return null
  const hasTotalDrops = details.some(t => t.startsWith('合计掉落：'))
  const explorations = details.filter(t => /^第 \d+ 次探索：/.test(t))
  const compacted = details
    .filter(t => !(hasTotalDrops && /^第 \d+ 次：/.test(t)))
    .filter(t => !(explorations.length === 1 && t === explorations[0] && details.some(i => i.startsWith('结局：'))))
    .map(t => t.replace(/^累计投资 (.+) 源石锭$/, '投资 $1 源石锭').replace(/^累计获得 (.+) 经验$/, '经验 $1').replace(/ · 掉落：$/, ''))
  return { message: [header.message, ...compacted].join('\n'), level: header.level }
}

export const summarizeMaaCliMessage = (message: string): LogMessageRewrite | null =>
  summarizeTaskSummaryLine(message) ?? summarizeSummaryDetail(message) ?? summarizeCliError(message) ?? summarizeCommand(message)
