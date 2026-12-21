import { Island, IslandProvider } from '@/lib/island'
import RunIsland from './RunIsland'
import MaaUpdateIsland from './MaaUpdateIsland'
import MasteryIsland from './MasteryIsland'
import SanityBatteryIsland from './SanityBatteryIsland'

/**
 * The whole island subsystem lives behind one lazy boundary: the provider,
 * the live surface, the four activity adapters, the islandcn visuals, and
 * their icon package. Keeping it together means a single async chunk instead
 * of leaking pieces back into the entry graph.
 */
const DESKTOP_ISLAND_METRICS = {
  sensor: { opacity: 0 },
  idle: { width: 58, height: 36 },
  compact: { height: 36, sensorWidth: 34, maxSlotWidth: 96 },
  minimal: { height: 36, detached: { minWidth: 36 } },
} as const

export default function IslandLayer() {
  return (
    <IslandProvider metrics={DESKTOP_ISLAND_METRICS}>
      <div className="la-pluma-island-layer">
        <Island placement="container" label="La Pluma 活动" />
        <RunIsland />
        <MaaUpdateIsland />
        <MasteryIsland />
        <SanityBatteryIsland />
      </div>
    </IslandProvider>
  )
}
