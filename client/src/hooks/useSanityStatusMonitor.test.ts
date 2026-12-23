// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSanityStore, useSklandStore, useStatusStore } from '@/state'
import { IDLE_RUN_STATUS } from '@/types/run'
import { useSanityStatusMonitor } from './useSanityStatusMonitor'

const apiMocks = vi.hoisted(() => ({
  getTaskStatus: vi.fn(),
  getSklandStatus: vi.fn(),
}))

vi.mock('@/services/api', () => ({
  maaApi: { getTaskStatus: apiMocks.getTaskStatus },
  getSklandStatus: apiMocks.getSklandStatus,
}))

describe('useSanityStatusMonitor', () => {
  beforeEach(() => {
    useSanityStore.getState().reset()
    useSklandStore.getState().reset()
    useStatusStore.getState().applyRunStatus(IDLE_RUN_STATUS)
    apiMocks.getTaskStatus.mockReset()
    apiMocks.getSklandStatus.mockReset()
  })

  afterEach(() => {
    cleanup()
    useSanityStore.getState().reset()
    vi.clearAllMocks()
  })

  it('merges the newest MAA sanity reading over an older Skland snapshot', async () => {
    const now = Date.now()
    apiMocks.getTaskStatus.mockResolvedValue({
      success: true,
      data: { isRunning: false, sanity: { current: 14, max: 210, reportAt: new Date(now).toISOString() } },
    })
    apiMocks.getSklandStatus.mockResolvedValue({
      success: true,
      data: { sanity: { current: 138, max: 210, reportAt: new Date(now - 3_600_000).toISOString() } },
    })

    renderHook(() => useSanityStatusMonitor())

    await waitFor(() => expect(useSanityStore.getState().reading?.current).toBe(14))
    expect(useSanityStore.getState().reading?.max).toBe(210)
  })
})
