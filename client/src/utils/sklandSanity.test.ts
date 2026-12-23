import { describe, expect, it } from 'vitest'
import { computeLiveSanity, liveSanityFromProjection } from './sklandSanity'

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

describe('liveSanityFromProjection', () => {
  it('maps a MAA sanity projection to the dashboard live reading shape', () => {
    const nowMs = Date.parse('2026-12-23T01:20:00.000Z')
    const reading = liveSanityFromProjection({
      current: 14,
      max: 210,
      reportAt: nowMs,
      value: 14,
      level: 14 / 210,
      charging: true,
      timeToFull: (210 - 14) * 360_000,
    }, nowMs)

    expect(reading.current).toBe(14)
    expect(reading.max).toBe(210)
    expect(reading.isFull).toBe(false)
    expect(reading.isHigh).toBe(false)
    expect(reading.remainSecs).toBe((210 - 14) * 360)
    expect(reading.fullAtLabel).not.toBeNull()
  })

  it('marks a full projection as full with no remaining time', () => {
    const nowMs = Date.parse('2026-12-23T01:20:00.000Z')
    const reading = liveSanityFromProjection({
      current: 210,
      max: 210,
      reportAt: nowMs,
      value: 210,
      level: 1,
      charging: false,
      timeToFull: 0,
    }, nowMs)

    expect(reading.isFull).toBe(true)
    expect(reading.remainSecs).toBe(0)
    expect(reading.fullAtLabel).toBeNull()
  })
})
