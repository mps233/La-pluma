/** Runtime flag injected by the MyGo desktop shell before the app scripts. */
export function isDesktopRuntime(): boolean {
  if (typeof window === 'undefined') return false
  return (window as Window & { __LA_PLUMA_DESKTOP__?: boolean }).__LA_PLUMA_DESKTOP__ === true
}

/** Desktop OS platform injected by the MyGo desktop shell ('darwin' | 'windows' | 'linux' | ''). */
export function getDesktopPlatform(): string {
  if (typeof window === 'undefined') return ''
  const p = (window as Window & { __LA_PLUMA_PLATFORM__?: unknown }).__LA_PLUMA_PLATFORM__
  return typeof p === 'string' ? p : ''
}