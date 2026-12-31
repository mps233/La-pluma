import { lazy, Suspense, useState, useEffect, useRef, useCallback } from 'react'
import { getAppUpdateStatus, maaApi, type AppUpdateStatus, type OcrCompatReport } from '../services/api'
import { GlassSegmented } from '@/components/glass'
import { Cable, Check, Clock3, Compass, Copy, Cpu, Download, FolderOpen, LockKeyhole, MonitorSmartphone, RefreshCw, RotateCcw, Save, Search } from '@/icons'
import { PageHeader, Card, CardHeader, CardContent, Button, Input, Select, Checkbox, Switch, CjkText, TruncatedText, SwipeModePager } from './common'
import { ConfigVersionSkeleton, SkeletonGate } from '@/components/skeleton'
import { SpringCard, SpringLayoutGroup, SpringPresence, SpringReflow } from '@/components/motion'
import { keepNumberWithUnit } from '../utils/typography'
import { useMaaUpdateStore, useStatusStore } from '@/state'
import { startMaaUpdate } from '../hooks/useMaaUpdateIsland'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import DesktopSettings from './DesktopSettings'
import AccountSecuritySettings from './AccountSecuritySettings'
import { useSwipeModeTrack } from '../hooks/useSwipeModeTrack'
import { markOnboardingSeen } from '../utils/onboarding'
import type { MaaConnectionConfig, AutoUpdateConfig, ConfigSection, ResourceSourceConfig, UpdateStatus } from '@/types/components'

const OnboardingDialog = lazy(() => import('./OnboardingDialog'))

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const getErrorDetails = (result: { error?: string; errorInfo?: { details?: unknown } }): Record<string, unknown> => {
  const legacy: unknown = result.error
  if (isRecord(legacy) && isRecord(legacy.details)) return legacy.details
  return isRecord(result.errorInfo?.details) ? result.errorInfo.details : {}
}

interface MaaVersionInfo {
  cli?: string
  core: string
  raw: string
  resource?: { lastUpdated: string | null; modifiedAt: string | null; ageDays: number | null; status: 'current' | 'stale' | 'unknown'; message: string }
}
interface UpdateFeedback { type: 'success' | 'error'; message: string; resourceRetry?: boolean }
interface DiscoveredDevice {
  address: string
  state: 'device' | 'offline' | 'unauthorized' | 'unknown' | 'candidate'
  details?: string
  adbPath?: string
  source: 'adb' | 'local-port' | 'emulator-adb'
}
interface DiscoveryResult {
  success: boolean
  message: string
  devices: DiscoveredDevice[]
  candidates: DiscoveredDevice[]
  sharedAdb?: { safe: boolean; serverStatus: string; serverProtocol?: number; clientProtocol?: number; mismatch?: boolean; summary: string; remediation?: string }
}
interface ConnectionFeedback {
  success: boolean
  message: string
  verdict?: 'ready' | 'booting' | 'offline' | 'absent' | 'unauthorized' | 'adb_mismatch' | 'adb_unavailable'
  remediation?: string
  sharedAdb?: { safe: boolean; serverStatus: string; serverProtocol?: number; clientProtocol?: number; mismatch?: boolean; summary: string; remediation?: string }
}
const VERDICT_LABEL: Record<string, string> = {
  ready: '已就绪',
  booting: '开机中',
  offline: '已离线',
  absent: '未发现设备',
  unauthorized: '未授权',
  adb_mismatch: 'ADB 协议不匹配',
  adb_unavailable: 'ADB 不可用',
}
interface SettingsFeedback { type: 'success' | 'error' | 'warning'; message: string }

const DEFAULT_CONNECTION: MaaConnectionConfig = {
  adb_path: '/opt/homebrew/bin/adb',
  address: '127.0.0.1:16384',
  client_type: 'Official',
  preset: '',
  touch_mode: '',
  gpu_ocr: '',
  auto_reconnect: true,
  deployment_with_pause: false,
  adb_lite_enabled: false,
}

const DEFAULT_AUTO_UPDATE: AutoUpdateConfig = { enabled: false, time: '04:00', updateCore: true, updateResources: true }
const CONFIG_SECTION_IDS = ['connection', 'updates', 'system'] as const
type ConfigSectionId = typeof CONFIG_SECTION_IDS[number]

const CLIENT_TYPE_OPTIONS = [
  { value: 'Official', label: '官服' },
  { value: 'Bilibili', label: 'B 服' },
  { value: 'Txwy', label: '繁中服' },
  { value: 'YostarEN', label: '美服' },
  { value: 'YostarJP', label: '日服' },
  { value: 'YostarKR', label: '韩服' },
]
const PRESET_OPTIONS = [
  { value: '', label: '自动（不指定）' },
  { value: 'Adb', label: 'ADB' },
  { value: 'MuMuPro', label: 'MuMu Pro' },
  { value: 'PlayCover', label: 'PlayCover (macOS)' },
  { value: 'Waydroid', label: 'Waydroid (Linux)' },
  { value: 'Androws', label: 'Androws (Windows)' },
  { value: 'WSA', label: 'WSA (Windows 子系统)' },
  { value: 'WSAOld', label: 'WSA 旧版 (Windows)' },
  { value: 'ARPS', label: 'ARPS (实机/无障碍)' },
]
const TOUCH_MODE_OPTIONS = [
  { value: '', label: '跟随默认' },
  { value: 'ADB', label: 'ADB' },
  { value: 'MiniTouch', label: 'MiniTouch' },
  { value: 'MaaTouch', label: 'MaaTouch' },
  { value: 'MacPlayTools', label: 'MacPlayTools' },
  { value: 'MumuExtras', label: 'MumuExtras (MuMu 12)' },
  { value: 'WsaExtras', label: 'WsaExtras (WSA 窗口)' },
  { value: 'ModAvdExtras', label: 'ModAvdExtras' },
  { value: 'MaaFw', label: 'MaaFw (Linux / Android Native)' },
]
const GPU_OCR_OPTIONS = [
  { value: '', label: 'CPU 推理（默认）' },
  { value: '0', label: 'GPU 0（默认后端）' },
  { value: 'directml:0', label: 'DirectML GPU 0 (Windows)' },
  { value: 'webgpu:0', label: 'WebGPU GPU 0（实验性）' },
  { value: 'webgpu:1', label: 'WebGPU GPU 1（实验性）' },
]
const EXPLICIT_CONFIG_PRESETS = new Set(['WSA', 'WSAOld', 'ARPS'])
const RESOURCE_SOURCE_OPTIONS = [
  { value: 'git', label: 'Git 官方仓库（默认）' },
  { value: 'mirrorchyan', label: 'Mirror酱 CDK（国内高速加速）' },
]
const GITHUB_MIRROR_MODE_OPTIONS = [
  { value: 'auto', label: '自动回退（直连优先，失败走内置镜像）' },
  { value: 'custom', label: '自定义 GitHub 加速前缀' },
  { value: 'direct', label: '仅直连（不使用镜像）' },
]
const DEVICE_STATE_LABEL: Record<DiscoveredDevice['state'], string> = {
  device: '已连接',
  candidate: '可尝试连接',
  offline: '设备离线',
  unauthorized: '等待授权',
  unknown: '状态未知',
}
const MANAGED_SECTIONS = [
  { id: 'resource-config-readonly-title', title: '资源配置由 MAA 管理' },
  { id: 'instance-config-readonly-title', title: '实例选项由 MAA 管理' },
] as const

const normalizeConfigSection = (v: string | null): ConfigSectionId =>
  v === 'connection' || v === 'updates' || v === 'system' ? v : v === 'resource' || v === 'instance' ? 'system' : 'connection'

const normalizeAutoUpdateConfig = (value: unknown): AutoUpdateConfig | null => {
  if (!isRecord(value)) return null
  const c = value as Partial<AutoUpdateConfig>
  return {
    enabled: typeof c.enabled === 'boolean' ? c.enabled : DEFAULT_AUTO_UPDATE.enabled,
    time: typeof c.time === 'string' ? c.time : DEFAULT_AUTO_UPDATE.time,
    updateCore: typeof c.updateCore === 'boolean' ? c.updateCore : DEFAULT_AUTO_UPDATE.updateCore,
    updateResources: typeof c.updateResources === 'boolean' ? c.updateResources : DEFAULT_AUTO_UPDATE.updateResources,
  }
}

const isValidUpdateTime = (value: string) => {
  const m = /^(\d{2}):(\d{2})$/.exec(value)
  return Boolean(m && Number(m[1]) <= 23 && Number(m[2]) <= 59)
}

const isBetaCore = (core?: string) => Boolean(core?.includes('beta') || core?.includes('alpha'))

function FeedbackBanner({ feedback }: { feedback: SettingsFeedback }) {
  const cls = feedback.type === 'success' ? 'status-success' : feedback.type === 'warning' ? 'status-warning' : 'status-danger'
  return (
    <div className={`rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs leading-5 ${cls}`} role={feedback.type === 'error' ? 'alert' : 'status'}>
      {feedback.message}
    </div>
  )
}

export default function ConfigManager() {
  const setStatusMessage = useStatusStore(s => s.setMessage)
  const updateOperation = useMaaUpdateStore(s => s.operation)
  const [configType, setConfigType] = useState<ConfigSectionId>(() => {
    const querySection = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('section') : null
    return normalizeConfigSection(querySection ?? localStorage.getItem('laPlumaConfigSection'))
  })
  const [configData, setConfigData] = useState<MaaConnectionConfig>(DEFAULT_CONNECTION)
  const [configDir, setConfigDir] = useState('')
  const [configDirStatus, setConfigDirStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [configDirError, setConfigDirError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [updating, setUpdating] = useState<UpdateStatus>({ core: false })
  const [hotUpdating, setHotUpdating] = useState(false)
  const [autoUpdate, setAutoUpdate] = useState<AutoUpdateConfig>(() => {
    try {
      const saved = localStorage.getItem('autoUpdateConfig')
      if (saved) return normalizeAutoUpdateConfig(JSON.parse(saved)) ?? DEFAULT_AUTO_UPDATE
    } catch { /* ignore invalid cache */ }
    return DEFAULT_AUTO_UPDATE
  })
  const [autoUpdateDirty, setAutoUpdateDirty] = useState(false)
  const [autoUpdateSaving, setAutoUpdateSaving] = useState(false)
  const [autoUpdateFeedback, setAutoUpdateFeedback] = useState<SettingsFeedback | null>(null)
  const [configFeedback, setConfigFeedback] = useState<SettingsFeedback | null>(null)
  const [versionInfo, setVersionInfo] = useState<MaaVersionInfo | null>(null)
  const [versionLoading, setVersionLoading] = useState(true)
  const [versionMissing, setVersionMissing] = useState(false)
  const [appUpdateInfo, setAppUpdateInfo] = useState<AppUpdateStatus | null>(null)
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false)
  const [updateFeedback, setUpdateFeedback] = useState<UpdateFeedback | null>(null)
  const [resourceSource, setResourceSource] = useState<ResourceSourceConfig>({ type: 'git', hasCdk: false, checkInterval: 600, githubMirrorMode: 'auto' })
  const [resourceSourceType, setResourceSourceType] = useState<'git' | 'mirrorchyan'>('git')
  const [mirrorCdk, setMirrorCdk] = useState('')
  const [mirrorCheckInterval, setMirrorCheckInterval] = useState('600')
  const [githubMirrorMode, setGithubMirrorMode] = useState<'auto' | 'direct' | 'custom'>('auto')
  const [githubMirrorUrl, setGithubMirrorUrl] = useState('')
  const [networkProxyUrl, setNetworkProxyUrl] = useState('')
  const [resourceSourceSaving, setResourceSourceSaving] = useState(false)
  const [resourceSourceFeedback, setResourceSourceFeedback] = useState<SettingsFeedback | null>(null)
  const [discoveredDevices, setDiscoveredDevices] = useState<DiscoveredDevice[]>([])
  const [discoveryMessage, setDiscoveryMessage] = useState<string | null>(null)
  const [hasSearchedDevices, setHasSearchedDevices] = useState(false)
  const [discoveringDevices, setDiscoveringDevices] = useState(false)
  const [testingConnection, setTestingConnection] = useState(false)
  const [connectionFeedback, setConnectionFeedback] = useState<ConnectionFeedback | null>(null)
  const [testingOcrCompat, setTestingOcrCompat] = useState(false)
  const [ocrCompatReport, setOcrCompatReport] = useState<OcrCompatReport | null>(null)
  const [ocrCompatError, setOcrCompatError] = useState<string | null>(null)
  const [ocrDiagCopied, setOcrDiagCopied] = useState(false)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [onboardingLoaded, setOnboardingLoaded] = useState(false)

  const didInitRef = useRef(false)
  const autoUpdateTouchedRef = useRef(false)
  const autoUpdateRevisionRef = useRef(0)
  const autoUpdateSaveInFlightRef = useRef(false)
  const connectionRevisionRef = useRef(0)
  const connectionSaveInFlightRef = useRef(false)
  const updateInFlightRef = useRef(false)

  const openOnboarding = useCallback(() => { setOnboardingLoaded(true); setOnboardingOpen(true) }, [])
  const closeOnboarding = useCallback(() => { markOnboardingSeen(); setOnboardingOpen(false) }, [])
  const handleConfigTypeChange = (section: ConfigSectionId) => {
    localStorage.setItem('laPlumaConfigSection', section)
    setConfigType(section)
  }

  useEffect(() => {
    const onSection = (e: Event) => {
      const section = (e as CustomEvent).detail
      if (typeof section === 'string' && ['connection', 'updates', 'system', 'resource', 'instance'].includes(section)) {
        handleConfigTypeChange(normalizeConfigSection(section))
      }
    }
    window.addEventListener('la-pluma-config-section', onSection)
    return () => window.removeEventListener('la-pluma-config-section', onSection)
  }, [])

  const loadVersion = useCallback(async () => {
    try {
      const res = await maaApi.getVersion()
      if (res.success && res.data) {
        setVersionInfo(res.data)
        setVersionMissing(false)
      } else {
        setVersionMissing(true)
      }
    } catch {
      setVersionMissing(true)
    } finally {
      setVersionLoading(false)
    }
  }, [])

  const loadAppUpdate = useCallback(async (force = false) => {
    if (typeof getAppUpdateStatus !== 'function') return
    if (force) setCheckingAppUpdate(true)
    try {
      const res = await getAppUpdateStatus(force)
      if (res?.success && res.data) setAppUpdateInfo(res.data)
    } catch { /* silent */ } finally {
      if (force) setCheckingAppUpdate(false)
    }
  }, [])

  const setAutoFeedback = useCallback((type: SettingsFeedback['type'], message: string) => {
    setAutoUpdateFeedback({ type, message })
    setStatusMessage(message, type)
  }, [setStatusMessage])

  const setConnFeedback = useCallback((type: SettingsFeedback['type'], message: string) => {
    setConfigFeedback({ type, message })
    setStatusMessage(message, type)
  }, [setStatusMessage])

  const loadAutoUpdateConfig = useCallback(async () => {
    let serverError: string | null = null
    try {
      const res = await maaApi.loadUserConfig('auto-update')
      const normalized = normalizeAutoUpdateConfig(res.data)
      if (res.success && normalized) {
        if (!autoUpdateTouchedRef.current) {
          setAutoUpdate(normalized)
          setAutoUpdateDirty(false)
          localStorage.setItem('autoUpdateConfig', JSON.stringify(normalized))
        }
        return
      }
      if (!res.success) serverError = `自动更新设置读取失败: ${maaApi.getErrorMessage(res)}`
    } catch (e) {
      serverError = `自动更新设置读取失败: ${(e as Error).message}`
    }
    try {
      const saved = localStorage.getItem('autoUpdateConfig')
      if (saved) {
        const cfg = normalizeAutoUpdateConfig(JSON.parse(saved))
        if (cfg) {
          if (!autoUpdateTouchedRef.current) { setAutoUpdate(cfg); setAutoUpdateDirty(true) }
          setAutoFeedback('warning', serverError
            ? `${serverError}，已显示此设备上次保存的设置，请保存后重试`
            : '已载入此设备上次保存的自动更新设置，请保存后应用')
          return
        }
      }
    } catch (e) {
      setAutoFeedback('error', `自动更新设置读取失败: ${(e as Error).message}`)
      return
    }
    if (serverError) setAutoFeedback('error', serverError)
  }, [setAutoFeedback])

  const saveAutoUpdateConfig = async (config: AutoUpdateConfig) => {
    if (autoUpdateSaveInFlightRef.current) return
    if (config.enabled && !isValidUpdateTime(config.time)) {
      setAutoFeedback('error', '更新时间格式无效，请输入 00:00\u00A0到\u00A023:59 之间的时间')
      return
    }
    const savedRevision = autoUpdateRevisionRef.current
    autoUpdateSaveInFlightRef.current = true
    setAutoUpdateSaving(true)
    setAutoUpdateFeedback(null)
    setStatusMessage('正在保存自动更新设置...', 'info')
    try {
      const saveRes = await maaApi.saveUserConfig('auto-update', config)
      if (!saveRes.success) { setAutoFeedback('error', `自动更新设置保存失败: ${maaApi.getErrorMessage(saveRes)}`); return }
      const res = await maaApi.setupAutoUpdate(config)
      const sched = isRecord(res.data) ? (res.data as { success?: boolean; message?: string }) : null
      if (res.success && (!config.enabled || sched?.success !== false)) {
        if (savedRevision === autoUpdateRevisionRef.current) {
          localStorage.setItem('autoUpdateConfig', JSON.stringify(config))
          setAutoUpdateDirty(false)
          setAutoFeedback('success', config.enabled ? keepNumberWithUnit(`自动更新已启用，每天 ${config.time} 执行`) : '自动更新已禁用')
        } else {
          setAutoFeedback('warning', '此前设置已保存，当前更改尚未保存')
        }
      } else {
        setAutoFeedback('error', `自动更新设置应用失败: ${sched?.message || maaApi.getErrorMessage(res)}`)
      }
    } catch (e) {
      setAutoFeedback('error', `自动更新设置保存失败: ${(e as Error).message}`)
    } finally {
      autoUpdateSaveInFlightRef.current = false
      setAutoUpdateSaving(false)
    }
  }

  const handleAutoUpdateChange = (field: keyof AutoUpdateConfig, value: boolean | string) => {
    autoUpdateTouchedRef.current = true
    autoUpdateRevisionRef.current += 1
    setAutoUpdate(cur => {
      const next = { ...cur, [field]: value }
      localStorage.setItem('autoUpdateConfig', JSON.stringify(next))
      return next
    })
    setAutoUpdateDirty(true)
    setAutoUpdateFeedback(null)
  }

  const loadConfigDir = useCallback(async () => {
    setConfigDirStatus('loading')
    setConfigDirError(null)
    try {
      const res = await maaApi.getConfigDir()
      if (!res.success) throw new Error(maaApi.getErrorMessage(res))
      const raw: unknown = res.data
      const dir = typeof raw === 'string' ? raw : (isRecord(raw) && typeof raw.path === 'string' ? raw.path : '')
      if (!dir) throw new Error('服务器未返回配置目录')
      setConfigDir(dir)
      setConfigDirStatus('ready')
    } catch (e) {
      setConfigDir('')
      setConfigDirStatus('error')
      setConfigDirError(`配置目录读取失败: ${e instanceof Error && e.message ? e.message : '暂时无法读取配置目录'}`)
    }
  }, [])

  const loadConfig = useCallback(async () => {
    try {
      const res = await maaApi.getConfig()
      if (res.success && res.data && connectionRevisionRef.current === 0) {
        const loaded = { ...res.data }
        if (!loaded.preset && loaded.config && EXPLICIT_CONFIG_PRESETS.has(loaded.config)) {
          loaded.preset = loaded.config
        }
        if (loaded.touch_mode && loaded.touch_mode.toLowerCase() === 'maafwadb') {
          loaded.touch_mode = 'MaaTouch'
        }
        setConfigData(loaded)
      } else if (!res.success) {
        setConnFeedback('error', `连接配置读取失败: ${maaApi.getErrorMessage(res)}`)
      }
    } catch (e) {
      setConnFeedback('error', `连接配置读取失败: ${(e as Error).message}`)
    }
  }, [setConnFeedback])

  const loadResourceSource = useCallback(async () => {
    if (typeof maaApi.getResourceSource !== 'function') return
    try {
      const res = await maaApi.getResourceSource()
      if (res.success && res.data) {
        setResourceSource(res.data)
        setResourceSourceType(res.data.type === 'mirrorchyan' ? 'mirrorchyan' : 'git')
        if (res.data.checkInterval && res.data.checkInterval > 0) {
          setMirrorCheckInterval(String(res.data.checkInterval))
        }
        const m = res.data.githubMirrorMode
        setGithubMirrorMode(m === 'direct' || m === 'custom' ? m : 'auto')
        setGithubMirrorUrl(res.data.githubMirrorUrl || '')
        setNetworkProxyUrl(res.data.proxyUrl || '')
      }
    } catch { /* silent */ }
  }, [])

  const handleSaveResourceSource = async () => {
    if (resourceSourceSaving || typeof maaApi.saveResourceSource !== 'function') return
    const trimmedCdk = mirrorCdk.trim()
    if (resourceSourceType === 'mirrorchyan' && !trimmedCdk && !resourceSource.hasCdk) {
      setResourceSourceFeedback({ type: 'error', message: '请先填写 Mirror酱 CDK' })
      return
    }
    const trimmedMirrorUrl = githubMirrorUrl.trim()
    if (githubMirrorMode === 'custom' && !trimmedMirrorUrl) {
      setResourceSourceFeedback({ type: 'error', message: '自定义 GitHub 加速模式需要填写 https:// 加速前缀' })
      return
    }
    const intervalNum = Number.parseInt(mirrorCheckInterval, 10)
    const checkInterval = Number.isFinite(intervalNum) && intervalNum > 0 ? intervalNum : 600
    setResourceSourceSaving(true)
    setResourceSourceFeedback(null)
    setStatusMessage('正在保存资源更新源...', 'info')
    try {
      const res = await maaApi.saveResourceSource({
        type: resourceSourceType,
        ...(resourceSourceType === 'mirrorchyan' ? { cdk: trimmedCdk, checkInterval } : {}),
        githubMirrorMode,
        githubMirrorUrl: trimmedMirrorUrl,
        proxyUrl: networkProxyUrl.trim(),
      })
      if (res.success && res.data) {
        setResourceSource(res.data)
        setResourceSourceType(res.data.type === 'mirrorchyan' ? 'mirrorchyan' : 'git')
        const m = res.data.githubMirrorMode
        setGithubMirrorMode(m === 'direct' || m === 'custom' ? m : 'auto')
        setGithubMirrorUrl(res.data.githubMirrorUrl || '')
        setNetworkProxyUrl(res.data.proxyUrl || '')
        setMirrorCdk('')
        const msg = res.data.type === 'mirrorchyan' ? 'Mirror酱与网络加速配置已保存' : '资源源与网络加速配置已保存'
        setResourceSourceFeedback({ type: 'success', message: msg })
        setStatusMessage(msg, 'success')
      } else {
        const msg = `保存资源更新源失败: ${maaApi.getErrorMessage(res)}`
        setResourceSourceFeedback({ type: 'error', message: msg })
        setStatusMessage(msg, 'error')
      }
    } catch (e) {
      const msg = `保存资源更新源失败: ${(e as Error).message}`
      setResourceSourceFeedback({ type: 'error', message: msg })
      setStatusMessage(msg, 'error')
    } finally {
      setResourceSourceSaving(false)
    }
  }

  useEffect(() => {
    if (updateOperation?.state === 'success') {
      void loadVersion()
    }
  }, [loadVersion, updateOperation?.state])

  useEffect(() => {
    if (!versionMissing || versionLoading || typeof maaApi.getUpdateProgress !== 'function') return undefined
    let active = true
    let timer: number | undefined
    const poll = async () => {
      try {
        const res = await maaApi.getUpdateProgress()
        if (!active) return
        if (res.success && res.data?.active) {
          timer = window.setTimeout(poll, 1200)
          return
        }
        await loadVersion()
      } catch { /* silent */ }
    }
    timer = window.setTimeout(poll, 1200)
    return () => {
      active = false
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [loadVersion, versionLoading, versionMissing])

  useEffect(() => {
    if (didInitRef.current) return
    didInitRef.current = true
    void Promise.allSettled([loadConfigDir(), loadConfig(), loadAutoUpdateConfig(), loadVersion(), loadAppUpdate(false), loadResourceSource()])
  }, [loadAppUpdate, loadAutoUpdateConfig, loadConfig, loadConfigDir, loadResourceSource, loadVersion])

  const updateConnectionConfig = (fn: (cur: MaaConnectionConfig) => MaaConnectionConfig) => {
    connectionRevisionRef.current += 1
    setConfigData(fn)
    setConfigFeedback(null)
  }

  const updateConnectionExtra = (section: 'WSA' | 'ARPS' | 'MaaFw', patch: Record<string, unknown>) => {
    updateConnectionConfig(cur => {
      const existing = cur.connection_extras ?? {}
      const prevSection = isRecord(existing[section]) ? existing[section] : {}
      const nextSection = { ...prevSection, ...patch }
      for (const [k, v] of Object.entries(nextSection)) {
        if (v === '' || v === undefined || v === null) delete nextSection[k]
      }
      const nextExtras: Record<string, Record<string, unknown>> = { ...existing }
      if (Object.keys(nextSection).length > 0) nextExtras[section] = nextSection
      else delete nextExtras[section]
      return { ...cur, connection_extras: nextExtras }
    })
  }

  const handleTestOcrCompatibility = async () => {
    if (testingOcrCompat || typeof maaApi.testOcrCompatibility !== 'function') return
    setTestingOcrCompat(true)
    setOcrCompatError(null)
    setOcrCompatReport(null)
    setOcrDiagCopied(false)
    try {
      const res = await maaApi.testOcrCompatibility({
        gpuOcr: configData.gpu_ocr || '',
        clientType: configData.client_type || 'Official',
      })
      if (res.success && res.data) {
        setOcrCompatReport(res.data)
        setStatusMessage(res.data.message, res.data.passed ? 'success' : 'warning')
      } else {
        const msg = maaApi.getErrorMessage(res)
        setOcrCompatError(msg)
        setStatusMessage(msg, 'error')
      }
    } catch (e) {
      const msg = `OCR 兼容性测试失败: ${(e as Error).message}`
      setOcrCompatError(msg)
      setStatusMessage(msg, 'error')
    } finally {
      setTestingOcrCompat(false)
    }
  }

  const handleCopyOcrDiagnostics = async () => {
    if (!ocrCompatReport?.diagnosticText) return
    try {
      await navigator.clipboard.writeText(ocrCompatReport.diagnosticText)
      setOcrDiagCopied(true)
      setStatusMessage('已复制 OCR 诊断信息', 'success')
      window.setTimeout(() => setOcrDiagCopied(false), 2000)
    } catch {
      setStatusMessage('复制失败，请手动选中复制', 'error')
    }
  }

  const handleSave = async () => {
    if (connectionSaveInFlightRef.current) return
    const savedRevision = connectionRevisionRef.current
    const snap = { ...configData }
    if (snap.preset && EXPLICIT_CONFIG_PRESETS.has(snap.preset)) {
      snap.config = snap.preset
    } else {
      delete snap.config
    }
    if (!snap.preset) delete snap.preset
    if (!snap.touch_mode) delete snap.touch_mode
    if (snap.connection_extras && Object.keys(snap.connection_extras).length === 0) {
      delete snap.connection_extras
    }
    connectionSaveInFlightRef.current = true
    setLoading(true)
    setConfigFeedback(null)
    setStatusMessage('正在保存配置...', 'info')
    try {
      const res = await maaApi.saveConfig('default', { connection: snap })
      if (res.success) {
        if (savedRevision === connectionRevisionRef.current) setConnFeedback('success', '连接配置保存成功')
        else setConnFeedback('warning', '此前连接配置已保存，当前更改尚未保存')
      } else {
        setConnFeedback('error', `连接配置保存失败: ${maaApi.getErrorMessage(res)}`)
      }
    } catch (e) {
      setConnFeedback('error', `连接配置保存失败: ${(e as Error).message}`)
    } finally {
      connectionSaveInFlightRef.current = false
      setLoading(false)
    }
  }

  const handleReset = () => {
    updateConnectionConfig(() => ({ ...DEFAULT_CONNECTION }))
    setStatusMessage('已重置为默认值')
  }

  const handleDiscoverDevices = async () => {
    setDiscoveringDevices(true)
    setDiscoveryMessage(null)
    setConnectionFeedback(null)
    try {
      const res = await maaApi.discoverDevices(configData.adb_path)
      const d = res.data as DiscoveryResult | undefined
      setDiscoveredDevices(d ? [...(d.devices || []), ...(d.candidates || [])] : [])
      setDiscoveryMessage(d?.message || maaApi.getErrorMessage(res))
    } catch (e) {
      setDiscoveredDevices([])
      setDiscoveryMessage(`查找设备失败: ${(e as Error).message}`)
    } finally {
      setHasSearchedDevices(true)
      setDiscoveringDevices(false)
    }
  }

  const handleTestConnection = async (address = configData.address, adbPath = configData.adb_path) => {
    setTestingConnection(true)
    setConnectionFeedback(null)
    try {
      const res = await maaApi.testConnection(adbPath, address)
      const fb = res.data as ConnectionFeedback | undefined
      setConnectionFeedback({
        success: Boolean(res.success && fb?.success),
        message: fb?.message || maaApi.getErrorMessage(res),
        verdict: fb?.verdict,
        remediation: fb?.remediation,
        sharedAdb: fb?.sharedAdb,
      })
    } catch (e) {
      setConnectionFeedback({ success: false, message: `连接测试失败: ${(e as Error).message}` })
    } finally {
      setTestingConnection(false)
    }
  }

  const handleUseDiscoveredDevice = async (device: DiscoveredDevice) => {
    const adbPath = device.adbPath || configData.adb_path
    updateConnectionConfig(cur => ({ ...cur, adb_path: adbPath, address: device.address }))
    await handleTestConnection(device.address, adbPath)
  }

  const handleOpenConfigDir = async () => {
    try {
      const res = await maaApi.openConfigDir()
      setStatusMessage(res.success ? '已打开配置目录' : `打开失败: ${maaApi.getErrorMessage(res)}`)
    } catch (e) {
      setStatusMessage(`打开失败: ${(e as Error).message}`)
    }
  }

  const runUpdate = async (opts: {
    kind: 'core' | 'resources'
    startMsg: string
    islandLabel: string
    request: () => ReturnType<typeof maaApi.updateMaaCore>
    successMsg: (res: { message?: string }) => string
    recordFeedback?: boolean
    forceResourceRetry?: boolean
    errorPrefix?: string
  }) => {
    if (updateInFlightRef.current) return
    updateInFlightRef.current = true
    const setBusy = (v: boolean) => opts.kind === 'resources' ? setHotUpdating(v) : setUpdating({ core: v })
    setBusy(true)
    if (opts.recordFeedback) setUpdateFeedback(null)
    setStatusMessage(opts.startMsg)
    try {
      const res = await startMaaUpdate(opts.kind, opts.request, opts.islandLabel)
      if (res.success) {
        const message = opts.successMsg(res)
        if (opts.recordFeedback) setUpdateFeedback({ type: 'success', message })
        setStatusMessage(message)
        await loadVersion()
      } else {
        const message = maaApi.getErrorMessage(res)
        if (opts.recordFeedback) {
          const d = getErrorDetails(res)
          setUpdateFeedback({ type: 'error', message, resourceRetry: opts.forceResourceRetry || d.failedStep === 'resources' || d.coreUpdated === true })
          setStatusMessage(message, 'error')
        } else {
          setStatusMessage(`${opts.errorPrefix ?? ''}${message}`)
        }
      }
    } catch (e) {
      const message = `网络错误: ${(e as Error).message}`
      if (opts.recordFeedback) {
        setUpdateFeedback({ type: 'error', message, ...(opts.forceResourceRetry ? { resourceRetry: true } : {}) })
        setStatusMessage(message, 'error')
      } else {
        setStatusMessage(message)
      }
    } finally {
      setBusy(false)
      updateInFlightRef.current = false
    }
  }

  const handleUpdateCore = () => void runUpdate({
    kind: 'core',
    startMsg: '正在更新 MaaCore 并同步最新资源...',
    islandLabel: '下载 MaaCore 与资源',
    request: () => maaApi.updateMaaCore(),
    successMsg: r => r.message || 'MaaCore 和资源已更新',
    recordFeedback: true,
  })

  const handleToggleCoreVersion = () => {
    const targetIsBeta = !isBetaCore(versionInfo?.core)
    const ch = targetIsBeta ? 'Beta' : '正式版'
    void runUpdate({
      kind: 'core',
      startMsg: `正在切换到 ${ch} 渠道...`,
      islandLabel: `切换到 ${ch} 渠道`,
      request: () => maaApi.updateMaaCore(targetIsBeta ? 'beta' : 'stable'),
      successMsg: () => `已切换到 ${ch} 渠道并同步最新资源`,
      recordFeedback: true,
    })
  }

  const handleHotUpdate = () => void runUpdate({
    kind: 'resources',
    startMsg: '正在热更新资源文件...',
    islandLabel: '拉取最新资源文件',
    request: () => maaApi.hotUpdateResources(),
    successMsg: r => r.message || '资源文件更新成功',
    recordFeedback: true,
    forceResourceRetry: true,
  })

  const [cancelingUpdate, setCancelingUpdate] = useState(false)
  const handleCancelUpdate = async () => {
    if (cancelingUpdate || typeof maaApi.cancelUpdate !== 'function') return
    setCancelingUpdate(true)
    try {
      const res = await maaApi.cancelUpdate()
      setStatusMessage(res.success ? (res.message || '已请求取消更新') : maaApi.getErrorMessage(res))
    } catch (e) {
      setStatusMessage(`取消失败: ${(e as Error).message}`, 'error')
    } finally {
      setCancelingUpdate(false)
    }
  }

  const updateBusy = updating.core || hotUpdating || updateOperation?.state === 'running'
  const coreIsBeta = isBetaCore(versionInfo?.core)

  const configSections = [
    { id: 'connection', name: '连接配置', description: 'ADB、模拟器与目录', icon: <MonitorSmartphone className="h-4 w-4" aria-hidden="true" /> },
    { id: 'updates', name: '组件更新', description: 'MaaCore、资源与自动更新', icon: <Download className="h-4 w-4" aria-hidden="true" /> },
    { id: 'system', name: '系统与安全', description: '账号安全、桌面与托管配置', icon: <LockKeyhole className="h-4 w-4" aria-hidden="true" /> },
  ] satisfies Array<ConfigSection & { description: string }>

  const configSectionIndex = Math.max(0, CONFIG_SECTION_IDS.indexOf(configType))
  const configTrack = useSwipeModeTrack({
    count: CONFIG_SECTION_IDS.length,
    index: configSectionIndex,
    onChange: i => { const s = CONFIG_SECTION_IDS[i]; if (s) handleConfigTypeChange(s) },
    extraIgnoreSelector: '[data-config-sections]',
  })

  return (
    <SpringLayoutGroup id="config-manager">
      <div className="app-page app-stack-section ios-workspace-page ios-borderless-cards app-swipe-surface config-page" data-page="config" {...configTrack.handlers}>
      <PageHeader
        title="配置"
        mobileLayout="inline"
        actions={<FloatingStatusIndicator className="w-full overflow-hidden sm:w-auto" textClassName="truncate whitespace-nowrap" />}
      />

      {onboardingLoaded && (
        <Suspense fallback={null}>
          <OnboardingDialog isOpen={onboardingOpen} onClose={closeOnboarding} />
        </Suspense>
      )}

      <div className="config-sections-bar" data-config-sections>
        <GlassSegmented
          options={configSections.map(s => ({ label: s.name, icon: s.icon }))}
          value={configSectionIndex}
          onChange={i => { if (!configTrack.isAnimating() && configSections[i]) handleConfigTypeChange(configSections[i].id) }}
          aria-label="配置类型"
          className="config-sections-segmented"
        />
      </div>

      <SwipeModePager track={configTrack} index={configSectionIndex} className="config-editor-pager">
        <div className="config-workspace-grid grid min-w-0 gap-[var(--app-space-section)] lg:grid-cols-[minmax(0,1.12fr)_minmax(18rem,0.88fr)] xl:grid-cols-[minmax(0,1.2fr)_minmax(21rem,0.8fr)] lg:items-stretch">
          <SpringReflow className="config-workspace-primary app-stack-section min-w-0">
            <Card smoothCorners padding="none" className="config-editor-card">
              <CardHeader
                title="连接配置"
                actions={(
                  <div className="flex items-center gap-2">
                    <Button onClick={handleReset} disabled={loading} variant="outline" size="sm" icon={<RotateCcw size={16} aria-hidden="true" />}>重置</Button>
                    <Button onClick={handleSave} loading={loading} loadingText="保存中" variant="primary" size="sm" liquid icon={<Save size={16} aria-hidden="true" />}>保存</Button>
                  </div>
                )}
              />
              <CardContent className="config-card-scroll app-single-screen-scroll app-scroll-stable">
                <div className="app-stack-card">
                  <SpringPresence show={Boolean(configFeedback)} preset="collapse">
                    {configFeedback && <FeedbackBanner feedback={configFeedback} />}
                  </SpringPresence>

                  <div className="grid min-w-0 gap-[var(--app-space-card)] md:grid-cols-2">
                    <Input
                      label="ADB 路径"
                      value={configData.adb_path}
                      onChange={v => updateConnectionConfig(c => ({ ...c, adb_path: v }))}
                      autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
                    />
                    <Input
                      label="连接地址"
                      value={configData.address}
                      onChange={v => { updateConnectionConfig(c => ({ ...c, address: v })); setConnectionFeedback(null) }}
                      placeholder="127.0.0.1:16384"
                      autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
                    />
                  </div>

                  <div className="grid min-w-0 gap-[var(--app-space-card)] md:grid-cols-2">
                    <Select label="客户端类型" value={configData.client_type || 'Official'} onChange={v => updateConnectionConfig(c => ({ ...c, client_type: v }))} options={CLIENT_TYPE_OPTIONS} />
                    <Select label="连接预设" value={configData.preset || ''} onChange={v => updateConnectionConfig(c => ({ ...c, preset: v }))} options={PRESET_OPTIONS} />
                  </div>

                  <div className="grid min-w-0 gap-[var(--app-space-card)] md:grid-cols-2">
                    <Select label="触控模式" value={configData.touch_mode || ''} onChange={v => updateConnectionConfig(c => ({ ...c, touch_mode: v }))} options={TOUCH_MODE_OPTIONS} />
                    <Select
                      label="OCR 推理后端"
                      value={configData.gpu_ocr || ''}
                      onChange={v => { updateConnectionConfig(c => ({ ...c, gpu_ocr: v })); setOcrCompatReport(null); setOcrCompatError(null) }}
                      options={
                        configData.gpu_ocr && !GPU_OCR_OPTIONS.some(o => o.value === configData.gpu_ocr)
                          ? [...GPU_OCR_OPTIONS, { value: configData.gpu_ocr, label: `自定义 (${configData.gpu_ocr})` }]
                          : GPU_OCR_OPTIONS
                      }
                      hint="支持 DirectML / WebGPU / LUID 选择器，切换后可点击下方按钮离线验活"
                    />
                    <div className="flex flex-col gap-2.5 border-t border-[var(--app-border)] pt-3 md:col-span-2">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-primary">OCR 兼容性测试</div>
                          <p className="mt-0.5 text-xs text-tertiary">在独立子进程中运行离线样例验证当前推理后端（需 MaaCore v6.24+ 及最新资源）</p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          loading={testingOcrCompat}
                          loadingText="测试中"
                          onClick={() => void handleTestOcrCompatibility()}
                          icon={<Cpu size={15} aria-hidden="true" />}
                        >
                          测试 OCR 兼容性
                        </Button>
                      </div>
                      <SpringPresence show={Boolean(ocrCompatError)} preset="collapse">
                        {ocrCompatError && (
                          <div className="status-danger rounded-[var(--app-radius-md)] px-3 py-2 text-xs leading-5" role="alert">
                            {ocrCompatError}
                          </div>
                        )}
                      </SpringPresence>
                      <SpringPresence show={Boolean(ocrCompatReport)} preset="collapse">
                        {ocrCompatReport && (
                          <div className={`space-y-2 rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs ${ocrCompatReport.passed ? 'status-success' : 'status-warning'}`} role="status">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium">{ocrCompatReport.message}（{ocrCompatReport.durationMs}ms）</span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => void handleCopyOcrDiagnostics()}
                                icon={ocrDiagCopied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                              >
                                {ocrDiagCopied ? '已复制' : '复制诊断'}
                              </Button>
                            </div>
                            {(ocrCompatReport.wordOcr || ocrCompatReport.charOcr) && (
                              <div className="flex flex-wrap gap-3 opacity-90">
                                {ocrCompatReport.wordOcr?.activeBackend && (
                                  <span>文字模型：{ocrCompatReport.wordOcr.activeBackend}{ocrCompatReport.wordOcr.fellBackToCpu ? `（已回退 CPU${ocrCompatReport.wordOcr.fallbackReason ? `: ${ocrCompatReport.wordOcr.fallbackReason}` : ''}）` : ''}</span>
                                )}
                                {ocrCompatReport.charOcr?.activeBackend && (
                                  <span>数字模型：{ocrCompatReport.charOcr.activeBackend}{ocrCompatReport.charOcr.fellBackToCpu ? `（已回退 CPU${ocrCompatReport.charOcr.fallbackReason ? `: ${ocrCompatReport.charOcr.fallbackReason}` : ''}）` : ''}</span>
                                )}
                              </div>
                            )}
                            {ocrCompatReport.cases.length > 0 && (
                              <div className="max-h-36 space-y-1 overflow-auto border-t border-current/15 pt-1.5 font-mono text-[11px] leading-4">
                                {ocrCompatReport.cases.map(c => (
                                  <div key={c.id} className="flex items-center justify-between gap-2">
                                    <span className="truncate">{c.passed ? '✓' : '✗'} {c.id}{c.matchedText ? ` → ${c.matchedText}` : ''}{c.failureReason ? ` (${c.failureReason})` : ''}</span>
                                    <span className="shrink-0 tabular-nums opacity-80">{c.activeBackend || '—'} · {c.elapsedMs.toFixed(1)}ms</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </SpringPresence>
                    </div>

                    {(configData.preset === 'WSA' || configData.config === 'WSA' || configData.touch_mode === 'WsaExtras') && (() => {
                      const wsa = isRecord(configData.connection_extras?.WSA) ? configData.connection_extras.WSA : {}
                      return (
                        <div className="space-y-3 rounded-[var(--app-radius-md)] surface-soft p-3.5 md:col-span-2">
                          <div className="text-xs font-semibold text-primary">WSA 扩展连接参数（AsstSetConnectionExtras · WSA）</div>
                          <div className="grid gap-3 md:grid-cols-2">
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-xs text-secondary">启用 WSA 窗口截图</span>
                              <Switch label="启用 WSA 窗口截图" checked={wsa.enable === true} onChange={v => updateConnectionExtra('WSA', { enable: v })} compact />
                            </div>
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-xs text-secondary">启用 WSA 窗口输入</span>
                              <Switch label="启用 WSA 窗口输入" checked={wsa.enable_input === true} onChange={v => updateConnectionExtra('WSA', { enable_input: v })} compact />
                            </div>
                            <div className="md:col-span-2">
                              <Input
                                label="WSA 窗口名称（可选）"
                                value={typeof wsa.window_name === 'string' ? wsa.window_name : ''}
                                onChange={v => updateConnectionExtra('WSA', { window_name: v })}
                                placeholder="留空默认按客户端区服匹配"
                              />
                            </div>
                          </div>
                        </div>
                      )
                    })()}

                    {(configData.preset === 'ARPS' || configData.config === 'ARPS') && (() => {
                      const arps = isRecord(configData.connection_extras?.ARPS) ? configData.connection_extras.ARPS : {}
                      return (
                        <div className="space-y-3 rounded-[var(--app-radius-md)] surface-soft p-3.5 md:col-span-2">
                          <div className="text-xs font-semibold text-primary">ARPS 实机扩展参数（AsstSetConnectionExtras · ARPS）</div>
                          <div className="grid gap-3 md:grid-cols-2">
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-xs text-secondary">息屏时自动点亮</span>
                              <Switch label="息屏时自动点亮" checked={arps.power_on_if_screen_off !== false} onChange={v => updateConnectionExtra('ARPS', { power_on_if_screen_off: v })} compact />
                            </div>
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-xs text-secondary">运行期间保持常亮</span>
                              <Switch label="运行期间保持常亮" checked={arps.keep_screen_on !== false} onChange={v => updateConnectionExtra('ARPS', { keep_screen_on: v })} compact />
                            </div>
                            <div className="md:col-span-2">
                              <Select
                                label="退出时电源策略"
                                value={typeof arps.exit_power_mode === 'string' ? arps.exit_power_mode : ''}
                                onChange={v => updateConnectionExtra('ARPS', { exit_power_mode: v })}
                                options={[
                                  { value: '', label: '默认（恢复系统设置）' },
                                  { value: 'Restore', label: '恢复原状态 (Restore)' },
                                  { value: 'PowerOff', label: '熄屏 (PowerOff)' },
                                  { value: 'KeepOn', label: '保持常亮 (KeepOn)' },
                                ]}
                              />
                            </div>
                          </div>
                        </div>
                      )
                    })()}

                    {configData.touch_mode === 'MaaFw' && (() => {
                      const maafw = isRecord(configData.connection_extras?.MaaFw) ? configData.connection_extras.MaaFw : {}
                      return (
                        <div className="space-y-3 rounded-[var(--app-radius-md)] surface-soft p-3.5 md:col-span-2">
                          <div className="text-xs font-semibold text-primary">MaaFw 控制器扩展参数（Linux / Android Native）</div>
                          <div className="grid gap-3 md:grid-cols-2">
                            <Select
                              label="控制单元类型"
                              value={typeof maafw.control_unit === 'string' ? maafw.control_unit : 'MaaLinuxControlUnit'}
                              onChange={v => updateConnectionExtra('MaaFw', { control_unit: v })}
                              options={[
                                { value: 'MaaLinuxControlUnit', label: 'Linux 桌面 (MaaLinuxControlUnit)' },
                                { value: 'MaaAndroidNativeControlUnit', label: 'Android 原生 (MaaAndroidNativeControlUnit)' },
                              ]}
                            />
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-xs text-secondary">目标为 PC 端</span>
                              <Switch label="目标为 PC 端" checked={maafw.target_is_pc === true} onChange={v => updateConnectionExtra('MaaFw', { target_is_pc: v })} compact />
                            </div>
                          </div>
                        </div>
                      )
                    })()}

                    <div className="config-reconnect-row flex min-h-[3.5rem] items-center justify-between gap-4 border-t border-[var(--app-border)] pt-3 md:col-span-2">
                      <div className="text-sm font-medium text-primary">自动重连</div>
                      <Switch label="启用自动重连" checked={configData.auto_reconnect !== false} onChange={v => updateConnectionConfig(c => ({ ...c, auto_reconnect: v }))} />
                    </div>
                    <div className="flex min-h-[3.5rem] items-center justify-between gap-4 border-t border-[var(--app-border)] pt-3 md:col-span-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-primary">部署干员时自动暂停</div>
                        <p className="mt-0.5 text-xs text-tertiary">抄作业与肉鸽部署干员时触发暂停，降低卡顿漏操作风险</p>
                      </div>
                      <Switch label="启用部署干员时自动暂停" checked={configData.deployment_with_pause === true} onChange={v => updateConnectionConfig(c => ({ ...c, deployment_with_pause: v }))} />
                    </div>
                    <div className="flex min-h-[3.5rem] items-center justify-between gap-4 border-t border-[var(--app-border)] pt-3 md:col-span-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-primary">启用 AdbLite 控制器</div>
                        <p className="mt-0.5 text-xs text-tertiary">使用 MaaCore 内置轻量 ADB 通道（如遇兼容问题请关闭）</p>
                      </div>
                      <Switch label="启用 AdbLite 控制器" checked={configData.adb_lite_enabled === true} onChange={v => updateConnectionConfig(c => ({ ...c, adb_lite_enabled: v }))} />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </SpringReflow>

          <SpringReflow className="config-workspace-secondary app-stack-section min-w-0">
            <Card smoothCorners padding="none" className="config-discovery-card">
              <CardHeader
                title="模拟器连接"
                actions={(
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="secondary" size="sm" loading={discoveringDevices} loadingText="查找中" onClick={() => void handleDiscoverDevices()} icon={<Search size={16} aria-hidden="true" />}>查找模拟器</Button>
                    <Button type="button" variant="outline" size="sm" loading={testingConnection} loadingText="测试中" onClick={() => void handleTestConnection()} icon={<Cable size={16} aria-hidden="true" />}>测试连接</Button>
                  </div>
                )}
              />
              <CardContent className="config-card-scroll app-single-screen-scroll app-scroll-stable">
                <section aria-label="模拟器查找与连接测试">
                  <SpringPresence show={Boolean(discoveryMessage)} preset="collapse">
                    {discoveryMessage && <p className="text-xs text-secondary" role="status">{discoveryMessage}</p>}
                  </SpringPresence>
                  <SpringPresence show={discoveredDevices.length > 0} preset="collapse">
                    {discoveredDevices.length > 0 && (
                      <div className="config-device-list mt-3 divide-y divide-[var(--app-border)] overflow-hidden rounded-[var(--app-radius-md)] bg-[var(--app-surface)] shadow-[inset_0_0_0_1px_var(--app-border)]">
                        {discoveredDevices.map(device => {
                          const selectable = device.state === 'device' || device.state === 'candidate'
                          const details = device.details || (device.source === 'adb' ? 'ADB 已识别设备' : device.source === 'emulator-adb' ? '模拟器内置 ADB' : '本机端口')
                          return (
                            <button
                              key={`${device.source}-${device.address}`}
                              type="button"
                              disabled={!selectable || testingConnection}
                              onClick={() => void handleUseDiscoveredDevice(device)}
                              className="flex min-h-12 w-full items-center justify-between gap-4 px-3 py-2.5 text-left transition-colors hover:bg-[var(--app-accent-soft)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <span className="min-w-0">
                                <TruncatedText as="span" className="block text-sm font-medium text-primary" tooltip={device.address}>{device.address}</TruncatedText>
                                <TruncatedText as="span" className="mt-0.5 block text-xs text-tertiary" tooltip={details}>{details}</TruncatedText>
                              </span>
                              <span className="shrink-0 rounded-[var(--app-radius-pill)] bg-[var(--app-surface-muted)] px-2 py-1 text-xs text-secondary">{DEVICE_STATE_LABEL[device.state]}</span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </SpringPresence>
                  <SpringPresence show={hasSearchedDevices && !discoveredDevices.length} preset="collapse">
                    <p className="mt-3 text-xs leading-5 text-tertiary">未找到设备，请启动模拟器后重试或手动填写地址。</p>
                  </SpringPresence>
                  <SpringPresence show={Boolean(connectionFeedback)} preset="collapse">
                    {connectionFeedback && (
                      <div className={`mt-3 space-y-1.5 rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs ${connectionFeedback.success ? 'status-success' : connectionFeedback.verdict === 'booting' ? 'status-warning' : 'status-danger'}`} role={connectionFeedback.success ? 'status' : 'alert'}>
                        <div className="flex flex-wrap items-center gap-2">
                          {connectionFeedback.verdict && VERDICT_LABEL[connectionFeedback.verdict] && (
                            <span className="rounded-[var(--app-radius-pill)] bg-[var(--app-surface-muted)] px-2 py-0.5 text-[11px] font-semibold">
                              {VERDICT_LABEL[connectionFeedback.verdict]}
                            </span>
                          )}
                          <span className="font-medium">{connectionFeedback.message}</span>
                        </div>
                        {connectionFeedback.remediation && (
                          <p className="leading-5 opacity-90">{connectionFeedback.remediation}</p>
                        )}
                        {connectionFeedback.sharedAdb?.summary && (
                          <p className="leading-5 opacity-80">共享 ADB：{connectionFeedback.sharedAdb.summary}</p>
                        )}
                      </div>
                    )}
                  </SpringPresence>
                </section>
              </CardContent>
            </Card>

            <Card smoothCorners padding="none" className="config-directory-card">
              <CardContent>
                <div className="flex flex-wrap items-center justify-between gap-4 sm:flex-nowrap">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="icon-well flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--app-radius-md)] brand-text"><FolderOpen size={18} aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-semibold text-primary"><CjkText>配置目录</CjkText></h2>
                      {configDirStatus === 'error' ? (
                        <p className="mt-1 min-h-10 break-words text-xs leading-5 text-danger [overflow-wrap:anywhere]" role="alert">{configDirError}</p>
                      ) : (
                        <p className="mt-1 min-h-10 break-words font-mono text-xs leading-5 text-secondary [overflow-wrap:anywhere]" aria-live="polite">
                          {configDirStatus === 'loading' ? '正在读取目录...' : configDir}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex w-full shrink-0 flex-wrap items-center gap-2 sm:w-auto">
                    {configDirStatus === 'error' && (
                      <Button onClick={() => void loadConfigDir()} variant="outline" size="sm" className="flex-1 sm:flex-none" icon={<RefreshCw size={16} aria-hidden="true" />}>重试</Button>
                    )}
                    <Button onClick={handleOpenConfigDir} variant="outline" size="sm" className="flex-1 sm:flex-none" disabled={configDirStatus !== 'ready' || !configDir} icon={<FolderOpen size={16} aria-hidden="true" />}>打开目录</Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card smoothCorners padding="none" className="config-onboarding-card">
              <CardContent>
                <section aria-label="新手引导">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="icon-well flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--app-radius-md)] brand-text"><Compass size={18} aria-hidden="true" /></span>
                      <h3 className="text-sm font-semibold text-primary"><CjkText>新手引导</CjkText></h3>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={openOnboarding} icon={<Compass size={16} aria-hidden="true" />}>打开引导</Button>
                  </div>
                </section>
              </CardContent>
            </Card>
          </SpringReflow>
        </div>

        <div className="config-workspace-grid grid min-w-0 gap-[var(--app-space-section)] lg:grid-cols-[minmax(16.5rem,0.85fr)_minmax(0,1.15fr)] xl:grid-cols-[minmax(20rem,0.85fr)_minmax(0,1.15fr)] lg:items-stretch">
          <SpringReflow className="config-workspace-primary app-stack-section min-w-0">
            <Card smoothCorners padding="none" className="config-auto-update-card">
              <CardHeader
                title="自动更新"
                actions={<Switch checked={autoUpdate.enabled} onChange={v => handleAutoUpdateChange('enabled', v)} label="启用自动更新" />}
              />
              <CardContent className="config-card-scroll app-single-screen-scroll app-scroll-stable app-stack-card">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="icon-well flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--app-radius-md)] brand-text"><Clock3 size={18} aria-hidden="true" /></span>
                  <h3 className="text-sm font-semibold text-primary"><CjkText>定时检查与更新</CjkText></h3>
                </div>

                <SpringPresence show={autoUpdate.enabled} preset="collapse">
                  <div className="grid gap-4 border-t border-[var(--app-border)] pt-4">
                    <Input type="text" label="更新时间" value={autoUpdate.time} onChange={v => handleAutoUpdateChange('time', v)} placeholder="HH:MM" className="max-w-48" />
                    <div className="flex min-h-11 flex-wrap items-center gap-x-5 gap-y-2">
                      <Checkbox checked={autoUpdate.updateCore} onChange={v => handleAutoUpdateChange('updateCore', v)} label="更新 MaaCore" />
                      <Checkbox checked={autoUpdate.updateResources} onChange={v => handleAutoUpdateChange('updateResources', v)} label="同步游戏资源" />
                    </div>
                  </div>
                </SpringPresence>

                <SpringPresence show={Boolean(autoUpdateFeedback)} preset="collapse">
                  {autoUpdateFeedback && <FeedbackBanner feedback={autoUpdateFeedback} />}
                </SpringPresence>

                <div className="mt-auto flex flex-wrap items-center justify-between gap-4 border-t border-[var(--app-border)] pt-4">
                  <p className="text-xs text-tertiary">{autoUpdateDirty ? '有未保存的更改' : ''}</p>
                  <Button type="button" variant="outline" size="sm" loading={autoUpdateSaving} loadingText="保存中" disabled={!autoUpdateDirty || autoUpdateSaving} onClick={() => void saveAutoUpdateConfig(autoUpdate)} icon={<Save size={16} aria-hidden="true" />}>保存自动更新</Button>
                </div>
              </CardContent>
            </Card>
          </SpringReflow>

          <SpringReflow className="config-workspace-secondary app-stack-section min-w-0">
            <Card smoothCorners padding="none" className="config-update-card">
              <CardHeader title="组件更新" />
              <CardContent className="config-card-scroll app-single-screen-scroll app-scroll-stable app-stack-card">
                <div className="config-update-components grid">
                  <SpringCard as="section" className="surface-soft flex min-w-0 flex-col gap-3 rounded-[var(--app-radius-lg)] p-[var(--app-space-panel)] md:col-span-full">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-primary">La Pluma</h3>
                        {appUpdateInfo?.currentVersion ? (
                          <span className="text-sm tabular-nums brand-text">v{appUpdateInfo.currentVersion}</span>
                        ) : null}
                        {appUpdateInfo ? (
                          <span className={`rounded-[var(--app-radius-pill)] px-2 py-0.5 text-xs ${appUpdateInfo.hasUpdate ? 'status-warning' : 'status-success'}`}>
                            {appUpdateInfo.hasUpdate && appUpdateInfo.latestVersion ? `发现 v${appUpdateInfo.latestVersion}` : '已是最新'}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          loading={checkingAppUpdate}
                          loadingText="检查中"
                          onClick={() => void loadAppUpdate(true)}
                          icon={<RefreshCw size={14} aria-hidden="true" />}
                        >
                          检查更新
                        </Button>
                        <Button
                          type="button"
                          variant={appUpdateInfo?.hasUpdate ? 'primary' : 'outline'}
                          size="sm"
                          onClick={() => window.dispatchEvent(new CustomEvent('la-pluma:open-app-update'))}
                          icon={<Download size={14} aria-hidden="true" />}
                        >
                          {appUpdateInfo?.hasUpdate
                            ? (appUpdateInfo.canRemoteInstall || appUpdateInfo.canAutoInstall ? '更新并重启' : '查看更新')
                            : '版本详情'}
                        </Button>
                      </div>
                    </div>
                  </SpringCard>

                  <SpringCard as="section" className="surface-soft flex min-w-0 flex-col rounded-[var(--app-radius-lg)] p-[var(--app-space-panel)] md:col-span-full">
                    <div className="flex min-h-7 flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-primary">MaaCore</h3>
                      <SkeletonGate
                        loading={versionLoading}
                        className="inline-flex min-h-6 items-center"
                        skeleton={<ConfigVersionSkeleton variant="core" />}
                        label="正在读取 MaaCore 版本"
                      >
                        {versionInfo?.core ? (
                          <span className="inline-flex items-center gap-2">
                            <span className="text-sm tabular-nums brand-text">{versionInfo.core}</span>
                            <span className={`rounded-[var(--app-radius-pill)] px-2 py-1 text-xs ${coreIsBeta ? 'status-warning' : 'status-success'}`}>
                              {coreIsBeta ? '测试版' : '正式版'}
                            </span>
                          </span>
                        ) : (
                          <span className="rounded-[var(--app-radius-pill)] px-2 py-1 text-xs status-warning">
                            未安装
                          </span>
                        )}
                      </SkeletonGate>
                    </div>
                    <div className="mt-3 flex min-h-7 flex-wrap items-center gap-2 text-xs">
                      <SkeletonGate
                        loading={versionLoading}
                        className="inline-flex min-h-6 items-center"
                        skeleton={<ConfigVersionSkeleton variant="resource" />}
                        label="正在读取资源状态"
                      >
                        {versionInfo?.resource ? (
                          <span className="inline-flex flex-wrap items-center gap-2">
                            <span className="tabular-nums text-tertiary">
                              资源更新：{versionInfo.resource.lastUpdated ? new Date(versionInfo.resource.lastUpdated.replace(' ', 'T')).toLocaleString('zh-CN', { hour12: false }) : '未知'}
                            </span>
                            <span className={`rounded-[var(--app-radius-pill)] px-2 py-1 font-medium ${versionInfo.resource.status === 'current' ? 'status-success' : 'status-warning'}`}>
                              {versionInfo.resource.status === 'current' ? '资源正常' : '需要同步'}
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex flex-wrap items-center gap-2">
                            <span className="text-tertiary">
                              {versionMissing ? '尚未检测到本地 MaaCore 与游戏资源' : '资源状态未知'}
                            </span>
                            <span className="rounded-[var(--app-radius-pill)] px-2 py-1 font-medium status-warning">
                              需要安装
                            </span>
                          </span>
                        )}
                      </SkeletonGate>
                    </div>
                    <SpringPresence show={Boolean(versionInfo?.resource && versionInfo.resource.status !== 'current')} preset="collapse">
                      {versionInfo?.resource && versionInfo.resource.status !== 'current' && (
                        <p className="mt-2 text-xs leading-5 text-[var(--app-warning-text)]">{versionInfo.resource.message}</p>
                      )}
                    </SpringPresence>
                    <SpringPresence show={Boolean(updateBusy && updateOperation?.state === 'running')} preset="collapse">
                      {updateBusy && updateOperation?.state === 'running' && (
                        <div className="mt-3 space-y-1.5" role="status" aria-live="polite">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="min-w-0 truncate text-secondary">{updateOperation.detail}</span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={cancelingUpdate}
                              onClick={() => void handleCancelUpdate()}
                            >
                              {cancelingUpdate ? '取消中' : '取消更新'}
                            </Button>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-[var(--app-radius-pill)] bg-[var(--app-surface-muted)]">
                            <div
                              className="h-full rounded-[var(--app-radius-pill)] bg-[var(--app-accent)] transition-[width] duration-300 motion-reduce:transition-none"
                              style={{ width: `${Math.max(6, Math.min(100, updateOperation.percent ?? 15))}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </SpringPresence>
                    <div className="config-update-actions mt-auto grid gap-2 pt-4">
                      <Button onClick={handleUpdateCore} disabled={updateBusy} loading={updating.core} loadingText="更新中" variant="primary" liquid className="w-full" icon={<Download size={16} aria-hidden="true" />}>更新 MaaCore</Button>
                      <Button type="button" onClick={handleToggleCoreVersion} disabled={updateBusy} variant="secondary" className="w-full" icon={<RefreshCw size={16} aria-hidden="true" />}>{coreIsBeta ? '切换正式版' : '切换测试版'}</Button>
                      <Button onClick={handleHotUpdate} disabled={updateBusy} loading={hotUpdating} loadingText="同步中" variant="outline" className="col-span-full w-full" icon={<RefreshCw size={16} aria-hidden="true" />}>仅同步游戏资源</Button>
                    </div>
                  </SpringCard>

                  <SpringCard as="section" className="surface-soft flex min-w-0 flex-col gap-3 rounded-[var(--app-radius-lg)] p-[var(--app-space-panel)] md:col-span-full">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-primary"><CjkText>资源更新源</CjkText></h3>
                        <span className={`rounded-[var(--app-radius-pill)] px-2 py-0.5 text-xs ${resourceSource.type === 'mirrorchyan' && resourceSource.hasCdk ? 'status-success' : 'bg-[var(--app-surface-muted)] text-secondary'}`}>
                          {resourceSource.type === 'mirrorchyan' && resourceSource.hasCdk ? 'Mirror酱加速' : 'Git 默认'}
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        loading={resourceSourceSaving}
                        loadingText="保存中"
                        onClick={() => void handleSaveResourceSource()}
                        icon={<Save size={15} aria-hidden="true" />}
                      >
                        保存更新源
                      </Button>
                    </div>

                    <div className="grid min-w-0 gap-3 md:grid-cols-2">
                      <Select
                        label="下载来源"
                        value={resourceSourceType}
                        onChange={v => {
                          setResourceSourceType(v === 'mirrorchyan' ? 'mirrorchyan' : 'git')
                          setResourceSourceFeedback(null)
                        }}
                        options={RESOURCE_SOURCE_OPTIONS}
                      />
                      {resourceSourceType === 'mirrorchyan' && (
                        <Input
                          type="number"
                          label="检查间隔（秒）"
                          value={mirrorCheckInterval}
                          onChange={v => { setMirrorCheckInterval(v); setResourceSourceFeedback(null) }}
                          placeholder="600"
                          hint="默认 600 秒（10 分钟）"
                        />
                      )}
                    </div>

                    {resourceSourceType === 'mirrorchyan' && (
                      <Input
                        type="password"
                        label="Mirror酱 CDK"
                        value={mirrorCdk}
                        onChange={v => { setMirrorCdk(v); setResourceSourceFeedback(null) }}
                        placeholder={resourceSource.hasCdk ? `已配置（${resourceSource.cdkMasked || '已隐藏'}），留空保持不变` : '输入 Mirror酱 CDK'}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        hint="写入服务端 maa-runtime.json，热更新资源与 MaaCore 更新时自动生效"
                      />
                    )}

                    <div className="grid min-w-0 gap-3 border-t border-[var(--app-border-subtle)] pt-3 md:grid-cols-2">
                      <Select
                        label="GitHub 加速策略"
                        value={githubMirrorMode}
                        onChange={v => {
                          setGithubMirrorMode(v === 'direct' || v === 'custom' ? v : 'auto')
                          setResourceSourceFeedback(null)
                        }}
                        options={GITHUB_MIRROR_MODE_OPTIONS}
                      />
                      <Input
                        type="text"
                        label="网络代理（可选）"
                        value={networkProxyUrl}
                        onChange={v => { setNetworkProxyUrl(v); setResourceSourceFeedback(null) }}
                        placeholder="http://127.0.0.1:7890 或 socks5://..."
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        hint="留空跟随系统代理环境变量，保存后立即生效"
                      />
                    </div>

                    {githubMirrorMode === 'custom' && (
                      <Input
                        type="text"
                        label="自定义 GitHub 加速前缀"
                        value={githubMirrorUrl}
                        onChange={v => { setGithubMirrorUrl(v); setResourceSourceFeedback(null) }}
                        placeholder="https://ghfast.top/"
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        hint="仅支持 https:// 前缀；经加速镜像下载的安装包会强制校验 SHA256"
                      />
                    )}

                    <SpringPresence show={Boolean(resourceSourceFeedback)} preset="collapse">
                      {resourceSourceFeedback && <FeedbackBanner feedback={resourceSourceFeedback} />}
                    </SpringPresence>
                  </SpringCard>
                </div>

                <SpringPresence show={Boolean(updateFeedback)} preset="collapse">
                  {updateFeedback && (
                    <div className={`mt-4 rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs leading-5 ${updateFeedback.type === 'success' ? 'status-success' : 'status-warning'}`} role={updateFeedback.type === 'error' ? 'alert' : 'status'}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p>{updateFeedback.message}</p>
                        {updateFeedback.resourceRetry && (
                          <Button type="button" onClick={handleHotUpdate} disabled={updateBusy} variant="ghost" size="sm" className="!min-h-11 lg:!min-h-0" icon={<RefreshCw size={16} aria-hidden="true" />}>重试资源同步</Button>
                        )}
                      </div>
                    </div>
                  )}
                </SpringPresence>
              </CardContent>
            </Card>
          </SpringReflow>
        </div>

        <div className="config-workspace-grid grid min-w-0 gap-[var(--app-space-section)] lg:grid-cols-[minmax(0,1.1fr)_minmax(16.5rem,0.9fr)] xl:grid-cols-[minmax(0,1.1fr)_minmax(21rem,0.9fr)] lg:items-stretch">
          <SpringReflow className="config-workspace-primary app-stack-section min-w-0">
            <div className="config-access-token"><AccountSecuritySettings /></div>
            <DesktopSettings />
          </SpringReflow>

          <SpringReflow className="config-workspace-secondary app-stack-section min-w-0">
            <Card smoothCorners padding="none" className="config-managed-card">
              <CardHeader
                title="MAA 托管配置"
                actions={<Button type="button" onClick={handleOpenConfigDir} variant="outline" size="sm" disabled={configDirStatus !== 'ready' || !configDir} icon={<FolderOpen size={16} aria-hidden="true" />}>打开目录</Button>}
              />
              <CardContent className="config-card-scroll app-single-screen-scroll app-scroll-stable app-stack-card">
                {MANAGED_SECTIONS.map(item => (
                  <SpringCard as="section" key={item.id} className="surface-soft flex items-center gap-4 rounded-[var(--app-radius-lg)] p-[var(--app-space-panel)]" aria-labelledby={item.id}>
                    <span className="icon-well flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--app-radius-md)] brand-text"><LockKeyhole size={18} aria-hidden="true" /></span>
                    <h3 id={item.id} className="min-w-0 text-sm font-semibold text-primary"><CjkText>{item.title}</CjkText></h3>
                  </SpringCard>
                ))}
              </CardContent>
            </Card>
          </SpringReflow>
        </div>
      </SwipeModePager>
      </div>
    </SpringLayoutGroup>
  )
}
