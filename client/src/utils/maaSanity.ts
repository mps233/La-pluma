export interface SanityReading { current: number; max: number; reportAt: number }
export interface SanityProjection extends SanityReading { value: number; level: number; charging: boolean; timeToFull: number }

const SANITY_POINT_MS = 6 * 60_000

export function projectSanity(reading: SanityReading, now: number = Date.now()): SanityProjection {
  const value = Math.min(reading.max, reading.current + Math.floor(Math.max(0, now - reading.reportAt) / SANITY_POINT_MS))
  return { ...reading, value, level: reading.max > 0 ? value / reading.max : 0, charging: value < reading.max, timeToFull: Math.max(0, (reading.max - value) * SANITY_POINT_MS) }
}
