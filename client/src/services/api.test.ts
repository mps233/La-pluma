// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { API_BASE_URL, fetchWithAuth, getActivityBannerUrl, getActivityLogoUrl, getItemIconUrl, maaApi } from './api'

describe('maaApi WebRTC preview', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  it('starts the complete preview infrastructure through the combined endpoint', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: true,
      data: {
        serverRunning: true,
        signalingUrl: '/webrtc-signaling'
      }
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    }))

    const result = await maaApi.startWebrtc()

    expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/agent/webrtc/start`, expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ profileId: 'default', deviceId: 'mumu-la-pluma' })
    }))
    expect(result.data?.signalingUrl).toBe('/webrtc-signaling')
  })
})

describe('local MaaResource assets', () => {
  it('routes item icons through the local asset endpoint', () => {
    expect(getItemIconUrl('MTL_SL_G2')).toBe(`${API_BASE_URL}/maa-assets/item/MTL_SL_G2`)
    expect(getItemIconUrl(30012)).toBe(`${API_BASE_URL}/maa-assets/item/30012`)
  })

  it('routes activity banners and logos through the local asset endpoint', () => {
    expect(getActivityBannerUrl('OO', '直到大地变成一颗酸橙')).toBe(
      `${API_BASE_URL}/maa-assets/activity-banner?code=OO&name=%E7%9B%B4%E5%88%B0%E5%A4%A7%E5%9C%B0%E5%8F%98%E6%88%90%E4%B8%80%E9%A2%97%E9%85%B8%E6%A9%99`,
    )
    expect(getActivityLogoUrl('OO', '直到大地变成一颗酸橙')).toBe(
      `${API_BASE_URL}/maa-assets/activity-logo?code=OO&name=%E7%9B%B4%E5%88%B0%E5%A4%A7%E5%9C%B0%E5%8F%98%E6%88%90%E4%B8%80%E9%A2%97%E9%85%B8%E6%A9%99`,
    )
    expect(getActivityBannerUrl('', '')).toBeNull()
    expect(getActivityLogoUrl('', '')).toBeNull()
  })
})

describe('maaApi sanity poll', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('reads sanity from the already-polled task status payload', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: true,
      data: { isRunning: false, taskName: null, startTime: null, taskType: null, stopRequested: false, logs: [], sanity: { current: 13, max: 210, reportAt: '2026-12-01 08:25:27.215' } }
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    }))

    const result = await maaApi.getTaskStatus()

    expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/agent/tasks/status`, expect.anything())
    expect(result.data?.sanity?.current).toBe(13)
  })
})

describe('fetchWithAuth connectivity errors', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('distinguishes browser offline state from an unavailable backend', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(fetchWithAuth('/api/agent/status')).rejects.toThrow('当前网络已断开，请恢复连接后重试')
  })

  it('keeps the backend guidance when the browser itself is online', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await expect(fetchWithAuth('/api/agent/status')).rejects.toThrow('无法连接后端服务，请确认服务已启动')
  })
})
