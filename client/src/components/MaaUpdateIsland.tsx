import { useEffect, useRef } from 'react'
import { useActivity } from '@/components/islandcn/use-activity'
import { Glyph, type GlyphIcon } from '@/components/islandcn/glyph'
import { CheckCircleGlyph, DownloadGlyph, PackageGlyph, TerminalGlyph, WarningGlyph } from '@/components/islandcn/glyphs'
import { ExpandedBottom, SensorRow } from '@/components/islandcn/island-layout'
import { Caption, CompactText, ContextLabel, ExpandedSubtitle, ExpandedTitle, MinimalPair, withBubble } from '@/components/islandcn/island-text'
import { Spinner } from '@/components/islandcn/spinner'
import { islandAccent } from '@/components/islandcn/theme'
import { TickingTime } from '@/components/islandcn/ticking-time'
import { useMaaUpdateIsland } from '@/hooks/useMaaUpdateIsland'
import { useIslandActions } from '@/lib/island'
import { MAA_UPDATE_LABELS, type MaaUpdateKind, type MaaUpdateOperation } from '@/state'
import { formatDurationMs } from '@/utils/format'

const ACTIVITY_ID = 'la-pluma-maa-update'
const ICONS: Record<MaaUpdateKind, GlyphIcon> = { core: DownloadGlyph, cli: TerminalGlyph, resources: PackageGlyph }
const CTX_LABELS: Record<MaaUpdateKind, string> = { core: 'MaaCore', cli: 'MAA CLI', resources: '资源' }

function phaseOf(op: MaaUpdateOperation) {
  const name = MAA_UPDATE_LABELS[op.kind]
  if (op.state === 'running') return { title: `${name} 更新中`, displayTitle: '正在更新', detail: op.detail, compact: '', color: islandAccent.blue, glyph: ICONS[op.kind] }
  if (op.state === 'success') return { title: `${name} 已更新`, displayTitle: '更新完成', detail: op.message || '更新完成', compact: '完成', color: islandAccent.green, glyph: CheckCircleGlyph }
  return { title: `${name} 更新失败`, displayTitle: '更新失败', detail: op.message || '请稍后重试', compact: '失败', color: islandAccent.red, glyph: WarningGlyph }
}

function UpdateActivity({ operation }: { operation: MaaUpdateOperation }) {
  const island = useIslandActions()
  const phase = phaseOf(operation)
  const running = operation.state === 'running', { color } = phase, { startedAt } = operation
  const duration = operation.finishedAt === null ? null : formatDurationMs(operation.finishedAt - startedAt)

  const controls = useActivity(() => {
    const g = <Glyph icon={phase.glyph} color={color} />
    return {
      id: ACTIVITY_ID, priority: 2, onPress: () => island.expand(ACTIVITY_ID), label: `${phase.title}：${phase.detail}`,
      compact: withBubble({ leading: g, trailing: running ? <Spinner size={20} color={color} /> : <CompactText color={color}>{phase.compact}</CompactText> }, g),
      minimal: <MinimalPair leading={g} trailing={running ? <Spinner size={18} color={color} /> : <CompactText color={color}>{phase.compact}</CompactText>} />,
      expanded: {
        leading: <SensorRow glyph={running ? <Spinner size={18} color={color} /> : <Glyph icon={phase.glyph} color={color} size={18} />}><ContextLabel>{CTX_LABELS[operation.kind]}</ContextLabel></SensorRow>,
        trailing: <SensorRow align="end">{running ? <CompactText color={color}><TickingTime source={{ kind: 'elapsed', since: startedAt }} /></CompactText> : duration ? <Caption>{duration}</Caption> : null}</SensorRow>,
        bottom: <ExpandedBottom gap={4}><ExpandedTitle>{phase.displayTitle}</ExpandedTitle><ExpandedSubtitle>{phase.detail}</ExpandedSubtitle></ExpandedBottom>,
      },
    }
  }, [color, duration, phase.compact, phase.detail, phase.displayTitle, phase.glyph, phase.title, operation.kind, running, startedAt])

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
