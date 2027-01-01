import { useSyncExternalStore } from 'react'
import { getSystemPrefersDark, subscribeSystemPrefersDark, useUIStore } from '@/state'

export type ResolvedTheme = 'light' | 'dark'

const readSystemDark = () => getSystemPrefersDark()

/**
 * The theme that is actually painted right now.
 *
 * The stored preference can be `system`, in which case the appearance follows
 * the OS and must keep updating when the user flips the system setting. The
 * boot script in index.html already writes `html.dark`, so components only need
 * this to pick the matching asset variant.
 */
export function useResolvedTheme(): ResolvedTheme {
  const theme = useUIStore(state => state.theme)
  const systemDark = useSyncExternalStore(subscribeSystemPrefersDark, readSystemDark, () => false)

  if (theme === 'system') return systemDark ? 'dark' : 'light'
  return theme
}
