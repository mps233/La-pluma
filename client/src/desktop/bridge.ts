export interface DesktopAppInfo {
  name: string
  version: string
  platform: string
  userData: string
}

export interface UpdateProgress {
  phase: 'idle' | 'downloading' | 'verifying' | 'extracting' | 'installing' | 'restarting' | 'error'
  downloaded?: number
  total?: number
  percent?: number
  message?: string
}

export interface UpdateInstallResult {
  mode: 'restarting' | 'opened_installer'
  path?: string
  message: string
}

interface MyGoRuntime {
  call: (method: string, ...args: unknown[]) => Promise<unknown>
}

declare global {
  interface Window {
    mygo?: MyGoRuntime
  }
}

export function isDesktopRuntime(): boolean {
  if (typeof window === 'undefined') return false
  return (window as Window & { __LA_PLUMA_DESKTOP__?: boolean }).__LA_PLUMA_DESKTOP__ === true
}

async function desktopCall<T>(method: string, ...args: unknown[]): Promise<T> {
  const runtime = window.mygo
  if (!runtime?.call) throw new Error('桌面桥不可用')
  return runtime.call(method, ...args) as Promise<T>
}

export type DesktopThemeMode = 'light' | 'dark' | 'system'

export const desktopBridge = {
  appInfo: () => desktopCall<DesktopAppInfo>('DesktopBridge.AppInfo'),
  chooseExecutable: (kind: 'adb') => desktopCall<string>('DesktopBridge.ChooseExecutable', kind),
  setExecutable: (kind: 'adb', path: string) => desktopCall<void>('DesktopBridge.SetExecutable', kind, path),
  openDataDir: () => desktopCall<void>('DesktopBridge.OpenDataDir'),
  openLogs: () => desktopCall<void>('DesktopBridge.OpenLogs'),
  notify: (title: string, body: string) => desktopCall<void>('DesktopBridge.Notify', title, body),
  getAutostart: () => desktopCall<boolean>('DesktopBridge.GetAutostart'),
  setAutostart: (enabled: boolean) => desktopCall<void>('DesktopBridge.SetAutostart', enabled),
  openExternal: (url: string) => desktopCall<void>('DesktopBridge.OpenExternal', url),
  setWindowTheme: (mode: DesktopThemeMode) => desktopCall<boolean>('DesktopBridge.SetWindowTheme', mode),
  downloadAndOpenUpdate: (downloadUrl: string, assetName: string, checksumsUrl: string) =>
    desktopCall<string>('DesktopBridge.DownloadAndOpenUpdate', downloadUrl, assetName, checksumsUrl),
  installAndRestartUpdate: (downloadUrl: string, assetName: string, checksumsUrl: string) =>
    desktopCall<UpdateInstallResult>('DesktopBridge.InstallAndRestartUpdate', downloadUrl, assetName, checksumsUrl),
  getUpdateProgress: () => desktopCall<UpdateProgress>('DesktopBridge.GetUpdateProgress'),
}