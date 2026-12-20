// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DashboardPreviewEntry from './DashboardPreviewEntry'
import { usePreviewStore } from '@/state'

afterEach(cleanup)

const preview = vi.hoisted(() => ({
  mode: 'snapshot' as 'off' | 'snapshot' | 'live',
  mediaStream: null as MediaStream | null,
  fallbackSnapshot: 'data:image/png;base64,c25hcHNob3Q=' as string | null,
  lastFramePoster: null as string | null,
  captureLastFrame: vi.fn(() => null as string | null),
  showLivePreview: false,
  isConnecting: false,
  inputReady: true,
  connectionStatus: 'idle',
  connectionError: null as string | null,
  sendTouch: vi.fn(() => true),
  sendScroll: vi.fn(() => true),
  sendCommand: vi.fn(() => Promise.resolve({ success: true })),
  refreshSnapshot: vi.fn(),
  reconnectPreview: vi.fn(),
}))

const apiMock = vi.hoisted(() => ({
  sendPreviewKeyevent: vi.fn(() => Promise.resolve({ success: true, data: { keycode: 4, via: 'adb' } })),
  getClipboard: vi.fn(() => Promise.resolve({ success: true, data: { text: 'emu-clip' } })),
  setClipboard: vi.fn(() => Promise.resolve({ success: true })),
  getErrorMessage: vi.fn((res: { error?: string; message?: string }) => res.error || res.message || '按键发送失败'),
}))

vi.mock('../services/api', () => ({
  maaApi: apiMock,
}))

vi.mock('../hooks/useDashboardPreview', () => ({
  useDashboardPreview: () => ({
    mode: preview.mode,
    videoRef: { current: null },
    mediaStream: preview.mediaStream,
    fallbackSnapshot: preview.fallbackSnapshot,
    lastFramePoster: preview.lastFramePoster,
    captureLastFrame: preview.captureLastFrame,
    showLivePreview: preview.showLivePreview,
    inputReady: preview.inputReady,
    connectionStatus: preview.connectionStatus,
    connectionError: preview.connectionError,
    sendTouch: preview.sendTouch,
    sendScroll: preview.sendScroll,
    sendCommand: preview.sendCommand,
    refreshSnapshot: preview.refreshSnapshot,
    reconnectPreview: preview.reconnectPreview,
    isConnecting: preview.isConnecting,
    statusText: '快照可用',
    headerStatusText: preview.mode === 'off' ? '已关闭' : '已连接',
  }),
}))

vi.mock('./common', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props}>{children}</button>,
  SmoothPanel: ({
    children,
    className = '',
    surfaceClassName = '',
    ...props
  }: React.HTMLAttributes<HTMLDivElement> & { surfaceClassName?: string }) => (
    <div className={`smooth-panel-shell ${className}`} {...props}>
      <div className={`smooth-panel-surface ${surfaceClassName}`}>{children}</div>
    </div>
  ),
}))

describe('DashboardPreviewEntry', () => {
  beforeEach(() => {
    usePreviewStore.setState({ mode: 'off', quality: 'smooth', autoStart: false })
    preview.mode = 'snapshot'
    preview.mediaStream = null
    preview.fallbackSnapshot = 'data:image/png;base64,c25hcHNob3Q='
    preview.lastFramePoster = null
    preview.captureLastFrame.mockReset()
    preview.captureLastFrame.mockReturnValue(null)
    preview.showLivePreview = false
    preview.isConnecting = false
    preview.inputReady = true
    preview.connectionStatus = 'idle'
    preview.connectionError = null
    preview.sendTouch.mockClear()
    preview.sendScroll.mockClear()
    preview.sendCommand.mockClear()
    preview.refreshSnapshot.mockClear()
    preview.reconnectPreview.mockClear()
    apiMock.sendPreviewKeyevent.mockClear()
    apiMock.sendPreviewKeyevent.mockResolvedValue({ success: true, data: { keycode: 4, via: 'adb' } })
    apiMock.getClipboard.mockClear()
    apiMock.setClipboard.mockClear()
  })

  it('renders the snapshot with floating refresh and switch-to-live actions', () => {
    const { container } = render(<DashboardPreviewEntry />)

    expect(screen.getByAltText('模拟器画面快照')).toBeTruthy()
    expect(container.querySelector('video')?.getAttribute('aria-hidden')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: '刷新快照' }))
    expect(preview.refreshSnapshot).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '切至实时' }))
    expect(usePreviewStore.getState().mode).toBe('live')
  })

  it('renders a live video frame when available', () => {
    preview.showLivePreview = true
    const { container } = render(<DashboardPreviewEntry />)

    expect(container.querySelector('video')?.className).toContain('opacity-100')
  })

  it('forwards pointer input when a live frame is visible', () => {
    preview.mode = 'live'
    preview.showLivePreview = true
    preview.fallbackSnapshot = null
    const { container } = render(<DashboardPreviewEntry />)

    const video = container.querySelector('video')!
    Object.assign(video, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
    })
    fireEvent.pointerDown(video, { pointerId: 3, clientX: 40, clientY: 60, button: 0 })

    expect(preview.sendTouch).toHaveBeenCalledWith(0, 40, 60, 3, video)
    expect(video.getAttribute('aria-hidden')).toBeNull()
    expect(video.className).toContain('touch-none')
  })

  it('keeps the snapshot frame view-only', () => {
    const { container } = render(<DashboardPreviewEntry />)

    const video = container.querySelector('video')!
    fireEvent.pointerDown(video, { pointerId: 4, clientX: 10, clientY: 20, button: 0 })

    expect(preview.sendTouch).not.toHaveBeenCalled()
    expect(video.getAttribute('aria-hidden')).toBe('true')
    expect(video.className).toContain('pointer-events-none')
  })

  it('renders iOS-style header quality pill and hides close button while preview is off', () => {
    preview.mode = 'off'
    preview.fallbackSnapshot = null
    render(<DashboardPreviewEntry />)

    expect(screen.getByRole('button', { name: '画质预设：流畅' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '关闭预览' })).toBeNull()
    expect(screen.getByText('预览已关闭')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '启动预览' }))
    expect(usePreviewStore.getState().mode).toBe('live')

    fireEvent.click(screen.getByRole('button', { name: '快照' }))
    expect(usePreviewStore.getState().mode).toBe('snapshot')
  })

  it('shows close button when active and sets mode to off on click', () => {
    preview.mode = 'live'
    preview.showLivePreview = true
    usePreviewStore.setState({ mode: 'live' })
    render(<DashboardPreviewEntry />)

    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }))
    expect(usePreviewStore.getState().mode).toBe('off')
  })

  it('activates the border beam only during WebRTC connection', () => {
    preview.isConnecting = true
    const { container, rerender } = render(<DashboardPreviewEntry key="connecting" />)

    const card = container.querySelector('[data-dashboard-preview-card]')
    const frame = container.querySelector('[data-dashboard-preview-frame]')
    expect(card?.getAttribute('aria-busy')).toBe('true')
    expect(frame?.classList.contains('status-border-beam')).toBe(true)
    expect(frame?.classList.contains('is-active')).toBe(true)

    preview.isConnecting = false
    rerender(<DashboardPreviewEntry key="idle" />)

    const updatedCard = container.querySelector('[data-dashboard-preview-card]')
    const updatedFrame = container.querySelector('[data-dashboard-preview-frame]')
    expect(updatedCard?.getAttribute('aria-busy')).toBe('false')
    expect(updatedFrame?.classList.contains('is-active')).toBe(false)
  })

  it('sends keyevents via HTTP in snapshot mode and via signaling in live mode with HTTP fallback', async () => {
    const { rerender } = render(<DashboardPreviewEntry />)

    const toolbar = screen.getByRole('toolbar', { name: '模拟器导航' })
    const back = within(toolbar).getByRole<HTMLButtonElement>('button', { name: '返回' })
    const home = within(toolbar).getByRole<HTMLButtonElement>('button', { name: '主页' })
    const recents = within(toolbar).getByRole<HTMLButtonElement>('button', { name: '多任务' })

    expect(back.disabled).toBe(false)
    expect(home.disabled).toBe(false)
    expect(recents.disabled).toBe(false)

    fireEvent.click(back)
    await waitFor(() => expect(apiMock.sendPreviewKeyevent).toHaveBeenCalledWith(4))
    fireEvent.click(home)
    await waitFor(() => expect(apiMock.sendPreviewKeyevent).toHaveBeenCalledWith(3))
    fireEvent.click(recents)
    await waitFor(() => expect(apiMock.sendPreviewKeyevent).toHaveBeenCalledWith(187))
    expect(preview.sendCommand).not.toHaveBeenCalled()

    apiMock.sendPreviewKeyevent.mockClear()
    preview.mode = 'live'
    preview.showLivePreview = true
    preview.connectionStatus = 'connected'
    rerender(<DashboardPreviewEntry key="live-connected" />)

    const liveToolbar = screen.getByRole('toolbar', { name: '模拟器导航' })
    const liveBack = within(liveToolbar).getByRole<HTMLButtonElement>('button', { name: '返回' })
    const liveHome = within(liveToolbar).getByRole<HTMLButtonElement>('button', { name: '主页' })
    const liveRecents = within(liveToolbar).getByRole<HTMLButtonElement>('button', { name: '多任务' })

    fireEvent.click(liveBack)
    await waitFor(() => expect(preview.sendCommand).toHaveBeenCalledWith('input keyevent 4'))
    fireEvent.click(liveHome)
    await waitFor(() => expect(preview.sendCommand).toHaveBeenCalledWith('input keyevent 3'))

    preview.sendCommand.mockResolvedValueOnce({ success: false })
    fireEvent.click(liveRecents)
    await waitFor(() => expect(apiMock.sendPreviewKeyevent).toHaveBeenCalledWith(187))
  })

  it('opens an immersive fullscreen dialog with stream binding, touch input, nav buttons, and Escape close', async () => {
    const fakeStream = { id: 'live-stream' } as unknown as MediaStream
    preview.mode = 'live'
    preview.showLivePreview = true
    preview.connectionStatus = 'connected'
    preview.fallbackSnapshot = null
    preview.mediaStream = fakeStream

    render(<DashboardPreviewEntry />)

    const fullscreenButton = screen.getByRole('button', { name: /全屏/ })
    fireEvent.click(fullscreenButton)

    const dialog = screen.getByRole('dialog', { name: '模拟器沉浸预览' })
    const immersiveVideo = within(dialog).getByLabelText('模拟器沉浸画面') as HTMLVideoElement
    expect(immersiveVideo.srcObject).toBe(fakeStream)

    Object.assign(immersiveVideo, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
    })
    fireEvent.pointerDown(immersiveVideo, { pointerId: 7, clientX: 80, clientY: 90, button: 0 })
    expect(preview.sendTouch).toHaveBeenCalledWith(0, 80, 90, 7, immersiveVideo)

    fireEvent.click(within(dialog).getByRole('button', { name: '返回' }))
    await waitFor(() => expect(preview.sendCommand).toHaveBeenCalledWith('input keyevent 4'))

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '模拟器沉浸预览' })).toBeNull()
  })

  it('starts live mode automatically when clicking fullscreen while preview is off', () => {
    preview.mode = 'off'
    preview.fallbackSnapshot = null
    render(<DashboardPreviewEntry />)

    fireEvent.click(screen.getByRole('button', { name: /全屏/ }))
    expect(usePreviewStore.getState().mode).toBe('live')
    expect(screen.getByRole('dialog', { name: '模拟器沉浸预览' })).toBeTruthy()
  })

  it('holds the last rendered frame while switching back to live view and clears fullscreen poster after loadeddata', async () => {
    const fakeStream = { id: 'live-stream-2' } as unknown as MediaStream
    preview.mode = 'live'
    preview.showLivePreview = false
    preview.connectionStatus = 'connected'
    preview.fallbackSnapshot = null
    preview.lastFramePoster = 'data:image/jpeg;base64,bGFzdGZyYW1l'
    preview.mediaStream = fakeStream

    const { rerender } = render(<DashboardPreviewEntry />)
    expect(screen.getByAltText('模拟器最近一帧画面').getAttribute('src')).toBe('data:image/jpeg;base64,bGFzdGZyYW1l')

    preview.showLivePreview = true
    preview.lastFramePoster = null
    preview.captureLastFrame.mockReturnValueOnce('data:image/jpeg;base64,ZnVsbHNjcmVlbg==')
    rerender(<DashboardPreviewEntry />)

    fireEvent.click(screen.getByRole('button', { name: /全屏/ }))
    const dialog = screen.getByRole('dialog', { name: '模拟器沉浸预览' })
    expect(within(dialog).getByAltText('模拟器过渡画面').getAttribute('src')).toBe('data:image/jpeg;base64,ZnVsbHNjcmVlbg==')

    const immersiveVideo = within(dialog).getByLabelText('模拟器沉浸画面') as HTMLVideoElement
    fireEvent(immersiveVideo, new Event('loadeddata'))
    await waitFor(() => expect(within(dialog).queryByAltText('模拟器过渡画面')).toBeNull())
  })

  it('auto-rotates immersive fullscreen to 90deg on portrait mobile and cycles rotation via button', () => {
    const origMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('orientation: portrait') || query.includes('pointer: coarse'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    try {
      const fakeStream = { id: 'live-portrait-stream' } as unknown as MediaStream
      preview.mode = 'live'
      preview.showLivePreview = true
      preview.connectionStatus = 'connected'
      preview.fallbackSnapshot = null
      preview.mediaStream = fakeStream

      render(<DashboardPreviewEntry />)
      fireEvent.click(screen.getByRole('button', { name: '横屏全屏' }))

      const dialog = screen.getByRole('dialog', { name: '模拟器沉浸预览' })
      const video = within(dialog).getByLabelText('模拟器沉浸画面') as HTMLVideoElement
      expect(video.dataset.videoRotation).toBe('90')

      const rotateBtn = within(dialog).getByRole('button', { name: '旋转画面' })
      fireEvent.click(rotateBtn)
      expect(video.dataset.videoRotation).toBe('270')

      fireEvent.click(rotateBtn)
      expect(video.dataset.videoRotation).toBeUndefined()

      fireEvent.click(rotateBtn)
      expect(video.dataset.videoRotation).toBe('90')
    } finally {
      window.matchMedia = origMatchMedia
    }
  })
})
