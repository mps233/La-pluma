import { memo } from 'react'
import { Play, Radio, RotateCw, Smartphone } from '@/icons'
import { SmoothPanel } from './common'
import { GlassButton } from '@/components/glass'
import PreviewModeControls, { PreviewAutoStartToggle } from './PreviewModeControls'
import { useDashboardPreview } from '../hooks/useDashboardPreview'
import { useScrcpyInput } from '../hooks/useScrcpyInput'
import { usePreviewStore } from '@/state'

const DashboardPreviewEntry = memo(function DashboardPreviewEntry() {
  const {
    mode,
    videoRef,
    fallbackSnapshot,
    showLivePreview,
    inputReady,
    sendTouch,
    sendScroll,
    isConnecting,
    statusText,
    headerStatusText,
    connectionStatus,
    connectionError,
    reconnectPreview,
  } = useDashboardPreview()
  const setMode = usePreviewStore(state => state.setMode)
  const previewInput = useScrcpyInput({
    enabled: mode === 'live' && showLivePreview,
    inputReady,
    sendTouch,
    sendScroll,
  })
  const hasFrame = showLivePreview || Boolean(fallbackSnapshot)
  const showReconnect = mode === 'live' && !showLivePreview

  const statusDotClass = showLivePreview
    ? 'bg-[var(--app-success)]'
    : hasFrame
      ? 'bg-[var(--app-accent)]'
      : 'bg-[var(--app-text-soft)]'

  const emptyState = (() => {
    if (mode === 'off') {
      return {
        title: '预览已关闭',
        description: '选择“快照”或“实时”开始查看模拟器。',
        action: (
          <GlassButton
            size="sm"
            material="tinted"
            className="lg-host lg-button scrcpy-empty-action min-w-32 bg-[var(--app-accent-action)] text-white"
            // .lg-button sets color from --app-text at a specificity the utility
            // class cannot beat, so the accent fill needs its label declared inline.
            style={{ height: 36, color: 'var(--app-on-accent)' }}
            icon={<Play className="h-3.5 w-3.5" strokeWidth={1.8} />}
            iconPosition="start"
            onClick={() => setMode('live')}
          >
            启动预览
          </GlassButton>
        ),
      }
    }
    if (mode === 'snapshot') {
      return {
        title: '等待画面快照',
        description: '快照每 10\u00A0秒刷新一次，仅可查看；切换到实时画面即可直接操作。',
        action: (
          <GlassButton
            size="sm"
            material="tinted"
            className="lg-host lg-button scrcpy-empty-action min-w-32 bg-[var(--app-surface-muted)] text-[var(--app-text)]"
            style={{ height: 36 }}
            icon={<Radio className="h-3.5 w-3.5" strokeWidth={1.8} />}
            iconPosition="start"
            onClick={() => setMode('live')}
          >
            改用实时
          </GlassButton>
        ),
      }
    }
    if (connectionError) {
      return {
        title: '预览连接失败',
        description: connectionError,
        action: (
          <GlassButton
            size="sm"
            material="tinted"
            className="lg-host lg-button scrcpy-empty-action min-w-32 bg-[var(--app-accent-action)] text-white"
            style={{ height: 36, color: 'var(--app-on-accent)' }}
            icon={<RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} />}
            iconPosition="start"
            onClick={reconnectPreview}
          >
            重试预览
          </GlassButton>
        ),
      }
    }
    if (isConnecting) {
      return {
        title: '正在连接实时画面',
        description: '首次连接会自动启动预览服务。',
        action: undefined,
      }
    }
    return {
      title: '等待实时画面',
      description: '若设备息屏，请先唤醒设备。',
      action: (
        <GlassButton
          size="sm"
          className="scrcpy-empty-action min-w-32"
          style={{ height: 36 }}
          icon={<RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} />}
          iconPosition="start"
          onClick={reconnectPreview}
        >
          重试预览
        </GlassButton>
      ),
    }
  })()

  return (
    <SmoothPanel
      data-dashboard-preview-card
      data-preview-mode={mode}
      data-preview-status={statusText}
      data-preview-connection={connectionStatus}
      data-preview-error={connectionError ?? ''}
      className="dashboard-preview-card"
      surfaceClassName="automation-monitor-surface dashboard-preview-surface"
      aria-busy={isConnecting}
    >
      <div className="task-monitor-panel is-compact">
        <div className="scrcpy-device-layout is-compact">
          <div className="space-y-3 min-w-0">
            <div className="scrcpy-view-header dashboard-preview-header is-compact flex items-center justify-between gap-3">
              <div className="scrcpy-view-title-row flex min-w-0 items-center gap-3">
                <span
                  className={`dashboard-preview-mark ${showLivePreview ? 'is-live' : isConnecting ? 'is-connecting' : ''}`}
                  aria-hidden="true"
                >
                  <Smartphone className="h-4 w-4" strokeWidth={2} />
                </span>
                <div className="min-w-0">
                  <h2 className="scrcpy-view-title dashboard-preview-title truncate text-primary">模拟器画面</h2>
                  <div className="dashboard-preview-subtitle truncate">
                    {mode === 'off'
                      ? '未开启预览，可切换快照或实时流'
                      : mode === 'snapshot'
                        ? '低开销静态画面抓拍'
                        : showLivePreview
                          ? (inputReady ? '实时画面 · 支持直接点按操作' : '实时画面 · 正在建立触控通道')
                          : isConnecting
                            ? '正在建立实时画面连接'
                            : '等待设备输出画面'}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span
                  className={`dashboard-preview-status-chip ${showLivePreview ? 'is-live' : isConnecting ? 'is-connecting' : ''}`}
                  role="status"
                  aria-live="polite"
                  title={statusText}
                >
                  <span className={`scrcpy-view-status-dot h-1.5 w-1.5 rounded-full ${statusDotClass}`} aria-hidden="true" />
                  <span>{headerStatusText}</span>
                </span>
                {showReconnect && (
                  <button
                    type="button"
                    onClick={reconnectPreview}
                    title="重连预览"
                    aria-label="重连预览"
                    className="dashboard-preview-reconnect"
                  >
                    <RotateCw className="h-3.5 w-3.5" strokeWidth={1.8} />
                  </button>
                )}
                {/* The glass switch pulls the WebGL renderer; keep it out of
                    the default dashboard until preview is actually enabled. */}
                {mode !== 'off' && <PreviewAutoStartToggle />}
              </div>
            </div>

            <div
              data-dashboard-preview-frame
              className={`scrcpy-video-frame status-border-beam relative flex aspect-video w-full items-center justify-center overflow-hidden shadow-xs ${
                isConnecting ? 'is-active ' : ''
              }${hasFrame ? 'is-connected bg-black' : 'is-empty ring-1 ring-inset ring-[var(--app-border)]'}`}
              aria-busy={isConnecting}
            >
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                aria-label={showLivePreview ? '模拟器实时画面' : undefined}
                aria-hidden={showLivePreview ? undefined : 'true'}
                aria-disabled={!showLivePreview || !inputReady ? true : undefined}
                className={`relative h-full w-full bg-black object-contain ${
                  showLivePreview ? 'opacity-100 touch-none select-none' : 'pointer-events-none opacity-0'
                }`}
                onPointerDown={previewInput.onPointerDown}
                onPointerMove={previewInput.onPointerMove}
                onWheel={previewInput.onWheel}
                onPointerUp={previewInput.onPointerUp}
                onPointerCancel={previewInput.onPointerCancel}
                onLostPointerCapture={previewInput.onLostPointerCapture}
              />
              {!showLivePreview && fallbackSnapshot && (
                <img
                  src={fallbackSnapshot}
                  alt="模拟器画面快照"
                  draggable={false}
                  className="absolute inset-0 h-full w-full select-none object-contain pointer-events-none"
                />
              )}
              {mode === 'live' && showLivePreview && !inputReady && (
                <div
                  className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-md bg-black/70 px-2.5 py-1.5 text-xs text-white/90"
                  role="status"
                  aria-live="polite"
                >
                  触控连接中，画面暂不可操作
                </div>
              )}
              {!hasFrame && (
                <div
                  className="scrcpy-empty-state absolute inset-0 flex items-center justify-center px-6 text-center"
                  role={mode === 'live' && connectionError ? 'alert' : 'status'}
                  aria-live="polite"
                >
                  <div className="scrcpy-empty-content w-full max-w-sm">
                    <div className="device-preview-empty-icon mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-lg">
                      <Smartphone className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
                    </div>
                    <div className="scrcpy-empty-title mb-1 text-sm font-semibold text-primary">{emptyState.title}</div>
                    <div className="scrcpy-empty-description mx-auto max-w-md text-xs leading-5 text-secondary">
                      {emptyState.description}
                    </div>
                    {emptyState.action && (
                      <div className="scrcpy-empty-actions mt-4 flex justify-center gap-2">
                        {emptyState.action}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="dashboard-preview-settings">
              <div className="dashboard-preview-setting-row">
                <span className="dashboard-preview-setting-label">预览模式</span>
                <PreviewModeControls />
              </div>
            </div>
          </div>
        </div>
      </div>
    </SmoothPanel>
  )
})

export default DashboardPreviewEntry
