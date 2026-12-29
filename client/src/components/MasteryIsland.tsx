import { useEffect } from 'react'
import { useActivity } from '@/components/islandcn/use-activity'
import type { DotMatrixPatternName } from '@/components/dot-matrix/dot-matrix-patterns'
import { IslandDotGlyph, IslandDotLead, IslandDotRing } from '@/components/islandcn/dot-glyph'
import { ExpandedBottom, SensorRow } from '@/components/islandcn/island-layout'
import { Caption, CompactText, ContextLabel, ExpandedSubtitle, ExpandedTitle, MinimalPair, withBubble } from '@/components/islandcn/island-text'
import { MediaLead, MediaText, MediaTrail, mediaRow } from '@/components/islandcn/media-row'
import { islandAccent } from '@/components/islandcn/theme'
import { useIslandActions } from '@/lib/island'
import { useMasteryStore, type MasteryOutcome } from '@/state'
import type { MasteryQueueStatus } from '@/types/components'
import { MASTERY_ACTIVITY_ID, masteryActiveItem, masteryCampaignCounts, masteryProgressOf, masteryStateText, masteryTitle } from '@/utils/masteryIsland'

const OUTCOME_HOLD_MS = 6_500

function finishOf(status: 'completed' | 'blocked' | 'interrupted'): { title: string; compact: string; color: string; pattern: DotMatrixPatternName } {
  if (status === 'completed') return { title: '专精队列已完成', compact: '完成', color: islandAccent.green, pattern: 'check' }
  return { title: status === 'interrupted' ? '专精状态待复核' : '专精队列受阻', compact: status === 'interrupted' ? '复核' : '受阻', color: islandAccent.orange, pattern: 'cross' }
}

function MasteryActivity({ status, outcome }: { status: MasteryQueueStatus | null; outcome: MasteryOutcome | null }) {
  const island = useIslandActions()
  const color = islandAccent.lagoon
  const progress = masteryProgressOf(status)
  const item = masteryActiveItem(status)
  const skillLine = item ? `${item.operatorName} · ${item.skillName}` : '技能专精'
  const stateText = masteryStateText(status)
  const timing = item?.nextProbeAt && item.phase === 'training'
    ? `下次检查 ${new Date(item.nextProbeAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
    : masteryCampaignCounts(status)

  useActivity(() => {
    if (outcome) {
      const f = finishOf(outcome.status === 'completed' ? 'completed' : outcome.status === 'interrupted' ? 'interrupted' : 'blocked')
      const g = <IslandDotGlyph pattern={f.pattern} color={f.color} />
      return {
        id: MASTERY_ACTIVITY_ID, priority: 1, onPress: () => island.expand(MASTERY_ACTIVITY_ID), label: `${f.title}：${outcome.message || skillLine}`,
        compact: withBubble({ leading: g, trailing: <CompactText color={f.color}>{f.compact}</CompactText> }, g),
        minimal: <MinimalPair leading={g} trailing={<CompactText color={f.color}>{f.compact}</CompactText>} />,
        expanded: {
          leading: <SensorRow glyph={<IslandDotGlyph pattern={f.pattern} color={f.color} size={18} />}><ContextLabel>技能专精</ContextLabel></SensorRow>,
          center: null,
          trailing: <SensorRow align="end"><Caption>已结束</Caption></SensorRow>,
          bottom: <ExpandedBottom gap={4}><ExpandedTitle>{f.title}</ExpandedTitle><ExpandedSubtitle>{outcome.message || skillLine}</ExpandedSubtitle></ExpandedBottom>,
        },
      }
    }
    const leading = <IslandDotLead pattern="breathe" lattice="circle" dot="square" color={color} size={24} />
    const compactRing = <IslandDotRing value={progress.value} color={color} size={24} />
    return {
      id: MASTERY_ACTIVITY_ID, priority: 1, onPress: () => island.expand(MASTERY_ACTIVITY_ID),
      label: `技能专精：${masteryTitle(status)}，${stateText}，已确认 ${progress.percent}%`,
      compact: withBubble({ leading, trailing: compactRing }, leading),
      minimal: leading,
      expanded: {
        leading: <MediaLead><IslandDotLead pattern="breathe" lattice="circle" dot="square" color={color} size={mediaRow.lead} /></MediaLead>,
        center: <MediaText line={skillLine} title={`${stateText} · 已确认 ${progress.done}/${progress.total} 级`} />,
        trailing: <MediaTrail><IslandDotRing value={progress.value} color={color} size={mediaRow.ring} mark="count" /></MediaTrail>,
        bottom: <ExpandedBottom gap={4}><ExpandedSubtitle>{timing}</ExpandedSubtitle></ExpandedBottom>,
      },
    }
  }, [color, island, outcome, progress.done, progress.percent, progress.total, progress.value, skillLine, stateText, timing])

  return null
}

export default function MasteryIsland() {
  const status = useMasteryStore(s => s.status)
  const lastOutcome = useMasteryStore(s => s.lastOutcome)
  const clearLastOutcome = useMasteryStore(s => s.clearLastOutcome)
  const active = (status?.campaign.status ?? 'idle') === 'running'
  const outcome = !active && lastOutcome && lastOutcome.at > 0 ? lastOutcome : null

  useEffect(() => {
    if (!outcome) return undefined
    const elapsed = Date.now() - outcome.at
    if (elapsed >= OUTCOME_HOLD_MS) { clearLastOutcome(); return undefined }
    const timer = window.setTimeout(clearLastOutcome, OUTCOME_HOLD_MS - elapsed)
    return () => window.clearTimeout(timer)
  }, [outcome, clearLastOutcome])

  if (!active && !outcome) return null
  return <MasteryActivity key={status?.campaign.status ?? 'none'} status={status} outcome={outcome} />
}
