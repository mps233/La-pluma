// @vitest-environment node

import { describe, expect, it } from 'vitest'

import type { IslandClock } from './clock'
import { islandMotion } from './motion'
import { createIslandStore } from './store'

/**
 * A group's alert hands over in two steps: the shown member leaves to idle, the
 * island waits `motion.group.handoff`, then expands the alerting one. While that
 * wait is pending, `snapshot.expanded` is already null again — the same as when
 * nothing is expanded at all. `end()` used that nullness rather than "was this
 * the expanded activity" to decide whether to cancel pending alert timers, so
 * ending any other activity during a handoff silently cancelled it.
 *
 * Ported from islandcn commit d840bbc (PR #5).
 */
const createTestClock = () => {
  let time = 0
  let nextId = 1
  let timers: { id: number; at: number; run: (due: number) => void }[] = []
  const clock: IslandClock = {
    now: () => time,
    onFrame: () => () => {},
    at(at, run) {
      const id = nextId++
      timers.push({ id, at, run })
      return () => {
        timers = timers.filter((timer) => timer.id !== id)
      }
    },
  }
  const advance = (ms: number) => {
    const target = time + ms
    for (;;) {
      const due = timers.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0]
      if (!due) break
      timers = timers.filter((timer) => timer.id !== due.id)
      time = due.at
      due.run(due.at)
    }
    time = target
  }
  return { clock, advance }
}

describe('island alert handoff', () => {
  it('does not cancel another group’s handoff when an unrelated activity ends', () => {
    const { clock, advance } = createTestClock()
    const store = createIslandStore({ clock, motion: () => islandMotion })

    store.api.start({ id: 'a', group: 'news', compact: { leading: 'A' } })
    store.api.start({ id: 'b', group: 'news', compact: { leading: 'B' } })
    store.api.start({ id: 'timer', compact: { leading: 'T' } })

    // "b" is hidden behind "a", so alerting it starts a handoff.
    store.api.update('b', { alert: true })
    expect(store.getSnapshot().expanded).toBeNull()
    expect(store.getSnapshot().handoff).toBe('news')

    // An unrelated activity ends while the handoff is pending.
    store.api.end('timer')
    expect(store.getSnapshot().handoff).toBe('news')

    advance(islandMotion.group.handoff * 1000 + 1)
    expect(store.getSnapshot().handoff).toBeNull()
    expect(store.getSnapshot().expanded?.id).toBe('b')

    advance(islandMotion.group.window * 1000)
    expect(store.getSnapshot().expanded).toBeNull()
  })

  it('cancels a handoff when the activity it waits for ends', () => {
    const { clock, advance } = createTestClock()
    const store = createIslandStore({ clock, motion: () => islandMotion })

    store.api.start({ id: 'a', group: 'news', compact: { leading: 'A' } })
    store.api.start({ id: 'b', group: 'news', compact: { leading: 'B' } })
    store.api.update('b', { alert: true })
    expect(store.getSnapshot().handoff).toBe('news')

    store.api.end('b')
    expect(store.getSnapshot().handoff).toBeNull()

    advance(islandMotion.group.handoff * 1000 + 1)
    expect(store.getSnapshot().expanded).toBeNull()
  })
})
