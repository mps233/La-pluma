import { useCallback, useEffect, useState } from 'react'
import { KeyRound, Monitor, Power, ShieldCheck, Smartphone, Trash2, Users } from '@/icons'
import { Button, Card, CardContent, CardHeader, Input } from './common'
import { ConfirmDialog } from './common/Modal'
import SmoothCollapse from './common/SmoothCollapse'
import {
  getAuthSessions,
  revokeAuthSession,
  revokeOtherAuthSessions,
  updateAuthAccount,
} from '@/services/api'
import { useAuthStore, useSklandStore, useStatusStore } from '@/state'
import type { AuthSessionInfo } from '@/types/components'
import { formatDateTimeCompact } from '@/utils/format'
import { getErrorMessage } from '@/utils/errorMessage'

function isMobileDevice(device: string): boolean {
  return /iphone|ipad|android/i.test(device)
}

export default function AccountSecuritySettings() {
  const username = useAuthStore(s => s.username)
  const logout = useAuthStore(s => s.logout)
  const setUsername = useAuthStore(s => s.setUsername)
  const sklandStatus = useSklandStore(s => s.status)
  const setSklandModalOpen = useSklandStore(s => s.setAccountModalOpen)
  const setGlobalMessage = useStatusStore(s => s.setMessage)

  const [sessions, setSessions] = useState<AuthSessionInfo[]>([])
  const [loadingSessions, setLoadingSessions] = useState(true)
  const [showEditForm, setShowEditForm] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [nextUsername, setNextUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [revokingOthers, setRevokingOthers] = useState(false)
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true)
    try {
      const res = await getAuthSessions()
      if (res.success && res.data?.sessions) {
        setSessions(res.data.sessions)
      }
    } catch {
      // Keep current list on transient error
    } finally {
      setLoadingSessions(false)
    }
  }, [])

  useEffect(() => {
    void loadSessions()
  }, [loadSessions])

  const handleUpdateCredentials = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setFeedback(null)

    if (!currentPassword) {
      setFeedback({ type: 'error', text: '请先输入当前密码' })
      return
    }
    const trimmedUser = nextUsername.trim()
    if (!trimmedUser && !newPassword) {
      setFeedback({ type: 'error', text: '请填写新用户名或新密码' })
      return
    }
    if (trimmedUser && (trimmedUser.length < 2 || trimmedUser.length > 32 || /\s/.test(trimmedUser))) {
      setFeedback({ type: 'error', text: '用户名需要 2–32 位字符且不含空格' })
      return
    }
    if (newPassword) {
      if (newPassword.length < 6 || newPassword.length > 128) {
        setFeedback({ type: 'error', text: '新密码长度需要 6–128 位字符' })
        return
      }
      if (newPassword !== confirmPassword) {
        setFeedback({ type: 'error', text: '两次输入的新密码不一致' })
        return
      }
    }

    setSaving(true)
    try {
      const res = await updateAuthAccount({
        currentPassword,
        ...(trimmedUser ? { username: trimmedUser } : {}),
        ...(newPassword ? { newPassword } : {}),
      })
      if (!res.success) {
        setFeedback({ type: 'error', text: res.message || '账号更新失败' })
        return
      }
      if (res.data?.username) setUsername(res.data.username)
      setCurrentPassword('')
      setNextUsername('')
      setNewPassword('')
      setConfirmPassword('')
      setShowEditForm(false)
      setFeedback({
        type: 'success',
        text: newPassword ? '密码已更新，其他设备会话已自动注销。' : '用户名已更新。',
      })
      setGlobalMessage('项目账号信息已更新', 'success')
      void loadSessions()
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) || '账号更新失败' })
    } finally {
      setSaving(false)
    }
  }

  const handleRevokeSession = async (session: AuthSessionInfo) => {
    setRevokingId(session.id)
    setFeedback(null)
    try {
      const res = await revokeAuthSession(session.id)
      if (!res.success) {
        setFeedback({ type: 'error', text: res.message || '注销会话失败' })
        return
      }
      if (res.data?.revokedCurrent || session.current) {
        useSklandStore.getState().reset()
        await logout()
        return
      }
      setSessions(prev => prev.filter(item => item.id !== session.id))
      setFeedback({ type: 'success', text: '已注销该设备会话' })
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) || '注销会话失败' })
    } finally {
      setRevokingId(null)
    }
  }

  const handleRevokeOthers = async () => {
    setRevokingOthers(true)
    setFeedback(null)
    try {
      const res = await revokeOtherAuthSessions()
      if (!res.success) {
        setFeedback({ type: 'error', text: res.message || '操作失败' })
        return
      }
      setSessions(prev => prev.filter(item => item.current))
      setFeedback({ type: 'success', text: `已注销 ${res.data?.removed ?? 0} 个其他设备会话` })
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) || '操作失败' })
    } finally {
      setRevokingOthers(false)
    }
  }

  const handleLogout = async () => {
    setLogoutConfirmOpen(false)
    useSklandStore.getState().reset()
    await logout()
  }

  const boundSklandCount = sklandStatus?.accounts?.length ?? (sklandStatus?.configured ? 1 : 0)
  const otherSessionCount = sessions.filter(item => !item.current).length

  return (
    <>
      <Card smoothCorners padding="none">
        <CardHeader
          title="账号与安全"
          actions={
            <span className="status-success min-w-[4.5rem] rounded-[var(--app-radius-pill)] px-2 py-1 text-center text-xs">
              已登录
            </span>
          }
        />
        <CardContent className="space-y-4">
          <div className="surface-soft flex flex-wrap items-center justify-between gap-3 rounded-[var(--app-radius-lg)] p-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="icon-well brand-text flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--app-radius-md)]">
                <ShieldCheck size={18} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-primary">
                  {username || '管理员'}
                </div>
                <div className="mt-0.5 text-xs text-tertiary">
                  项目登录账号 · 已绑定 {boundSklandCount} 个森空岛账号
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setSklandModalOpen(true)}
                icon={<Users size={14} aria-hidden="true" />}
              >
                森空岛账号 ({boundSklandCount})
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowEditForm(v => !v)
                  setFeedback(null)
                }}
                icon={<KeyRound size={14} aria-hidden="true" />}
              >
                {showEditForm ? '收起' : '修改密码'}
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => setLogoutConfirmOpen(true)}
                icon={<Power size={14} aria-hidden="true" />}
              >
                退出登录
              </Button>
            </div>
          </div>

          <SmoothCollapse open={showEditForm}>
            {showEditForm && (
              <form
                className="space-y-3 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] p-3.5"
                onSubmit={e => void handleUpdateCredentials(e)}
              >
                <Input
                  label="当前密码"
                  name="current-password"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={setCurrentPassword}
                  placeholder="输入当前登录密码以验证身份"
                  disabled={saving}
                />
                <Input
                  label="新用户名（可选）"
                  name="new-username"
                  type="text"
                  autoComplete="username"
                  value={nextUsername}
                  onChange={setNextUsername}
                  placeholder={username ? `当前：${username}（留空不变）` : '留空保持不变'}
                  disabled={saving}
                />
                <Input
                  label="新密码（可选）"
                  name="new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={setNewPassword}
                  placeholder="6–128 位字符，留空则不修改密码"
                  disabled={saving}
                />
                {newPassword && (
                  <Input
                    label="确认新密码"
                    name="confirm-new-password"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={setConfirmPassword}
                    placeholder="请再次输入新密码"
                    disabled={saving}
                  />
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button type="submit" variant="primary" size="sm" loading={saving} loadingText="保存中">
                    保存修改
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setShowEditForm(false)} disabled={saving}>
                    取消
                  </Button>
                </div>
              </form>
            )}
          </SmoothCollapse>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-secondary">
                活跃登录设备（{sessions.length}）
              </span>
              {otherSessionCount > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  loading={revokingOthers}
                  loadingText="注销中"
                  onClick={() => void handleRevokeOthers()}
                >
                  注销其他设备
                </Button>
              )}
            </div>

            {loadingSessions && sessions.length === 0 ? (
              <div className="surface-soft rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs text-tertiary">
                正在读取会话列表…
              </div>
            ) : sessions.length === 0 ? (
              <div className="surface-soft rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs text-tertiary">
                当前未记录浏览器会话
              </div>
            ) : (
              <div className="space-y-1.5">
                {sessions.map(session => {
                  const Icon = isMobileDevice(session.device) ? Smartphone : Monitor
                  return (
                    <div
                      key={session.id}
                      className="surface-soft flex items-center justify-between gap-3 rounded-[var(--app-radius-md)] px-3 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Icon size={15} className="shrink-0 text-secondary" aria-hidden="true" />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-primary">{session.device}</span>
                            {session.current && (
                              <span className="brand-chip rounded-[var(--app-radius-pill)] px-1.5 py-0.5 text-[10px] font-semibold">
                                当前设备
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] tabular-nums text-tertiary">
                            {session.remoteAddr ? `${session.remoteAddr} · ` : ''}
                            活跃于 {formatDateTimeCompact(session.lastUsedAt)}
                          </div>
                        </div>
                      </div>
                      {!session.current && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`注销 ${session.device}`}
                          loading={revokingId === session.id}
                          onClick={() => void handleRevokeSession(session)}
                          icon={<Trash2 size={14} aria-hidden="true" />}
                        >
                          注销
                        </Button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {feedback && (
            <p
              className={`rounded-[var(--app-radius-md)] px-3 py-2 text-xs leading-5 ${feedback.type === 'success' ? 'status-success' : 'status-danger'}`}
              role={feedback.type === 'error' ? 'alert' : 'status'}
              aria-live="polite"
            >
              {feedback.text}
            </p>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        isOpen={logoutConfirmOpen}
        onClose={() => setLogoutConfirmOpen(false)}
        onConfirm={() => void handleLogout()}
        title="退出 La Pluma"
        message="将退出当前设备的项目登录状态并返回登录页；已绑定的森空岛账号和本地配置均会保留。"
        confirmText="退出登录"
        variant="danger"
      />
    </>
  )
}
