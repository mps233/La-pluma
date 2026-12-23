import { beforeEach, describe, expect, it } from 'vitest'
import { useSanityStore } from './sanityStore'

describe('sanityStore', () => {
  beforeEach(() => useSanityStore.getState().reset())

  it('keeps the newest valid reading by reportAt', () => {
    const store = useSanityStore.getState()
    store.mergeReading({ current: 138, max: 210, reportAt: 1_000 })
    store.mergeReading({ current: 14, max: 210, reportAt: 2_000 })
    store.mergeReading({ current: 20, max: 210, reportAt: 1_500 })

    expect(useSanityStore.getState().reading).toEqual({ current: 14, max: 210, reportAt: 2_000 })
  })

  it('ignores invalid readings', () => {
    const store = useSanityStore.getState()
    store.mergeReading({ current: 14, max: 0, reportAt: 1_000 })
    store.mergeReading({ current: Number.NaN, max: 210, reportAt: 1_000 })

    expect(useSanityStore.getState().reading).toBeNull()
  })
})
