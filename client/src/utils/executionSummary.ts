import type { AgentRunState } from '@/types/run'

type Rec = Record<string, unknown>
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : null }
const sumField = (list: Rec[], key: string) => list.reduce((s, a) => s + (num(a[key]) || 0), 0)

function lastTaskOf(entries: unknown): string | undefined {
  if (!Array.isArray(entries)) return undefined
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]
    if (e && typeof e === 'object' && 'task' in e && typeof e.task === 'string') return e.task
  }
  return undefined
}

export function formatExecutionSummary(value: unknown): string | undefined {
  if (typeof value === 'string') return value || undefined
  if (!value || typeof value !== 'object') return undefined
  const s = value as Rec
  const ok = num(s.successCount), fail = num(s.failedCount), skip = num(s.skippedCount), ms = num(s.durationMs)
  const parts = [
    ok !== null && `成功 ${ok}`,
    fail !== null && fail > 0 && `失败 ${fail}`,
    skip !== null && skip > 0 && `跳过 ${skip}`,
    ms !== null && `${Math.max(1, Math.round(ms / 1000))} 秒`,
  ].filter(Boolean) as string[]
  return parts.length > 0 ? parts.join(' · ') : undefined
}

export function getExecutionLastTask(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined
  const s = value as Rec
  return lastTaskOf(s.actions) || lastTaskOf(s.summaries) || lastTaskOf(s.errors)
}

export function formatExecutionActionSummary(actions: unknown, state?: AgentRunState): string | undefined {
  if (!Array.isArray(actions) || actions.length === 0) return undefined
  const list = actions.filter((a): a is Rec => Boolean(a && typeof a === 'object'))
  if (list.length === 0) return undefined

  const all = (kind: string) => list.every(a => a.action === kind)
  const ok = list.filter(a => a.status === 'success').length
  const skip = list.filter(a => a.status === 'skipped').length
  const fail = list.filter(a => a.status === 'failed').length

  if (all('recruit')) {
    const started = sumField(list, 'startedCount'), collected = sumField(list, 'collectedCount')
    const expedited = sumField(list, 'expeditedCount'), refreshed = sumField(list, 'refreshCount')
    const highest = list.reduce((m, a) => Math.max(m, num(a.highestLevel) || 0), 0)
    const preserved = list.filter(a => Array.isArray(a.preservedTags) && a.preservedTags.length > 0).length
    const parts = [fail > 0 ? '公招失败' : '公招完成']
    if (started > 0) parts.push(`招募 ${started} 次`)
    if (collected > 0) parts.push(`收取 ${collected} 次`)
    if (expedited > 0) parts.push(`加急 ${expedited} 次`)
    if (refreshed > 0) parts.push(`刷新 ${refreshed} 次`)
    if (highest > 0) parts.push(`最高 ${highest} 星`)
    if (preserved > 0) parts.push(`保留 ${preserved} 个槽位`)
    if (fail > 0) parts.push(`失败 ${fail} 项`)
    if (parts.length === 1 && skip > 0) parts[0] = '公招已跳过'
    return parts.join(' · ')
  }

  if (all('infrast')) {
    const a = list[0]!
    if (skip > 0 && Array.isArray(a.configuredFacilities) && a.configuredFacilities.length === 0) return '基建任务 · 已跳过'
    const parts = [fail > 0 ? '基建失败' : '基建完成']
    if (a.rewardCollected === true) parts.push('收取产物')
    if (a.rotationApplied === true) parts.push('完成换班')
    if (a.droneUsed === true) parts.push('使用无人机')
    const recv = num(a.cluesReceived) || 0, sent = num(a.cluesSent) || 0
    if (recv > 0) parts.push(`收线索 ${recv} 次`)
    if (sent > 0) parts.push(`送线索 ${sent} 次`)
    if (a.clueExchange === true) parts.push('线索交流')
    if (a.trainingContinued === true) parts.push('继续专精')
    else if (a.trainingCompleted === true) parts.push('专精完成')
    else if (a.trainingProcessing === true) parts.push('专精进行中')
    if (parts.length === 1 && Array.isArray(a.configuredFacilities)) parts.push(`${a.configuredFacilities.length} 类设施`)
    if (parts.length === 1 && skip > 0) parts.push('已跳过')
    return parts.join(' · ')
  }

  if (all('mall')) {
    const a = list[0]!
    if (skip > 0) return '信用收支 · 已跳过'
    const visited = num(a.visitedCount) || 0, bought = num(a.purchasedCount) || 0
    return [
      fail > 0 ? '信用收支失败' : '信用收支完成',
      visited > 0 && `访问 ${visited} 位好友`,
      a.creditCollected === true && '领取信用',
      bought > 0 && `购买 ${bought} 件`,
      a.noMoney === true && '信用不足',
      a.visitLimited === true && '访问已达上限',
      a.noFriends === true && '暂无好友',
    ].filter(Boolean).join(' · ')
  }

  if (all('fight')) {
    const times = sumField(list, 'times'), drops = sumField(list, 'dropCount')
    const stages = [...new Set(list.map(a => typeof a.stage === 'string' ? a.stage.trim() : '').filter(Boolean))]
    const parts = [fail > 0 ? (ok > 0 ? '作战部分完成' : '作战失败') : ok > 0 ? '作战完成' : '作战任务']
    if (stages.length === 1 && times > 0) parts.push(`${stages[0]} ${times} 次`)
    else if (stages.length > 1) { parts.push(`${stages.length} 个关卡`); if (times > 0) parts.push(`共 ${times} 次`) }
    if (drops > 0) parts.push(`掉落 ${drops} 种`)
    if (skip > 0) parts.push(`跳过 ${skip} 个`)
    if (fail > 0) parts.push(`失败 ${fail} 个`)
    if (list.some(a => a.sanityDepleted === true)) parts.push('理智耗尽')
    return parts.join(' · ')
  }

  const isAward = all('award')
  const lead = state === 'stopped'
    ? '流程已终止'
    : state === 'interrupted'
      ? '流程已中断'
      : state === 'failed'
        ? (ok > 0 ? '流程部分失败' : '流程执行失败')
        : isAward
          ? '奖励检查完成'
          : '流程执行完成'
  return [
    lead,
    ok > 0 && `${isAward && !state ? '领取' : '成功'} ${ok} 项`,
    skip > 0 && `跳过 ${skip} 项`,
    fail > 0 && `失败 ${fail} 项`,
  ].filter(Boolean).join(' · ')
}
