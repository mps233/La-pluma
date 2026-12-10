import type { SnapshotConfig } from 'boneyard-js'

export function isBoneyardBuildMode(): boolean {
  return typeof window !== 'undefined' && (window as Window & { __BONEYARD_BUILD?: boolean }).__BONEYARD_BUILD === true
}

export const BONEYARD_SNAPSHOT_CONFIG: SnapshotConfig = {
  // Liquid Glass controls render oversized negative-inset <canvas> layers for drop shadows
  // and refraction; excluding <canvas> keeps bones aligned to actual control bounds.
  excludeTags: ['canvas'],
  excludeSelectors: [
    '.sr-only',
    '[data-glass-drop]',
    '[role="dialog"]',
    '[data-slot="dialog-backdrop"]',
    '[data-slot="dialog-content"]',
    '.dashboard-device-lens',
    '.swipe-mode-slide[aria-hidden="true"]',
    '[inert]',
  ],
}
