import { describe, expect, it } from 'vitest'
import { computeLiveSanity } from './sklandSanity'

describe('computeLiveSanity', () => {
  it('extrapolates live sanity from completeRecoveryTime', () => {
    const nowMs = Date.parse('2026-12-15T10:00:00.000Z')
    const reading = computeLiveSanity({
      current: 100,
      max: 135,
      reportAt: '2026-12-15T07:30:00.000Z',
      completeRecoveryTime: Math.floor(nowMs / 1000) + 3600,
    }, nowMs)

    expect(reading).not.toBeNull()
    expect(reading?.current).toBe(125)
    expect(reading?.max).toBe(135)
    expect(reading?.isFull).toBe(false)
    expect(reading?.isHigh).toBe(true)
    expect(reading?.remainSecs).toBe(3600)
  })

  it('marks sanity full when completeRecoveryTime has passed', () => {
    const nowMs = Date.parse('2026-12-15T12:00:00.000Z')
    const reading = computeLiveSanity({
      current: 120,
      max: 135,
      reportAt: '2026-12-15T08:00:00.000Z',
      completeRecoveryTime: Math.floor(nowMs / 1000) - 60,
    }, nowMs)

    expect(reading?.current).toBe(135)
    expect(reading?.isFull).toBe(true)
    expect(reading?.remainSecs).toBe(0)
  })
})
