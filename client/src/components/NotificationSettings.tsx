import { useCallback, useEffect, useRef, useState } from 'react'
import { getErrorMessageOr } from '../utils/errorMessage'
import { Bell, Save, Send } from '@/icons'
import { cloneNotificationConfig, maaApi, notificationsApi, type NotificationConfig, type TelegramConfig, type WebhookConfig } from '@/services/api'
import { CjkText, Button, Input, Switch } from './common'
import SmoothCollapse from './common/SmoothCollapse'
import { SpringReflow } from '@/components/motion'

export default function NotificationSettings() {
  const [config, setConfig] = useState<NotificationConfig>(() => cloneNotificationConfig())
  const [loading, setLoading] = useState(true)
  const [testingChannel, setTestingChannel] = useState<'telegram' | 'webhook' | null>(null)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const mountedRef = useRef(false)
  const actRevRef = useRef(0), draftRevRef = useRef(0), commitRevRef = useRef(0)
  const saveAbortRef = useRef<AbortController | null>(null)
  const testAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const rev = ++actRevRef.current
    mountedRef.current = true
    setSaving(false); setTestingChannel(null)
    return () => {
      if (actRevRef.current === rev) actRevRef.current += 1
      mountedRef.current = false
      testAbortRef.current?.abort()
    }
  }, [])

  const loadConfig = useCallback(async (force = false) => {
    const rev = actRevRef.current
    setLoading(true); setLoadError(null)
    if (force) setNotice(null)
    try {
      const res = await notificationsApi.getConfig(force)
      if (!res.success) throw new Error(maaApi.getErrorMessage(res, '加载通知配置失败'))
      if (mountedRef.current && rev === actRevRef.current && draftRevRef.current === commitRevRef.current) {
        setConfig(cloneNotificationConfig(res.data))
      }
    } catch (e) {
      if (mountedRef.current && rev === actRevRef.current) setLoadError(getErrorMessageOr(e, '加载通知配置失败'))
    } finally {
      if (mountedRef.current && rev === actRevRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => { void loadConfig() }, [loadConfig])

  const updateConfig = (updater: (cur: NotificationConfig) => NotificationConfig) => { draftRevRef.current += 1; setNotice(null); setConfig(updater) }
  const updateTelegram = (patch: Partial<TelegramConfig>) => updateConfig(c => ({ ...c, channels: { ...c.channels, telegram: { ...c.channels.telegram, ...patch } } }))
  const updateWebhook = (patch: Partial<WebhookConfig>) => updateConfig(c => ({ ...c, channels: { ...c.channels, webhook: { ...c.channels.webhook, ...patch } } }))

  const saveConfig = async () => {
    const ctrl = new AbortController(), snap = cloneNotificationConfig(config), rev = draftRevRef.current
    saveAbortRef.current?.abort(); saveAbortRef.current = ctrl
    setSaving(true); setNotice(null)
    try {
      const data = await notificationsApi.saveConfig(snap, ctrl.signal)
      if (ctrl.signal.aborted || saveAbortRef.current !== ctrl) return
      if (data.success) { commitRevRef.current = rev; if (mountedRef.current) setNotice({ type: 'success', text: data.message || '通知配置已保存' }) }
      else if (mountedRef.current) setNotice({ type: 'error', text: maaApi.getErrorMessage(data, '通知配置保存失败') })
    } catch (e) {
      if (!ctrl.signal.aborted && saveAbortRef.current === ctrl && mountedRef.current) setNotice({ type: 'error', text: getErrorMessageOr(e, '通知配置保存失败') })
    } finally {
      if (saveAbortRef.current === ctrl) { saveAbortRef.current = null; if (mountedRef.current) setSaving(false) }
    }
  }

  const testChannel = async (channel: 'telegram' | 'webhook') => {
    const ctrl = new AbortController()
    const snap = channel === 'telegram' ? { ...config.channels.telegram } : { ...config.channels.webhook }
    testAbortRef.current?.abort(); testAbortRef.current = ctrl
    setTestingChannel(channel); setNotice(null)
    try {
      const data = await notificationsApi.testChannel(channel, snap, ctrl.signal)
      if (ctrl.signal.aborted || !mountedRef.current || testAbortRef.current !== ctrl) return
      setNotice(data.success ? { type: 'success', text: data.message || '测试通知已发送' } : { type: 'error', text: maaApi.getErrorMessage(data, '测试通知失败') })
    } catch (e) {
      if (!ctrl.signal.aborted && mountedRef.current && testAbortRef.current === ctrl) setNotice({ type: 'error', text: getErrorMessageOr(e, '测试通知失败') })
    } finally {
      if (testAbortRef.current === ctrl) { testAbortRef.current = null; if (mountedRef.current) setTestingChannel(null) }
    }
  }

  const telegram = config.channels.telegram
  const webhook = config.channels.webhook
  const testing = testingChannel !== null
  const locked = loading || saving || Boolean(loadError)
  const canTestTelegram = telegram.enabled && Boolean(telegram.botToken.trim() && telegram.chatId.trim())
  const canTestWebhook = webhook.enabled && Boolean(webhook.url.trim())
  const primaryTestChannel: 'telegram' | 'webhook' = canTestTelegram ? 'telegram' : 'webhook'
  const canPrimaryTest = canTestTelegram || canTestWebhook

  return (
    <section className="automation-notification-panel">
      <div className="automation-notification-heading">
        <h4><Bell size={16} strokeWidth={1.8} aria-hidden="true" /><span><CjkText>通知</CjkText></span></h4>
        <Switch checked={config.enabled} onChange={enabled => updateConfig(c => ({ ...c, enabled }))} disabled={locked} label="任务通知" className="automation-section-switch" />
      </div>

      <div className="automation-notification-scroll app-single-screen-scroll">
        <SmoothCollapse open={Boolean(loadError)}>
          {loadError && (
            <div className="automation-notification-notice is-error flex min-h-11 flex-wrap items-center justify-between gap-2" role="alert">
              <span>{loadError}</span>
              <button type="button" className="min-h-11 rounded-lg px-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-focus-ring)]" onClick={() => void loadConfig(true)} disabled={loading}>重新加载</button>
            </div>
          )}
        </SmoothCollapse>
        <SmoothCollapse open={Boolean(notice && !loadError)}>
          {notice && !loadError && <div className={`automation-notification-notice is-${notice.type}`} role={notice.type === 'error' ? 'alert' : 'status'}>{notice.text}</div>}
        </SmoothCollapse>

        <SpringReflow className="automation-notification-channel">
          <div className="automation-notification-channel-heading">
            <strong>Telegram</strong>
            <Switch checked={telegram.enabled} onChange={enabled => updateTelegram({ enabled })} disabled={locked} label="Telegram 通知" className="automation-section-switch" />
          </div>

          <SmoothCollapse open={telegram.enabled}>
            {telegram.enabled && (
              <div className="automation-notification-details pt-1">
                {([['Bot Token', 'botToken', 'Telegram Bot Token', '清空 Bot Token'], ['Chat ID', 'chatId', 'Telegram Chat ID', '清空 Chat ID']] as const).map(([label, key, placeholder, clearLabel]) => (
                  <Input
                    key={key} label={label} type="text" value={telegram[key]} onChange={next => updateTelegram({ [key]: next })}
                    placeholder={placeholder} clearLabel={clearLabel} disabled={locked}
                    autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} className="automation-notification-field"
                  />
                ))}
              </div>
            )}
          </SmoothCollapse>

          <div className="automation-notification-channel-heading mt-3 border-t border-[var(--app-border)] pt-3">
            <strong>Webhook</strong>
            <Switch checked={webhook.enabled} onChange={enabled => updateWebhook({ enabled })} disabled={locked} label="Webhook 通知" className="automation-section-switch" />
          </div>

          <SmoothCollapse open={webhook.enabled}>
            {webhook.enabled && (
              <div className="automation-notification-details pt-1">
                {([
                  ['Webhook URL', 'url', 'https://...', '清空 Webhook URL'],
                  ['标头', 'header', 'Authorization: Bearer ...（可选）', '清空标头'],
                  ['密钥', 'secret', 'HMAC 签名密钥 / Token（可选）', '清空密钥'],
                ] as const).map(([label, key, placeholder, clearLabel]) => (
                  <Input
                    key={key} label={label} type="text" value={webhook[key]} onChange={next => updateWebhook({ [key]: next })}
                    placeholder={placeholder} clearLabel={clearLabel} disabled={locked}
                    autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} className="automation-notification-field"
                  />
                ))}
                {canTestTelegram && canTestWebhook && (
                  <Button variant="secondary" icon={<Send size={14} aria-hidden="true" />} onClick={() => void testChannel('webhook')} disabled={locked || testing} loading={testingChannel === 'webhook'} loadingText="发送中">测试 Webhook</Button>
                )}
              </div>
            )}
          </SmoothCollapse>

          <div className="automation-notification-buttons">
            <Button variant="secondary" icon={<Send size={14} aria-hidden="true" />} onClick={() => void testChannel(primaryTestChannel)} disabled={locked || testing || !canPrimaryTest} loading={loading || testingChannel === primaryTestChannel} loadingText={loading ? '加载中' : '发送中'}>测试</Button>
            <Button variant="primary" icon={<Save size={14} aria-hidden="true" />} onClick={saveConfig} disabled={locked || testing} loading={loading || saving} loadingText={loading ? '加载中' : '保存中'}>保存</Button>
          </div>
        </SpringReflow>
      </div>
    </section>
  )
}
