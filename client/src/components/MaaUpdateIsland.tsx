import { useEffect, useRef } from 'react'
import { useActivity } from '@/components/islandcn/use-activity'
import type { DotMatrixPatternName } from '@/components/dot-matrix/dot-matrix-patterns'
import { IslandDotGlyph } from '@/components/islandcn/dot-glyph'
import { ExpandedBottom, SensorRow } from '@/components/islandcn/island-layout'
import { Caption, CompactText, ContextLabel, ExpandedSubtitle, ExpandedTitle, MinimalPair, withBubble } from '@/components/islandcn/island-text'
import { islandAccent } from '@/components/islandcn/theme'
import { TickingTime } from '@/components/islandcn/ticking-time'
import { useMaaUpdateIsland } from '@/hooks/useMaaUpdateIsland'
import { useIslandActions } from '@/lib/island'
import { MAA_UPDATE_LABELS, type MaaUpdateKind, type MaaUpdateOperation } from '@/state'
import { formatDurationMs } from '@/utils/format'

const ACTIVITY_ID = 'la-pluma-maa-update'
const PATTERNS: Record<MaaUpdateKind, DotMatrixPatternName> = { core: 'rain', resources: 'wave' }
const CTX_LABELS: Record<MaaUpdateKind, string> = { core: 'MaaCore', resources: '资源' }

function phaseOf(op: MaaUpdateOperation): { title: string; displayTitle: string; detail: string; compact: string; color: string; pattern: DotMatrixPatternName } {
  const name = MAA_UPDATE_LABELS[op.kind]
  if (op.state === 'running') {
    const pct = typeof op.percent === 'number' && op.percent > 0 && op.percent < 100 ? `${op.percent}%` : ''
    return { title: `${name} 更新中`, displayTitle: pct ? `正在更新 ${pct}` : '正在更新', detail: op.detail, compact: pct, color: islandAccent.blue, pattern: PATTERNS[op.kind] }
  }
  if (op.state === 'success') return { title: `${name} 已更新`, displayTitle: '更新完成', detail: op.message || '更新完成', compact: '完成', color: islandAccent.green, pattern: 'check' }
  return { title: `${name} 更新失败`, displayTitle: '更新失败', detail: op.message || '请稍后重试', compact: '失败', color: islandAccent.red, pattern: 'cross' }
}

function UpdateActivity({ operation }: { operation: MaaUpdateOperation }) {
  const island = useIslandActions()
  const phase = phaseOf(operation)
  const running = operation.state === 'running', { color } = phase, { startedAt } = operation
  const duration = operation.finishedAt === null ? null : formatDurationMs(operation.finishedAt - startedAt)

  const controls = useActivity(() => {
    const leading = <IslandDotGlyph pattern={phase.pattern} color={color} size={22} />
    const trailingSpinner = <IslandDotGlyph pattern="spinner" lattice="ring" color={color} size={20} />
    return {
      id: ACTIVITY_ID, priority: 2, onPress: () => island.expand(ACTIVITY_ID), label: `${phase.title}：${phase.detail}`,
      compact: withBubble({ leading, trailing: running ? trailingSpinner : <CompactText color={color}>{phase.compact}</CompactText> }, leading),
      minimal: <MinimalPair leading={leading} trailing={running ? <IslandDotGlyph pattern="spinner" lattice="ring" color={color} size={18} /> : <CompactText color={color}>{phase.compact}</CompactText>} />,
      expanded: {
        leading: <SensorRow glyph={<IslandDotGlyph pattern={phase.pattern} color={color} size={18} />}><ContextLabel>{CTX_LABELS[operation.kind]}</ContextLabel></SensorRow>,
        trailing: <SensorRow align="end">{running ? <CompactText color={color}><TickingTime source={{ kind: 'elapsed', since: startedAt }} /></CompactText> : duration ? <Caption>{duration}</Caption> : null}</SensorRow>,
        bottom: <ExpandedBottom gap={4}><ExpandedTitle>{phase.displayTitle}</ExpandedTitle><ExpandedSubtitle>{phase.detail}</ExpandedSubtitle></ExpandedBottom>,
      },
    }
  }, [color, duration, phase.compact, phase.detail, phase.displayTitle, phase.pattern, phase.title, operation.kind, running, startedAt])

  const alerted = useRef<number | null>(null)
  useEffect(() => {
    if (operation.state !== 'error' || alerted.current === operation.token) return
    alerted.current = operation.token
    controls.alert()
  }, [controls, operation.state, operation.token])

  return null
}

export default function MaaUpdateIsland() {
  const { operation } = useMaaUpdateIsland()
  return operation ? <UpdateActivity operation={operation} /> : null
}
