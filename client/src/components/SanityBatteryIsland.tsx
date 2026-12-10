import { useCallback, useState, useSyncExternalStore } from 'react'
import { BatteryGlyph, ChargingRowLabel } from '@/components/islandcn/battery-activity'
import { CompactText, MinimalPair, NumberText, withBubble } from '@/components/islandcn/island-text'
import { islandAccent, islandInk } from '@/components/islandcn/theme'
import { useActivity } from '@/components/islandcn/use-activity'
import { islandMetrics, useIsland, useIslandActions } from '@/lib/island'
import { useMaaSanity } from '@/hooks/useMaaSanity'
import { useThemeAccent } from '@/hooks/useThemeAccent'
import { useStatusStore } from '@/state'
import type { SanityProjection } from '@/utils/maaSanity'

const ACTIVITY_ID = 'la-pluma-sanity'
const exp = islandMetrics.expanded
const rowHeight = exp.minHeight - exp.padding.top - exp.padding.bottom
const trailingShift = exp.padding.side - (exp.padding.trailing ?? exp.padding.side)
const compactLeading = { display: 'inline-flex', alignItems: 'center', width: 'max-content', paddingLeft: 5, paddingRight: 2 } as const
const compactTrailing = { display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', width: 'max-content', gap: 5, paddingLeft: 2, paddingRight: 3 } as const

function useMinWidth(query: string) {
  const subscribe = useCallback((onChange: () => void) => {
    const mq = window.matchMedia?.(query)
    if (!mq) return () => undefined
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return useSyncExternalStore(subscribe, () => Boolean(window.matchMedia?.(query).matches), () => false)
}

function SanityBattery({ sanity }: { sanity: SanityProjection }) {
  const island = useIslandActions()
  const full = sanity.value >= sanity.max
  const mins = Math.max(1, Math.round(sanity.timeToFull / 60_000))
  const [shownAt] = useState(() => performance.now())
  const accent = useThemeAccent()
  const gaugeColor = full ? islandAccent.greenFill : accent
  const statusColor = full ? islandAccent.green : islandInk.secondary
  const label = full ? '已回满' : '恢复中'
  const expandedLabel = full ? '理智已满' : '理智恢复'
  const detail = full ? `上限 ${sanity.max}` : mins < 60 ? `还需 ${mins} 分钟` : `还需 ${Math.floor(mins / 60)} 小时`

  useActivity(() => ({
    id: ACTIVITY_ID, priority: -1, onPress: () => island.expand(ACTIVITY_ID),
    label: `理智 ${sanity.value} / ${sanity.max}，${full ? '已回满' : detail}`,
    compact: withBubble(
      {
        leading: (
          <span style={compactLeading}>
            <CompactText color={statusColor} style={{ flex: 'none', overflow: 'visible', textOverflow: 'clip', fontSize: 13.5, fontWeight: full ? 600 : 500 }}>
              {label}
            </CompactText>
          </span>
        ),
        trailing: (
          <span style={compactTrailing}>
            <CompactText color={islandInk.primary} style={{ flex: 'none', overflow: 'visible', textOverflow: 'clip' }}><NumberText value={sanity.value} motion="steady" /></CompactText>
            <BatteryGlyph level={sanity.level} color={gaugeColor} width={34} fillSince={shownAt} />
          </span>
        ),
      },
      <BatteryGlyph level={sanity.level} color={gaugeColor} width={20} fillSince={shownAt} />,
    ),
    minimal: <MinimalPair leading={<BatteryGlyph level={sanity.level} color={gaugeColor} width={22} fillSince={shownAt} />} trailing={<CompactText color={islandInk.primary}><NumberText value={sanity.value} motion="steady" /></CompactText>} />,
    expanded: {
      leading: <ChargingRowLabel detail={detail} color={full ? islandAccent.green : islandInk.primary}>{expandedLabel}</ChargingRowLabel>,
      trailing: (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', height: rowHeight, position: 'relative', right: trailingShift, gap: 7 }}>
          <CompactText color={islandInk.primary}>
            <NumberText value={sanity.value} motion="steady" />
            <span style={{ color: islandInk.secondary, fontWeight: 500 }}> / {sanity.max}</span>
          </CompactText>
          <BatteryGlyph level={sanity.level} color={gaugeColor} width={36} fillSince={shownAt} />
        </div>
      ),
    },
  }), [detail, expandedLabel, full, gaugeColor, island, label, sanity.level, sanity.max, sanity.value, shownAt, statusColor])

  return null
}

export default function SanityBatteryIsland() {
  const wide = useMinWidth('(min-width: 640px)')
  const running = useStatusStore(s => s.runStatus.isRunning)
  const sanity = useMaaSanity(running, wide)
  const island = useIsland()
  if (!wide || !sanity || running || island.activities.some(a => a.id !== ACTIVITY_ID)) return null
  return <SanityBattery sanity={sanity} />
}
