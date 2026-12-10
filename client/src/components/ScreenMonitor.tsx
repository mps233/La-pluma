import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { maaApi, type WebrtcStatusData } from '../services/api'
import { useAutomationAvailability } from '../hooks/useBackendStatusMonitor'
import { buildPreviewScrcpyOptions, usePreviewStore } from '@/state'
import ScrcpyDeviceView from './ScrcpyDeviceView'

export default function ScreenMonitor({ variant = 'full' }: { variant?: 'full' | 'compact' }) {
  const { isAvailable: automationAvailable, unavailableMessage } = useAutomationAvailability()
  const quality = usePreviewStore(s => s.quality), fps = usePreviewStore(s => s.fps)
  const maxSize = usePreviewStore(s => s.maxSize), bitrateMbps = usePreviewStore(s => s.bitrateMbps)
  const scrcpyOptions = useMemo(() => buildPreviewScrcpyOptions({ quality, fps, maxSize, bitrateMbps }), [bitrateMbps, fps, maxSize, quality])
  const [status, setStatus] = useState<WebrtcStatusData | null>(null)
  const [statusState, setStatusState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loading, setLoading] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const inFlightRef = useRef<string | null>(null)
  const startAbortRef = useRef<AbortController | null>(null)
  const statusRevRef = useRef(0)
  const mountedRef = useRef(true)

  const refreshStatus = useCallback(async () => {
    const rev = ++statusRevRef.current
    try {
      const res = await maaApi.getWebrtcStatus()
      if (!res.success || !res.data) throw new Error(maaApi.getErrorMessage(res))
      if (!mountedRef.current || rev !== statusRevRef.current) return false
      setStatus(res.data); setStatusState('ready')
      return true
    } catch (e) {
      if (!mountedRef.current || rev !== statusRevRef.current) return false
      setStatusState('error')
      setActionError(cur => cur || (e instanceof Error ? e.message : '无法读取预览服务状态'))
      return false
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void refreshStatus()
    const timer = window.setInterval(() => { if (!document.hidden) void refreshStatus() }, 15_000)
    const onVis = () => { if (!document.hidden) void refreshStatus() }
    document.addEventListener('visibilitychange', onVis)
    return () => { mountedRef.current = false; statusRevRef.current += 1; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVis) }
  }, [refreshStatus])

  const startInfra = async (): Promise<string | undefined> => {
    if (inFlightRef.current) return undefined
    if (!automationAvailable) { setActionError(unavailableMessage); return undefined }
    inFlightRef.current = 'preview'; statusRevRef.current += 1; setLoading('preview'); setActionError(null)
    const ctrl = new AbortController()
    startAbortRef.current = ctrl
    try {
      const res = await maaApi.startWebrtc('default', 'mumu-la-pluma', ctrl.signal, scrcpyOptions)
      if (!res.success) throw new Error(maaApi.getErrorMessage(res))
      if (!res.data?.signalingUrl) throw new Error('预览服务未返回信令地址')
      if (!mountedRef.current) return undefined
      setStatus(res.data); setStatusState('ready')
      return res.data.signalingUrl
    } catch (e) {
      if (ctrl.signal.aborted || !mountedRef.current) return undefined
      setStatusState('error'); setActionError(e instanceof Error ? e.message : '无法启动实时预览')
      throw e
    } finally {
      if (startAbortRef.current === ctrl) startAbortRef.current = null
      inFlightRef.current = null
      if (mountedRef.current) setLoading(null)
    }
  }

  const stopPreview = async () => {
    if (inFlightRef.current) return
    inFlightRef.current = 'stop'; statusRevRef.current += 1; setLoading('stop'); setActionError(null)
    try {
      const res = await maaApi.stopWebrtc()
      if (res?.success === false) throw new Error(maaApi.getErrorMessage(res))
      if (!mountedRef.current) return
      if (res?.data) { setStatus(res.data as WebrtcStatusData); setStatusState('ready') }
      await refreshStatus()
    } catch (e) {
      if (mountedRef.current) setActionError(e instanceof Error ? e.message : '预览操作失败')
    } finally {
      inFlightRef.current = null
      if (mountedRef.current) setLoading(null)
    }
  }

  const cancelStart = () => {
    startAbortRef.current?.abort(); startAbortRef.current = null; inFlightRef.current = null
    setLoading(null); setActionError('已取消启动'); void refreshStatus()
  }

  return (
    <div className="scrcpy-device-container">
      <ScrcpyDeviceView
        variant={variant} enabled={!!status?.serverRunning} automationAvailable={automationAvailable}
        automationUnavailableMessage={unavailableMessage} deviceId="mumu-la-pluma"
        signalingUrl={status?.signalingUrl || '/webrtc-signaling'}
        onStartInfrastructure={startInfra} onCancelInfrastructure={cancelStart}
        infrastructureStatus={status} infrastructureStatusState={statusState}
        infrastructureLoading={loading} infrastructureError={actionError} onStopPreview={stopPreview}
      />
    </div>
  )
}
