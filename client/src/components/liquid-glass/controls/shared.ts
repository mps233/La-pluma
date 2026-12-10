'use client'
import { useEffect, useState } from 'react'
export type Theme = 'light' | 'dark'
export function useSyncedState<T>(value: T, onChange?: (value: T) => void) {
  const [state, setState] = useState(value)
  useEffect(() => setState(value), [value])
  return [state, (next: T) => { setState(next); onChange?.(next) }] as const
}
export const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3291FF]'
