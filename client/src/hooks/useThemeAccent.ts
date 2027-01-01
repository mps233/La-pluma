import { useResolvedTheme } from '@/hooks/useResolvedTheme'

/**
 * The app's system accent (`--app-accent`), resolved for island content that draws on its own black
 * pill. The island cannot use the CSS variable directly because the SVG fills need a concrete colour
 * to derive their dimmed track, so the effective theme token is read at render time.
 */
export function useThemeAccent(): string {
  useResolvedTheme()
  if (typeof window === 'undefined') return 'currentColor'
  return window.getComputedStyle(document.documentElement).getPropertyValue('--app-accent').trim() || 'currentColor'
}
