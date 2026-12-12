import { lazy, Suspense, useState, useEffect, useRef, useCallback } from 'react'
import { maaApi } from '../services/api'
import { GlassSegmented } from '@/components/glass'
import { Cable, Clock3, Compass, Download, FolderOpen, LockKeyhole, MonitorSmartphone, RefreshCw, RotateCcw, Save, Search } from '@/icons'
import { PageHeader, Card, CardHeader, CardContent, Button, Input, Select, Checkbox, Switch, CjkText, TruncatedText, SwipeModePager } from './common'
import { Skeleton } from './common/BoneyardSkeleton'
import { SpringCard, SpringLayoutGroup, SpringPresence, SpringReflow } from '@/components/motion'
import { keepNumberWithUnit } from '../utils/typography'
import { useStatusStore } from '@/state'
import { startMaaUpdate } from '../hooks/useMaaUpdateIsland'
import FloatingStatusIndicator from './FloatingStatusIndicator'
import DesktopSettings from './DesktopSettings'
import AccessTokenSettings from './AccessTokenSettings'
import { useSwipeModeTrack } from '../hooks/useSwipeModeTrack'
import { markOnboardingSeen } from '../utils/onboarding'
import type { MaaConnectionConfig, AutoUpdateConfig, ConfigSection, UpdateStatus } from '@/types/components'

const OnboardingDialog = lazy(() => import('./OnboardingDialog'))

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const getErrorDetails = (result: { error?: string; errorInfo?: { details?: unknown } }): Record<string, unknown> => {
  const legacy: unknown = result.error
  if (isRecord(legacy) && isRecord(legacy.details)) return legacy.details
  return isRecord(result.errorInfo?.details) ? result.errorInfo.details : {}
}

interface MaaVersionInfo {
  cli: string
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
interface DiscoveryResult { success: boolean; message: string; devices: DiscoveredDevice[]; candidates: DiscoveredDevice[] }
interface ConnectionFeedback { success: boolean; message: string }
interface SettingsFeedback { type: 'success' | 'error' | 'warning'; message: string }

const DEFAULT_CONNECTION: MaaConnectionConfig = {
  adb_path: '/opt/homebrew/bin/adb',
  address: '127.0.0.1:16384',
  config: 'CompatMac',
  client_type: 'Official',
  preset: '',
  touch_mode: '',
  auto_reconnect: true,
}

const DEFAULT_AUTO_UPDATE: AutoUpdateConfig = { enabled: false, time: '04:00', updateCore: true, updateCli: true }
const CONFIG_SECTION_IDS = ['connection', 'updates', 'system'] as const
type ConfigSectionId = typeof CONFIG_SECTION_IDS[number]

const PLATFORM_OPTIONS = [
  { value: 'CompatMac', label: 'CompatMac (macOS)' },
  { value: 'CompatPOSIXShell', label: 'CompatPOSIXShell (Linux)' },
  { value: 'General', label: 'General (Windows)' },
]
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
]
const TOUCH_MODE_OPTIONS = [
  { value: '', label: '跟随默认' },
  { value: 'ADB', label: 'ADB' },
  { value: 'MiniTouch', label: 'MiniTouch' },
  { value: 'MaaTouch', label: 'MaaTouch' },
  { value: 'MacPlayTools', label: 'MacPlayTools' },
  { value: 'MaaFwAdb', label: 'MaaFwAdb' },
]
const DEVICE_STATE_LABEL: Record<DiscoveredDevice['state'], string> = {
  device: '已连接',
  candidate: '可尝试连接',
  offline: '设备离线',
  unauthorized: '等待授权',
  unknown: '状态未知',
}
const MANAGED_SECTIONS = [
  { id: 'resource-config-readonly-title', title: '资源配置由 MAA 管理', body: '当前资源来源保持不变。需要调整时，可打开配置目录编辑对应文件。' },
  { id: 'instance-config-readonly-title', title: '实例选项由 MAA 管理', body: '触摸模式等实例选项保持当前设置。需要调整时，可打开配置目录编辑对应文件。' },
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
    updateCli: typeof c.updateCli === 'boolean' ? c.updateCli : DEFAULT_AUTO_UPDATE.updateCli,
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
  const [configType, setConfigType] = useState<ConfigSectionId>(() => {
    const querySection = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('section') : null
    return normalizeConfigSection(querySection ?? localStorage.getItem('laPlumaConfigSection'))
  })
  const [configData, setConfigData] = useState<MaaConnectionConfig>(DEFAULT_CONNECTION)
  const [configDir, setConfigDir] = useState('')
  const [configDirStatus, setConfigDirStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [configDirError, setConfigDirError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [updating, setUpdating] = useState<UpdateStatus>({ core: false, cli: false })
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
  const [updateFeedback, setUpdateFeedback] = useState<UpdateFeedback | null>(null)
  const [discoveredDevices, setDiscoveredDevices] = useState<DiscoveredDevice[]>([])
  const [discoveryMessage, setDiscoveryMessage] = useState<string | null>(null)
  const [hasSearchedDevices, setHasSearchedDevices] = useState(false)
  const [discoveringDevices, setDiscoveringDevices] = useState(false)
  const [testingConnection, setTestingConnection] = useState(false)
  const [connectionFeedback, setConnectionFeedback] = useState<ConnectionFeedback | null>(null)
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
      if (res.success && res.data) setVersionInfo(res.data)
    } catch { /* silent */ }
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
      if (res.success && res.data && connectionRevisionRef.current === 0) setConfigData(res.data)
      else if (!res.success) setConnFeedback('error', `连接配置读取失败: ${maaApi.getErrorMessage(res)}`)
    } catch (e) {
      setConnFeedback('error', `连接配置读取失败: ${(e as Error).message}`)
    }
  }, [setConnFeedback])

  useEffect(() => {
    if (didInitRef.current) return
    didInitRef.current = true
    void Promise.allSettled([loadConfigDir(), loadConfig(), loadAutoUpdateConfig(), loadVersion()])
  }, [loadAutoUpdateConfig, loadConfig, loadConfigDir, loadVersion])

  const updateConnectionConfig = (fn: (cur: MaaConnectionConfig) => MaaConnectionConfig) => {
    connectionRevisionRef.current += 1
    setConfigData(fn)
    setConfigFeedback(null)
  }

  const handleSave = async () => {
    if (connectionSaveInFlightRef.current) return
    const savedRevision = connectionRevisionRef.current
    const snap = { ...configData }
    if (!snap.preset) delete snap.preset
    if (!snap.touch_mode) delete snap.touch_mode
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
      setConnectionFeedback({ success: Boolean(res.success && fb?.success), message: fb?.message || maaApi.getErrorMessage(res) })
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
    kind: 'core' | 'cli' | 'resources'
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
    const setBusy = (v: boolean) => opts.kind === 'resources' ? setHotUpdating(v) : setUpdating(c => ({ ...c, [opts.kind]: v }))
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

  const handleUpdateCli = () => void runUpdate({
    kind: 'cli',
    startMsg: '正在更新 MAA CLI...',
    islandLabel: '替换 CLI 可执行文件',
    request: () => maaApi.updateMaaCli(),
    successMsg: () => 'MAA CLI 更新成功',
    errorPrefix: '更新失败: ',
  })

  const updateBusy = updating.core || updating.cli || hotUpdating
  const coreIsBeta = isBetaCore(versionInfo?.core)

  const configSections = [
    { id: 'connection', name: '连接配置', description: 'ADB、模拟器与目录', icon: <MonitorSmartphone className="h-4 w-4" aria-hidden="true" /> },
    { id: 'updates', name: '组件更新', description: 'MaaCore、CLI 与自动更新', icon: <Download className="h-4 w-4" aria-hidden="true" /> },
    { id: 'system', name: '系统与安全', description: '访问令牌、桌面与托管配置', icon: <LockKeyhole className="h-4 w-4" aria-hidden="true" /> },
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
        subtitle="连接设备、管理运行选项与组件更新"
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
          <SpringReflow className="config-workspace-primary app-stack-section min-w-0" layoutDependency={configType}>
            <Card smoothCorners padding="none" className="config-editor-card">
              <CardHeader
                title="连接配置"
                actions={(
                  <div className="flex items-center gap-2">
                    <Button onClick={handleReset} disabled={loading} variant="outline" size="sm" icon={<RotateCcw size={16} aria-hidden="true" />}>重置</Button>
                    <Button onClick={handleSave} loading={loading} loadingText="保存中" variant="primary" size="sm" icon={<Save size={16} aria-hidden="true" />}>保存</Button>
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
                      hint="ADB 可执行文件的完整路径"
                      autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
                    />
                    <Input
                      label="连接地址"
                      value={configData.address}
                      onChange={v => { updateConnectionConfig(c => ({ ...c, address: v })); setConnectionFeedback(null) }}
                      hint="模拟器地址，例如 127.0.0.1:16384"
                      autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
                    />
                  </div>

                  <div className="grid min-w-0 gap-[var(--app-space-card)] md:grid-cols-2">
                    <Select label="平台配置" value={configData.config} onChange={v => updateConnectionConfig(c => ({ ...c, config: v }))} options={PLATFORM_OPTIONS} hint="选择与服务器系统匹配的平台预设" />
                    <Select label="客户端类型" value={configData.client_type || 'Official'} onChange={v => updateConnectionConfig(c => ({ ...c, client_type: v }))} options={CLIENT_TYPE_OPTIONS} hint="用于动态任务、作业集和活动识别" />
                  </div>

                  <div className="grid min-w-0 gap-[var(--app-space-card)] md:grid-cols-2">
                    <Select label="连接预设" value={configData.preset || ''} onChange={v => updateConnectionConfig(c => ({ ...c, preset: v }))} options={PRESET_OPTIONS} hint="对应 maa-cli 的 connection.preset；自动时不写入" />
                    <Select label="触控模式" value={configData.touch_mode || ''} onChange={v => updateConnectionConfig(c => ({ ...c, touch_mode: v }))} options={TOUCH_MODE_OPTIONS} hint="对应 instance_options.touch_mode；自动时不写入" />
                    <div className="config-reconnect-row flex min-h-[3.5rem] items-center justify-between gap-4 border-t border-[var(--app-border)] pt-3 md:col-span-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-primary">自动重连</div>
                        <div className="mt-0.5 text-xs leading-5 text-tertiary">连接中断后自动尝试恢复</div>
                      </div>
                      <Switch label="启用自动重连" checked={configData.auto_reconnect !== false} onChange={v => updateConnectionConfig(c => ({ ...c, auto_reconnect: v }))} />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </SpringReflow>

          <SpringReflow className="config-workspace-secondary app-stack-section min-w-0" layoutDependency={configType}>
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
                  <p className="text-xs leading-5 text-tertiary">查找本机模拟器，或测试当前连接地址。</p>
                  <SpringPresence show={Boolean(discoveryMessage)} preset="collapse">
                    {discoveryMessage && <p className="mt-3 text-xs text-secondary" role="status">{discoveryMessage}</p>}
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
                    <p className="mt-3 text-xs leading-5 text-tertiary">未找到已连接设备。启动模拟器后重新查找，或手动填写连接地址。</p>
                  </SpringPresence>
                  <SpringPresence show={Boolean(connectionFeedback)} preset="collapse">
                    {connectionFeedback && (
                      <div className={`mt-3 rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs ${connectionFeedback.success ? 'status-success' : 'status-danger'}`} role={connectionFeedback.success ? 'status' : 'alert'}>
                        {connectionFeedback.message}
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
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="icon-well flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--app-radius-md)] brand-text"><Compass size={18} aria-hidden="true" /></span>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-primary"><CjkText>新手引导</CjkText></h3>
                        <p className="mt-0.5 text-xs leading-5 text-tertiary">访问令牌、第一个自动化任务与安装步骤。</p>
                      </div>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={openOnboarding} icon={<Compass size={16} aria-hidden="true" />}>打开引导</Button>
                  </div>
                </section>
              </CardContent>
            </Card>
          </SpringReflow>
        </div>

        <div className="config-workspace-grid grid min-w-0 gap-[var(--app-space-section)] lg:grid-cols-[minmax(16.5rem,0.85fr)_minmax(0,1.15fr)] xl:grid-cols-[minmax(20rem,0.85fr)_minmax(0,1.15fr)] lg:items-stretch">
          <SpringReflow className="config-workspace-primary app-stack-section min-w-0" layoutDependency={configType}>
            <Card smoothCorners padding="none" className="config-auto-update-card">
              <CardHeader
                title="自动更新"
                actions={<Switch checked={autoUpdate.enabled} onChange={v => handleAutoUpdateChange('enabled', v)} label="启用自动更新" />}
              />
              <CardContent className="config-card-scroll app-single-screen-scroll app-scroll-stable app-stack-card">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="icon-well flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--app-radius-md)] brand-text"><Clock3 size={18} aria-hidden="true" /></span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-primary"><CjkText>定时检查与更新</CjkText></h3>
                    <p className="mt-1 text-xs leading-5 text-tertiary">每天按设定时间更新所选组件</p>
                  </div>
                </div>

                <SpringPresence show={autoUpdate.enabled} preset="collapse">
                  <div className="grid gap-4 border-t border-[var(--app-border)] pt-4">
                    <Input type="text" label="更新时间" value={autoUpdate.time} onChange={v => handleAutoUpdateChange('time', v)} placeholder="HH:MM" className="max-w-48" />
                    <div className="flex min-h-11 flex-wrap items-center gap-x-5 gap-y-2">
                      <Checkbox checked={autoUpdate.updateCore} onChange={v => handleAutoUpdateChange('updateCore', v)} label="更新 MaaCore" />
                      <Checkbox checked={autoUpdate.updateCli} onChange={v => handleAutoUpdateChange('updateCli', v)} label="更新 MAA CLI" />
                    </div>
                  </div>
                </SpringPresence>

                <SpringPresence show={Boolean(autoUpdateFeedback)} preset="collapse">
                  {autoUpdateFeedback && <FeedbackBanner feedback={autoUpdateFeedback} />}
                </SpringPresence>

                <div className="mt-auto flex flex-wrap items-center justify-between gap-4 border-t border-[var(--app-border)] pt-4">
                  <p className="text-xs text-tertiary">{autoUpdateDirty ? '有尚未保存的更改' : '设置会在保存后生效'}</p>
                  <Button type="button" variant="outline" size="sm" loading={autoUpdateSaving} loadingText="保存中" disabled={!autoUpdateDirty || autoUpdateSaving} onClick={() => void saveAutoUpdateConfig(autoUpdate)} icon={<Save size={16} aria-hidden="true" />}>保存自动更新</Button>
                </div>
              </CardContent>
            </Card>
          </SpringReflow>

          <SpringReflow className="config-workspace-secondary app-stack-section min-w-0" layoutDependency={configType}>
            <Card smoothCorners padding="none" className="config-update-card">
              <CardHeader title="组件更新" />
              <CardContent className="config-card-scroll app-single-screen-scroll app-scroll-stable app-stack-card">
                <div className="config-update-components grid">
                  <SpringCard as="section" className="surface-soft flex min-w-0 flex-col rounded-[var(--app-radius-lg)] p-[var(--app-space-panel)]">
                    <div className="flex min-h-7 flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-primary">MaaCore</h3>
                      <Skeleton
                        name="config-core-version"
                        loading={!versionInfo}
                        className="inline-flex min-h-6 items-center"
                        fixture={(
                          <span className="inline-flex items-center gap-2">
                            <span className="text-sm tabular-nums brand-text">v5.14.0</span>
                            <span className="status-success rounded-[var(--app-radius-pill)] px-2 py-1 text-xs">正式版</span>
                          </span>
                        )}
                      >
                        {versionInfo ? (
                          <span className="inline-flex items-center gap-2">
                            <span className="text-sm tabular-nums brand-text">{versionInfo.core}</span>
                            <span className={`rounded-[var(--app-radius-pill)] px-2 py-1 text-xs ${coreIsBeta ? 'status-warning' : 'status-success'}`}>
                              {coreIsBeta ? '测试版' : '正式版'}
                            </span>
                          </span>
                        ) : null}
                      </Skeleton>
                    </div>
                    <p className="mt-1 text-xs leading-5 text-secondary">核心组件与游戏资源</p>
                    <div className="mt-3 flex min-h-7 flex-wrap items-center gap-2 text-xs">
                      <Skeleton
                        name="config-resource-status"
                        loading={!versionInfo}
                        className="inline-flex min-h-6 items-center"
                        fixture={(
                          <span className="inline-flex flex-wrap items-center gap-2">
                            <span className="tabular-nums text-tertiary">资源更新：2026/12/10 04:00:00</span>
                            <span className="status-success rounded-[var(--app-radius-pill)] px-2 py-1 font-medium">资源正常</span>
                          </span>
                        )}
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
                        ) : null}
                      </Skeleton>
                    </div>
                    <SpringPresence show={Boolean(versionInfo?.resource && versionInfo.resource.status !== 'current')} preset="collapse">
                      {versionInfo?.resource && versionInfo.resource.status !== 'current' && (
                        <p className="mt-2 text-xs leading-5 text-[var(--app-warning-text)]">{versionInfo.resource.message}</p>
                      )}
                    </SpringPresence>
                    <div className="config-update-actions mt-auto grid gap-2 pt-4">
                      <Button onClick={handleUpdateCore} disabled={updateBusy} loading={updating.core} loadingText="更新中" variant="primary" className="w-full" icon={<Download size={16} aria-hidden="true" />}>更新 MaaCore</Button>
                      <Button type="button" onClick={handleToggleCoreVersion} disabled={updateBusy} variant="secondary" className="w-full" icon={<RefreshCw size={16} aria-hidden="true" />}>{coreIsBeta ? '切换正式版' : '切换测试版'}</Button>
                      <Button onClick={handleHotUpdate} disabled={updateBusy} loading={hotUpdating} loadingText="同步中" variant="outline" className="col-span-full w-full" icon={<RefreshCw size={16} aria-hidden="true" />}>仅同步游戏资源</Button>
                    </div>
                  </SpringCard>

                  <SpringCard as="section" className="surface-soft flex min-w-0 flex-col rounded-[var(--app-radius-lg)] p-[var(--app-space-panel)]">
                    <div className="flex min-h-7 flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-primary">MAA CLI</h3>
                      <Skeleton
                        name="config-cli-version"
                        loading={!versionInfo}
                        className="inline-flex min-h-5 items-center"
                        fixture={<span className="min-w-[3.5rem] text-sm tabular-nums brand-text">v0.5.9</span>}
                      >
                        {versionInfo ? <span className="min-w-[3.5rem] text-sm tabular-nums brand-text">{versionInfo.cli}</span> : null}
                      </Skeleton>
                      <span className="status-success rounded-[var(--app-radius-pill)] px-2 py-1 text-xs">正式版</span>
                    </div>
                    <p className="mt-1 text-xs leading-5 text-secondary">命令行工具与任务运行入口</p>
                    <div className="mt-auto pt-4">
                      <Button onClick={handleUpdateCli} disabled={updateBusy} loading={updating.cli} loadingText="更新中" variant="primary" fullWidth icon={<Download size={16} aria-hidden="true" />}>更新 MAA CLI</Button>
                    </div>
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
          <SpringReflow className="config-workspace-primary app-stack-section min-w-0" layoutDependency={configType}>
            <div className="config-access-token"><AccessTokenSettings /></div>
            <DesktopSettings />
          </SpringReflow>

          <SpringReflow className="config-workspace-secondary app-stack-section min-w-0" layoutDependency={configType}>
            <Card smoothCorners padding="none" className="config-managed-card">
              <CardHeader
                title="MAA 托管配置"
                actions={<Button type="button" onClick={handleOpenConfigDir} variant="outline" size="sm" disabled={configDirStatus !== 'ready' || !configDir} icon={<FolderOpen size={16} aria-hidden="true" />}>打开目录</Button>}
              />
              <CardContent className="config-card-scroll app-single-screen-scroll app-scroll-stable app-stack-card">
                {MANAGED_SECTIONS.map(item => (
                  <SpringCard as="section" key={item.id} className="surface-soft flex items-start gap-4 rounded-[var(--app-radius-lg)] p-[var(--app-space-panel)]" aria-labelledby={item.id}>
                    <span className="icon-well flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--app-radius-md)] brand-text"><LockKeyhole size={18} aria-hidden="true" /></span>
                    <div className="min-w-0">
                      <h3 id={item.id} className="text-sm font-semibold text-primary"><CjkText>{item.title}</CjkText></h3>
                      <p className="mt-1 text-sm leading-6 text-secondary">{item.body}</p>
                    </div>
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
