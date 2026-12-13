import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type PreviewMode = 'off' | 'snapshot' | 'live'

export const previewQualityPresets = {
  power: { label: '省电', fps: 30, maxSize: 720, bitrateMbps: 2, maxBitrateMbps: 4 },
  smooth: { label: '流畅', fps: 60, maxSize: 960, bitrateMbps: 4, maxBitrateMbps: 8 },
  balanced: { label: '均衡', fps: 45, maxSize: 1280, bitrateMbps: 8, maxBitrateMbps: 16 },
  crisp: { label: '清晰', fps: 60, maxSize: 1600, bitrateMbps: 14, maxBitrateMbps: 24 },
  ultra: { label: '超清', fps: 60, maxSize: 1920, bitrateMbps: 20, maxBitrateMbps: 32 },
} as const

type PreviewQualityPreset = keyof typeof previewQualityPresets
export type PreviewQuality = PreviewQualityPreset | 'custom'
interface PreviewPreferences { mode: PreviewMode; autoStart: boolean; quality: PreviewQuality; fps: number; maxSize: number; bitrateMbps: number }
interface PreviewState extends PreviewPreferences {
  setMode: (mode: PreviewMode) => void; setAutoStart: (autoStart: boolean) => void; setQuality: (quality: PreviewQuality) => void
  setCustomFps: (fps: number) => void; setCustomMaxSize: (maxSize: number) => void; setCustomBitrateMbps: (bitrateMbps: number) => void
}

const DEFAULT_PREFS: PreviewPreferences = { mode: 'off', autoStart: false, quality: 'smooth', ...previewQualityPresets.smooth }
const isMode = (v: unknown): v is PreviewMode => v === 'off' || v === 'snapshot' || v === 'live'
const isPreset = (v: unknown): v is PreviewQualityPreset => typeof v === 'string' && Object.prototype.hasOwnProperty.call(previewQualityPresets, v)
const isIntIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
const isBitrate = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 32

function restorePreferences(persisted: unknown): PreviewPreferences {
  if (!persisted || typeof persisted !== 'object' || Array.isArray(persisted)) return { ...DEFAULT_PREFS }
  const s = persisted as Record<string, unknown>
  const autoStart = s.autoStart === true
  const quality = s.quality === 'custom' || isPreset(s.quality) ? s.quality : DEFAULT_PREFS.quality
  const preset = quality === 'custom' ? DEFAULT_PREFS : previewQualityPresets[quality]
  return {
    autoStart,
    mode: autoStart && isMode(s.mode) ? s.mode : 'off',
    quality,
    fps: quality === 'custom' && isIntIn(s.fps, 1, 120) ? s.fps : preset.fps,
    maxSize: quality === 'custom' && isIntIn(s.maxSize, 1, 8192) ? s.maxSize : preset.maxSize,
    bitrateMbps: quality === 'custom' && isBitrate(s.bitrateMbps) ? s.bitrateMbps : preset.bitrateMbps,
  }
}

export function buildPreviewScrcpyOptions({ quality, fps, maxSize, bitrateMbps }: Pick<PreviewPreferences, 'quality' | 'fps' | 'maxSize' | 'bitrateMbps'>) {
  const preset = quality === 'custom' ? null : previewQualityPresets[quality]
  const bitrate = Math.round(bitrateMbps * 1_000_000)
  return {
    max_fps: fps, max_size: maxSize, bitrate,
    min_bitrate: Math.min(bitrate, Math.max(1_000_000, Math.round(bitrate * 0.35))),
    max_bitrate: Math.round(Math.max(bitrateMbps, preset?.maxBitrateMbps ?? bitrateMbps) * 1_000_000),
    bwe: true, audio: false, snapshot_interval: 10, stay_awake: true,
  }
}

export const usePreviewStore = create<PreviewState>()(
  persist(
    (set) => ({
      ...DEFAULT_PREFS,
      setMode: (mode) => set({ mode }),
      setAutoStart: (autoStart) => set({ autoStart }),
      setQuality: (quality) => set(quality === 'custom' ? { quality } : { quality, ...previewQualityPresets[quality] }),
      setCustomFps: (fps) => { if (isIntIn(fps, 1, 120)) set({ quality: 'custom', fps }) },
      setCustomMaxSize: (maxSize) => { if (isIntIn(maxSize, 1, 8192)) set({ quality: 'custom', maxSize }) },
      setCustomBitrateMbps: (bitrateMbps) => { if (isBitrate(bitrateMbps)) set({ quality: 'custom', bitrateMbps }) },
    }),
    {
      name: 'preview-storage', version: 2,
      migrate: (persisted, version) => {
        if (!persisted || typeof persisted !== 'object' || Array.isArray(persisted)) return persisted
        const state = persisted as Record<string, unknown>
        if (version < 2 && state.quality === 'power') {
          return { ...state, quality: 'smooth', ...previewQualityPresets.smooth }
        }
        return persisted
      },
      partialize: ({ mode, autoStart, quality, fps, maxSize, bitrateMbps }) => ({ mode, autoStart, quality, fps, maxSize, bitrateMbps }),
      merge: (persisted, current) => ({ ...current, ...restorePreferences(persisted) }),
    },
  ),
)
