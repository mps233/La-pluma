import { useEffect, useState } from 'react'
import { Copy, KeyRound } from '@/icons'
import { Button, Card, CardContent, CardHeader, Input } from './common'
import { SpringPresence } from '@/components/motion'
import { desktopBridge, isDesktopRuntime } from '@/desktop/bridge'
import { TOKEN_CHANGED_EVENT, clearAccessToken, readAccessToken, writeAccessToken } from '@/utils/accessToken'

const DESKTOP_TOKEN_RE = /^[!-~]{6,128}$/

export default function AccessTokenSettings() {
  const desktop = isDesktopRuntime()
  const [value, setValue] = useState('')
  const [saved, setSaved] = useState(false)
  const [message, setMessage] = useState('')
  const [desktopSource, setDesktopSource] = useState<'env' | 'settings' | null>(null)
  const [desktopLoading, setDesktopLoading] = useState(desktop)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const sync = () => { const t = readAccessToken(); setValue(t); setSaved(Boolean(t)) }
    sync()
    window.addEventListener(TOKEN_CHANGED_EVENT, sync)
    return () => window.removeEventListener(TOKEN_CHANGED_EVENT, sync)
  }, [])

  useEffect(() => {
    if (!desktop) return
    let cancelled = false
    desktopBridge.getAccessToken()
      .then(info => { if (!cancelled) { setValue(info.token); setSaved(Boolean(info.token)); setDesktopSource(info.source); setDesktopLoading(false) } })
      .catch(e => { if (!cancelled) { setMessage(e instanceof Error ? e.message : '读取访问令牌失败'); setDesktopLoading(false) } })
    return () => { cancelled = true }
  }, [desktop])

  const desktopLocked = desktopSource === 'env'

  const handleSubmit = async () => {
    if (desktop) {
      if (desktopLoading || desktopLocked || saving || !value.trim()) return
      const token = value.trim().replace(/^Bearer\s+/i, '').trim()
      if (!DESKTOP_TOKEN_RE.test(token)) { setMessage('访问令牌需要 6–128 个可见 ASCII 字符，且不能包含空格'); return }
      setSaving(true); setMessage('')
      try {
        const savedToken = await desktopBridge.setAccessToken(token)
        writeAccessToken(savedToken); setValue(savedToken); setSaved(true)
        setMessage('令牌已更新，当前页面已切换；手机或其他浏览器请重新输入新令牌。')
      } catch (e) { setMessage(e instanceof Error ? e.message : '保存访问令牌失败') } finally { setSaving(false) }
      return
    }
    if (!value.trim()) { setMessage('请输入访问令牌'); return }
    const token = writeAccessToken(value)
    if (!token) { setMessage('访问令牌格式无效'); return }
    setSaved(true); setMessage('令牌已保存，新的请求会自动使用该令牌。')
  }

  const copyToken = async () => {
    try { await navigator.clipboard.writeText(value); setMessage('令牌已复制') }
    catch { setMessage('复制失败，请手动选择输入框内容') }
  }

  const clearToken = () => {
    clearAccessToken(); setValue(''); setSaved(false); setMessage('令牌已清除。需要时请重新输入。')
  }

  const badge = desktop ? (desktopLoading ? '读取中' : desktopLocked ? '环境变量' : saved ? '已设置' : '未设置') : (saved ? '已设置' : '未设置')

  return (
    <Card smoothCorners padding="none">
      <CardHeader
        title="访问令牌"
        actions={<span className={`min-w-[4.5rem] rounded-[var(--app-radius-pill)] px-2 py-1 text-center text-xs ${saved ? 'status-success' : 'text-tertiary'}`}>{badge}</span>}
      />
      <CardContent className="space-y-4">
        <p className="text-sm text-secondary">
          {desktop ? '桌面端和服务端共用此令牌。修改后当前窗口会自动切换，手机 PWA 或其他浏览器需要使用新令牌。' : '手机 PWA 或远程访问要求令牌时，在这里输入一次即可。令牌只保存在当前浏览器。'}
        </p>
        <SpringPresence show={desktop && desktopLocked} preset="collapse">
          <p className="text-sm text-secondary">访问令牌由环境变量 LA_PLUMA_TOKEN 设置，应用内修改不会生效。</p>
        </SpringPresence>
        <form className="space-y-4" autoComplete="off" onSubmit={e => { e.preventDefault(); void handleSubmit() }}>
          <Input
            label="访问令牌" name="la-pluma-access-token" type="password"
            autoComplete="new-password" autoCorrect="off" autoCapitalize="none" spellCheck={false}
            data-1p-ignore="" data-lpignore="true" data-form-type="other"
            value={value} onChange={next => { setValue(next); setMessage('') }}
            placeholder={desktop ? '6–128 个可见 ASCII 字符' : '请输入访问令牌'}
            hint={desktop ? '只能使用可见 ASCII 字符，不能包含空格。保存后立即生效。' : '保存后令牌会用于 API 与实时预览连接。'}
            disabled={desktop && (desktopLoading || desktopLocked)}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={(desktop && (desktopLoading || desktopLocked || saving)) || !value.trim()} loading={desktop && saving} loadingText="保存中" icon={<KeyRound size={16} aria-hidden="true" />}>保存令牌</Button>
            {desktop
              ? <Button variant="ghost" onClick={() => void copyToken()} disabled={!value} icon={<Copy size={16} aria-hidden="true" />}>复制令牌</Button>
              : <Button variant="ghost" onClick={clearToken} disabled={!saved && !value}>清除令牌</Button>}
          </div>
        </form>
        <p className="min-h-5 text-xs leading-5 text-secondary" role="status" aria-live="polite">{message || '\u00A0'}</p>
      </CardContent>
    </Card>
  )
}
