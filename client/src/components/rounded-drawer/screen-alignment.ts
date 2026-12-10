// Adapted from Skywt2003/rounded-drawer (MIT License).
import type { IPhoneEnvironment } from 'iphone-geometry'

/** Screen alignment requires both a known corner and a recognized Safari document origin. */
export function canRenderUnderToolbar(environment: IPhoneEnvironment): boolean {
  return environment.device.isIPhone
    && environment.isSafari
    && environment.ios26OrAbove
    && environment.hasCornerData
    && environment.topInset !== null
    && Number.isFinite(environment.topInset)
}

/** Detect installed standalone/fullscreen web app display modes on the current window. */
export function isStandaloneDisplayMode(): boolean {
  if (typeof window === 'undefined') return false
  const nav = navigator as Navigator & { standalone?: boolean }
  return nav.standalone === true
    || window.matchMedia?.('(display-mode: standalone)').matches === true
    || window.matchMedia?.('(display-mode: fullscreen)').matches === true
}

/**
 * Physical screen-corner matching applies whenever the drawer's bottom sits
 * directly at the iPhone's physical screen edge:
 * - iOS 26+ Safari under-toolbar mode (`canRenderUnderToolbar`), or
 * - iOS Standalone PWA mode (`viewport-fit=cover` spans the physical screen without a browser toolbar).
 */
export function canMatchScreenCorners(
  environment: IPhoneEnvironment,
  options?: { underToolbar?: boolean; standalone?: boolean },
): boolean {
  const allowUnderToolbar = options?.underToolbar ?? true
  const standalone = options?.standalone ?? isStandaloneDisplayMode()
  return (allowUnderToolbar && canRenderUnderToolbar(environment))
    || (standalone && environment.device.isIPhone && environment.hasCornerData)
}
