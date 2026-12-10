import { useSyncExternalStore } from 'react'
import { isDesktopRuntime } from '@/desktop/bridge'

const PHONE_WIDTH_QUERY = '(max-width: 639px)'
const LANDSCAPE_TOUCH_QUERY = '(pointer: coarse) and (max-height: 500px)'

function subscribe(callback: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const queries = [window.matchMedia(PHONE_WIDTH_QUERY), window.matchMedia(LANDSCAPE_TOUCH_QUERY)]
  const unsubscribes = queries.map((query) => {
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', callback)
      return () => query.removeEventListener('change', callback)
    }
    query.addListener?.(callback)
    return () => query.removeListener?.(callback)
  })
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe()
  }
}

function getSnapshot() {
  if (isDesktopRuntime()) return false
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(PHONE_WIDTH_QUERY).matches || window.matchMedia(LANDSCAPE_TOUCH_QUERY).matches
}

export function useMobileSheet() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}
