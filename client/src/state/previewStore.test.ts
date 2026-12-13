import { afterEach, describe, expect, it } from 'vitest'
import {
  buildPreviewScrcpyOptions,
  previewQualityPresets,
  usePreviewStore,
} from './previewStore'

const defaults = {
  mode: 'off' as const,
  autoStart: false,
  quality: 'smooth' as const,
  ...previewQualityPresets.smooth,
}

afterEach(() => {
  usePreviewStore.setState(defaults)
})

describe('previewStore', () => {
  it('defaults to off with the 60fps smooth preset', () => {
    const state = usePreviewStore.getState()
    expect(state.mode).toBe('off')
    expect(state.autoStart).toBe(false)
    expect(state.quality).toBe('smooth')
    expect(state.fps).toBe(60)
    expect(state.maxSize).toBe(960)
  })

  it('applies quality presets and custom values', () => {
    usePreviewStore.getState().setQuality('balanced')
    expect(usePreviewStore.getState()).toMatchObject({
      quality: 'balanced',
      fps: 45,
      maxSize: 1280,
      bitrateMbps: 8,
    })

    usePreviewStore.getState().setCustomFps(24)
    expect(usePreviewStore.getState()).toMatchObject({ quality: 'custom', fps: 24 })

    usePreviewStore.getState().setCustomFps(999)
    expect(usePreviewStore.getState().fps).toBe(24)
  })

  it('builds scrcpy options with the selected bitrate bounds', () => {
    const options = buildPreviewScrcpyOptions({
      quality: 'smooth',
      fps: 60,
      maxSize: 960,
      bitrateMbps: 4,
    })
    expect(options).toMatchObject({
      max_fps: 60,
      max_size: 960,
      bitrate: 4_000_000,
      max_bitrate: 8_000_000,
      snapshot_interval: 10,
      audio: false,
    })
  })
})
