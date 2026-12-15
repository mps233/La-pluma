import { useCallback, useEffect, useMemo, useState } from 'react'
import { GlassSegmented } from '@/components/glass'
import {
  Check,
  Clock3,
  Copy,
  Crown,
  KeyRound,
  LockKeyhole,
  Monitor,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
} from '@/icons'
import { Button, Card, CardContent, CardHeader, Input, Select } from './common'
import { ConfirmDialog } from './common/Modal'
import SmoothCollapse from './common/SmoothCollapse'
import PasswordInput from './PasswordInput'
import {
  changeAuthPassword,
  createAuthToken,
  createAuthUser,
  deleteAuthUser,
  getAuthAuditLogs,
  getAuthSessions,
  getAuthTokens,
  getAuthUsers,
  revokeAuthSession,
  revokeAuthToken,
  revokeOtherAuthSessions,
  updateAuthProfile,
  updateAuthUser,
} from '@/services/api'
import { useAuthStore, useSklandStore, useStatusStore } from '@/state'
import type {
  AuthAuditEvent,
  AuthPATInfo,
  AuthRole,
  AuthSessionInfo,
  AuthUser,
} from '@/types/components'
import { formatDateTimeCompact } from '@/utils/format'
import { getErrorMessage } from '@/utils/errorMessage'

type SecurityTab = 'profile' | 'sessions' | 'tokens' | 'members'

const AUDIT_ACTION_LABELS: Record<string, string> = {
  setup: '初始化管理员',
  login: '账号登录',
  logout: '退出登录',
  profile_update: '更新个人资料',
  password_change: '修改登录密码',
  password_reset: '重置成员密码',
  session_revoke: '注销设备会话',
  token_create: '创建 API 密钥',
  token_revoke: '吊销 API 密钥',
  user_create: '创建成员账号',
  user_update: '更新成员权限/状态',
  user_delete: '删除成员账号',
}

const PAT_EXPIRY_OPTIONS = [
  { value: '30', label: '30 天' },
  { value: '90', label: '90 天' },
  { value: '365', label: '365 天' },
  { value: '0', label: '永不过期' },
]

const ROLE_OPTIONS = [
  { value: 'member', label: '普通成员' },
  { value: 'admin', label: '管理员' },
]

function isMobileDevice(device: string): boolean {
  return /iphone|ipad|android/i.test(device)
}

export default function AccountSecuritySettings() {
  const user = useAuthStore(s => s.user)
  const logout = useAuthStore(s => s.logout)
  const setUser = useAuthStore(s => s.setUser)
  const sklandStatus = useSklandStore(s => s.status)
  const setSklandModalOpen = useSklandStore(s => s.setAccountModalOpen)
  const setGlobalMessage = useStatusStore(s => s.setMessage)

  const isAdmin = user?.role === 'admin'
  const tabs = useMemo<Array<{ id: SecurityTab; label: string }>>(() => {
    const list: Array<{ id: SecurityTab; label: string }> = [
      { id: 'profile', label: '资料与密码' },
      { id: 'sessions', label: '会话与审计' },
      { id: 'tokens', label: 'API 密钥' },
    ]
    if (isAdmin) list.push({ id: 'members', label: '成员管理' })
    return list
  }, [isAdmin])

  const [activeTab, setActiveTab] = useState<SecurityTab>('profile')
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false)

  // Profile & password state
  const [displayName, setDisplayName] = useState(user?.displayName || '')
  const [nextUsername, setNextUsername] = useState(user?.username || '')
  const [savingProfile, setSavingProfile] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [savingPassword, setSavingPassword] = useState(false)

  // Sessions & audit state
  const [sessions, setSessions] = useState<AuthSessionInfo[]>([])
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [revokingOthers, setRevokingOthers] = useState(false)
  const [auditEvents, setAuditEvents] = useState<AuthAuditEvent[]>([])
  const [loadingAudit, setLoadingAudit] = useState(false)

  // PAT state
  const [tokens, setTokens] = useState<AuthPATInfo[]>([])
  const [loadingTokens, setLoadingTokens] = useState(false)
  const [newTokenName, setNewTokenName] = useState('')
  const [newTokenExpiry, setNewTokenExpiry] = useState('90')
  const [creatingToken, setCreatingToken] = useState(false)
  const [issuedToken, setIssuedToken] = useState<{ name: string; token: string } | null>(null)
  const [copiedToken, setCopiedToken] = useState(false)
  const [revokingTokenId, setRevokingTokenId] = useState<string | null>(null)

  // Members state (admin only)
  const [members, setMembers] = useState<AuthUser[]>([])
  const [loadingMembers, setLoadingMembers] = useState(false)
  const [showCreateMember, setShowCreateMember] = useState(false)
  const [memberUsername, setMemberUsername] = useState('')
  const [memberDisplayName, setMemberDisplayName] = useState('')
  const [memberPassword, setMemberPassword] = useState('')
  const [memberRole, setMemberRole] = useState<AuthRole>('member')
  const [creatingMember, setCreatingMember] = useState(false)
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null)
  const [resetTargetId, setResetTargetId] = useState<string | null>(null)
  const [resetPasswordValue, setResetPasswordValue] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<AuthUser | null>(null)

  useEffect(() => {
    setDisplayName(user?.displayName || '')
    setNextUsername(user?.username || '')
  }, [user?.displayName, user?.username])

  const loadSessionsAndAudit = useCallback(async () => {
    setLoadingSessions(true)
    setLoadingAudit(true)
    try {
      const [sessRes, auditRes] = await Promise.all([
        getAuthSessions(),
        getAuthAuditLogs(30),
      ])
      if (sessRes.success && sessRes.data?.sessions) setSessions(sessRes.data.sessions)
      if (auditRes.success && auditRes.data?.events) setAuditEvents(auditRes.data.events)
    } catch {
      // Keep current list on transient errors
    } finally {
      setLoadingSessions(false)
      setLoadingAudit(false)
    }
  }, [])

  const loadTokens = useCallback(async () => {
    setLoadingTokens(true)
    try {
      const res = await getAuthTokens()
      if (res.success && res.data?.tokens) setTokens(res.data.tokens)
    } catch {
      // Keep current list on transient errors
    } finally {
      setLoadingTokens(false)
    }
  }, [])

  const loadMembers = useCallback(async () => {
    if (!isAdmin) return
    setLoadingMembers(true)
    try {
      const res = await getAuthUsers()
      if (res.success && res.data?.users) setMembers(res.data.users)
    } catch {
      // Keep current list on transient errors
    } finally {
      setLoadingMembers(false)
    }
  }, [isAdmin])

  useEffect(() => {
    if (activeTab === 'sessions') void loadSessionsAndAudit()
    else if (activeTab === 'tokens') void loadTokens()
    else if (activeTab === 'members' && isAdmin) void loadMembers()
  }, [activeTab, isAdmin, loadMembers, loadSessionsAndAudit, loadTokens])

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingProfile) return
    setFeedback(null)

    const trimmedUser = nextUsername.trim()
    const trimmedDisplay = displayName.trim()
    if (trimmedUser.length < 2 || trimmedUser.length > 32 || /\s/.test(trimmedUser)) {
      setFeedback({ type: 'error', text: '用户名需要 2–32 位字符且不含空格' })
      return
    }
    if (!trimmedDisplay || trimmedDisplay.length > 48) {
      setFeedback({ type: 'error', text: '昵称不能为空且不超过 48 位字符' })
      return
    }

    setSavingProfile(true)
    try {
      const res = await updateAuthProfile({
        username: trimmedUser,
        displayName: trimmedDisplay,
      })
      if (!res.success || !res.data?.user) {
        setFeedback({ type: 'error', text: res.message || '个人资料更新失败' })
        return
      }
      setUser(res.data.user)
      setFeedback({ type: 'success', text: '个人资料已更新。' })
      setGlobalMessage('个人资料已更新', 'success')
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) || '个人资料更新失败' })
    } finally {
      setSavingProfile(false)
    }
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingPassword) return
    setFeedback(null)

    if (!currentPassword) {
      setFeedback({ type: 'error', text: '请输入当前密码' })
      return
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      setFeedback({ type: 'error', text: '新密码长度需要 6–128 位字符' })
      return
    }
    if (newPassword !== confirmPassword) {
      setFeedback({ type: 'error', text: '两次输入的新密码不一致' })
      return
    }

    setSavingPassword(true)
    try {
      const res = await changeAuthPassword({ currentPassword, newPassword })
      if (!res.success) {
        setFeedback({ type: 'error', text: res.message || '密码修改失败' })
        return
      }
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setFeedback({ type: 'success', text: '密码已更新，其他设备会话已自动注销。' })
      setGlobalMessage('登录密码已更新', 'success')
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) || '密码修改失败' })
    } finally {
      setSavingPassword(false)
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
      setFeedback({ type: 'success', text: '已注销该设备会话。' })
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
      setFeedback({ type: 'success', text: `已注销 ${res.data?.removed ?? 0} 个其他设备会话。` })
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) || '操作失败' })
    } finally {
      setRevokingOthers(false)
    }
  }

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault()
    if (creatingToken) return
    setFeedback(null)

    const trimmedName = newTokenName.trim()
    if (!trimmedName) {
      setFeedback({ type: 'error', text: '请为 API 密钥填写名称（如 CI / 快捷指令）' })
      return
    }
    const expiresInDays = Number.parseInt(newTokenExpiry, 10) || 0
    setCreatingToken(true)
    try {
      const res = await createAuthToken({ name: trimmedName, expiresInDays })
      if (!res.success || !res.data?.token) {
        setFeedback({ type: 'error', text: res.message || '创建密钥失败' })
        return
      }
      setIssuedToken({ name: res.data.info.name, token: res.data.token })
      setCopiedToken(false)
      setNewTokenName('')
      setTokens(prev => [res.data!.info, ...prev])
      setFeedback({ type: 'success', text: 'API 密钥已生成，请立即复制保存。' })
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) || '创建密钥失败' })
    } finally {
      setCreatingToken(false)
    }
  }

  const handleCopyIssuedToken = async () => {
    if (!issuedToken) return
    try {
      await navigator.clipboard?.writeText(issuedToken.token)
      setCopiedToken(true)
      setGlobalMessage('API 密钥已复制到剪贴板', 'success')
    } catch {
      setFeedback({ type: 'error', text: '无法自动复制，请手动选中上方密钥复制' })
    }
  }

  const handleRevokeToken = async (pat: AuthPATInfo) => {
    setRevokingTokenId(pat.id)
    setFeedback(null)
    try {
      const res = await revokeAuthToken(pat.id)
      if (!res.success) {
        setFeedback({ type: 'error', text: res.message || '吊销密钥失败' })
        return
      }
      setTokens(prev => prev.filter(item => item.id !== pat.id))
      setFeedback({ type: 'success', text: `已吊销密钥「${pat.name}」。` })
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) || '吊销密钥失败' })
    } finally {
      setRevokingTokenId(null)
    }
  }

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault()
    if (creatingMember) return
    setFeedback(null)

    const trimmedUser = memberUsername.trim()
    if (trimmedUser.length < 2 || trimmedUser.length > 32 || /\s/.test(trimmedUser)) {
      setFeedback({ type: 'error', text: '用户名需要 2–32 位字符且不含空格' })
      return
    }
    if (memberPassword.length < 6 || memberPassword.length > 128) {
      setFeedback({ type: 'error', text: '初始密码长度需要 6–128 位字符' })
      return
    }

    setCreatingMember(true)
    try {
      const res = await createAuthUser({
        username: trimmedUser,
        displayName: memberDisplayName.trim() || trimmedUser,
        password: memberPassword,
        role: memberRole,
      })
      if (!res.success || !res.data?.user) {
        setFeedback({ type: 'error', text: res.message || '创建成员失败' })
        return
      }
      setMembers(prev => [...prev, res.data!.user])
      setMemberUsername('')
      setMemberDisplayName('')
      setMemberPassword('')
      setMemberRole('member')
      setShowCreateMember(false)
      setFeedback({ type: 'success', text: `已创建成员「${res.data.user.displayName}」。` })
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) || '创建成员失败' })
    } finally {
      setCreatingMember(false)
    }
  }

  const handleUpdateMember = async (
    target: AuthUser,
    patch: { role?: AuthRole; disabled?: boolean; password?: string },
    successText: string,
  ) => {
    setBusyMemberId(target.id)
    setFeedback(null)
    try {
      const res = await updateAuthUser(target.id, patch)
      if (!res.success || !res.data?.user) {
        setFeedback({ type: 'error', text: res.message || '更新成员失败' })
        return
      }
      setMembers(prev => prev.map(item => (item.id === target.id ? res.data!.user : item)))
      if (target.id === user?.id) setUser(res.data.user)
      if (patch.password) {
        setResetTargetId(null)
        setResetPasswordValue('')
      }
      setFeedback({ type: 'success', text: successText })
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) || '更新成员失败' })
    } finally {
      setBusyMemberId(null)
    }
  }

  const handleDeleteMember = async () => {
    const target = deleteTarget
    setDeleteTarget(null)
    if (!target) return
    setBusyMemberId(target.id)
    setFeedback(null)
    try {
      const res = await deleteAuthUser(target.id)
      if (!res.success) {
        setFeedback({ type: 'error', text: res.message || '删除成员失败' })
        return
      }
      setMembers(prev => prev.filter(item => item.id !== target.id))
      setFeedback({ type: 'success', text: `已删除成员「${target.displayName}」。` })
    } catch (err) {
      setFeedback({ type: 'error', text: getErrorMessage(err) || '删除成员失败' })
    } finally {
      setBusyMemberId(null)
    }
  }

  const handleLogout = async () => {
    setLogoutConfirmOpen(false)
    useSklandStore.getState().reset()
    await logout()
  }

  const boundSklandCount = sklandStatus?.accounts?.length ?? (sklandStatus?.configured ? 1 : 0)
  const otherSessionCount = sessions.filter(item => !item.current).length
  const activeTabIndex = Math.max(0, tabs.findIndex(item => item.id === activeTab))

  return (
    <>
      <Card smoothCorners padding="none">
        <CardHeader
          title="账号与安全"
          actions={
            <span
              className={`min-w-[4.25rem] rounded-[var(--app-radius-pill)] px-2.5 py-1 text-center text-xs font-medium ${
                isAdmin ? 'brand-chip' : 'status-success'
              }`}
            >
              {isAdmin ? '管理员' : '成员'}
            </span>
          }
        />
        <CardContent className="space-y-4">
          {/* Current User Identity Bar */}
          <div className="surface-soft flex flex-wrap items-center justify-between gap-3 rounded-[var(--app-radius-lg)] p-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="icon-well brand-text flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--app-radius-md)]">
                {isAdmin ? <Crown size={18} aria-hidden="true" /> : <ShieldCheck size={18} aria-hidden="true" />}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-sm font-semibold text-primary">
                    {user?.displayName || user?.username || '博士'}
                  </span>
                  {user?.username ? (
                    <span className="truncate text-xs text-tertiary">@{user.username}</span>
                  ) : null}
                </div>
                <div className="mt-0.5 text-xs text-tertiary">
                  已绑定 {boundSklandCount} 个独立森空岛账号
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
                variant="danger"
                size="sm"
                onClick={() => setLogoutConfirmOpen(true)}
                icon={<Power size={14} aria-hidden="true" />}
              >
                退出登录
              </Button>
            </div>
          </div>

          <GlassSegmented
            aria-label="账号与安全分区"
            value={activeTabIndex}
            onChange={idx => {
              const next = tabs[idx]
              if (next) {
                setActiveTab(next.id)
                setFeedback(null)
              }
            }}
            options={tabs.map(t => ({ label: t.label }))}
            className="w-full"
          />

          {/* Tab 1: Profile & Password */}
          {activeTab === 'profile' && (
            <div className="grid gap-4 lg:grid-cols-2">
              <form
                className="space-y-3 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] p-3.5"
                onSubmit={e => void handleSaveProfile(e)}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <ShieldCheck size={14} aria-hidden="true" />
                  <span>个人资料</span>
                </div>
                <Input
                  label="显示昵称"
                  name="profile-display-name"
                  type="text"
                  autoComplete="name"
                  value={displayName}
                  onChange={setDisplayName}
                  placeholder="用于界面展示的名称"
                  disabled={savingProfile}
                />
                <Input
                  label="登录用户名"
                  name="profile-username"
                  type="text"
                  autoComplete="username"
                  value={nextUsername}
                  onChange={setNextUsername}
                  placeholder="2–32 位字符，不含空格"
                  disabled={savingProfile}
                />
                <div className="pt-1">
                  <Button type="submit" variant="primary" size="sm" loading={savingProfile} loadingText="保存中">
                    保存资料
                  </Button>
                </div>
              </form>

              <form
                className="space-y-3 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] p-3.5"
                onSubmit={e => void handleChangePassword(e)}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <KeyRound size={14} aria-hidden="true" />
                  <span>修改登录密码</span>
                </div>
                <PasswordInput
                  label="当前密码"
                  name="current-password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={setCurrentPassword}
                  placeholder="输入当前密码验证身份"
                  disabled={savingPassword}
                />
                <PasswordInput
                  label="新密码"
                  name="new-password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={setNewPassword}
                  placeholder="6–128 位字符"
                  showStrength
                  disabled={savingPassword}
                />
                <PasswordInput
                  label="确认新密码"
                  name="confirm-new-password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={setConfirmPassword}
                  placeholder="再次输入新密码"
                  disabled={savingPassword}
                />
                <div className="pt-1">
                  <Button type="submit" variant="primary" size="sm" loading={savingPassword} loadingText="更新中">
                    更新密码
                  </Button>
                </div>
              </form>
            </div>
          )}

          {/* Tab 2: Sessions & Audit Logs */}
          {activeTab === 'sessions' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-secondary">
                    活跃登录设备（{sessions.length}）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void loadSessionsAndAudit()}
                      disabled={loadingSessions}
                      icon={<RefreshCw size={13} aria-hidden="true" />}
                    >
                      刷新
                    </Button>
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
                                {session.rememberMe && (
                                  <span className="rounded-[var(--app-radius-pill)] bg-[var(--app-surface-muted)] px-1.5 py-0.5 text-[10px] text-secondary">
                                    30 天保持登录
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

              <div className="space-y-2 border-t border-[var(--app-border)] pt-3.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-secondary">
                  <Clock3 size={13} aria-hidden="true" />
                  <span>安全与登录审计日志{isAdmin ? '（全部成员）' : ''}</span>
                </div>
                {loadingAudit && auditEvents.length === 0 ? (
                  <div className="surface-soft rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs text-tertiary">
                    正在读取审计日志…
                  </div>
                ) : auditEvents.length === 0 ? (
                  <div className="surface-soft rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs text-tertiary">
                    暂无安全事件记录
                  </div>
                ) : (
                  <div className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
                    {auditEvents.map(event => (
                      <div
                        key={event.id}
                        className="surface-soft flex items-center justify-between gap-3 rounded-[var(--app-radius-md)] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-[var(--app-radius-pill)] px-1.5 py-0.5 text-[10px] font-medium ${
                                event.success ? 'status-success' : 'status-danger'
                              }`}
                            >
                              {event.success ? '成功' : '失败'}
                            </span>
                            <span className="font-medium text-primary">
                              {AUDIT_ACTION_LABELS[event.action] || event.action}
                            </span>
                            {event.username ? (
                              <span className="text-tertiary">@{event.username}</span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] tabular-nums text-tertiary">
                            {[event.detail, event.device, event.remoteAddr].filter(Boolean).join(' · ') || '本地请求'}
                          </div>
                        </div>
                        <span className="shrink-0 text-[11px] tabular-nums text-tertiary">
                          {formatDateTimeCompact(event.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 3: Personal Access Tokens */}
          {activeTab === 'tokens' && (
            <div className="space-y-4">
              <div className="surface-soft flex items-start gap-2.5 rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs leading-5 text-secondary">
                <LockKeyhole size={15} className="mt-0.5 shrink-0 text-[var(--app-accent)]" aria-hidden="true" />
                <p>
                  个人 API 密钥（<code className="font-mono">lp_…</code>）可用于脚本、Webhook 或外部工具调用，在请求头添加{' '}
                  <code className="font-mono">Authorization: Bearer &lt;密钥&gt;</code> 即可认证。
                </p>
              </div>

              {issuedToken && (
                <div
                  className="status-success space-y-2 rounded-[var(--app-radius-lg)] p-3.5"
                  role="status"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold">
                      已生成密钥「{issuedToken.name}」— 仅显示这一次，请立即复制保存
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleCopyIssuedToken()}
                      icon={copiedToken ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                    >
                      {copiedToken ? '已复制' : '复制密钥'}
                    </Button>
                  </div>
                  <code className="block break-all rounded-[var(--app-radius-sm)] bg-[var(--app-surface-solid)] px-2.5 py-2 font-mono text-xs text-primary">
                    {issuedToken.token}
                  </code>
                </div>
              )}

              <form
                className="grid gap-3 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] p-3.5 sm:grid-cols-[minmax(0,1fr)_9.5rem_auto] sm:items-end"
                onSubmit={e => void handleCreateToken(e)}
              >
                <Input
                  label="密钥名称"
                  name="pat-name"
                  type="text"
                  autoComplete="off"
                  value={newTokenName}
                  onChange={setNewTokenName}
                  placeholder="例如：iOS 快捷指令 / 定时脚本"
                  disabled={creatingToken}
                />
                <Select
                  label="有效期"
                  value={newTokenExpiry}
                  onChange={setNewTokenExpiry}
                  options={PAT_EXPIRY_OPTIONS}
                  disabled={creatingToken}
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={creatingToken}
                  loadingText="生成中"
                  icon={<Plus size={14} aria-hidden="true" />}
                >
                  生成密钥
                </Button>
              </form>

              <div className="space-y-1.5">
                {loadingTokens && tokens.length === 0 ? (
                  <div className="surface-soft rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs text-tertiary">
                    正在读取 API 密钥…
                  </div>
                ) : tokens.length === 0 ? (
                  <div className="surface-soft rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs text-tertiary">
                    尚未创建个人 API 密钥
                  </div>
                ) : (
                  tokens.map(pat => (
                    <div
                      key={pat.id}
                      className="surface-soft flex items-center justify-between gap-3 rounded-[var(--app-radius-md)] px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-xs font-semibold text-primary">{pat.name}</span>
                          <code className="rounded-[var(--app-radius-sm)] bg-[var(--app-surface-muted)] px-1.5 py-0.5 font-mono text-[11px] text-secondary">
                            {pat.prefix}…
                          </code>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] tabular-nums text-tertiary">
                          <span>创建于 {formatDateTimeCompact(pat.createdAt)}</span>
                          <span>·</span>
                          <span>{pat.lastUsedAt ? `最近使用 ${formatDateTimeCompact(pat.lastUsedAt)}` : '尚未使用'}</span>
                          <span>·</span>
                          <span>{pat.expiresAt ? `到期 ${formatDateTimeCompact(pat.expiresAt)}` : '永不过期'}</span>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`吊销密钥 ${pat.name}`}
                        loading={revokingTokenId === pat.id}
                        onClick={() => void handleRevokeToken(pat)}
                        icon={<Trash2 size={14} aria-hidden="true" />}
                      >
                        吊销
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Tab 4: Member Management (Admin only) */}
          {activeTab === 'members' && isAdmin && (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-secondary">
                  每位成员拥有独立的登录会话与森空岛账号空间，共享本机模拟器与 MAA 执行引擎。
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setShowCreateMember(v => !v)
                    setFeedback(null)
                  }}
                  icon={<Plus size={14} aria-hidden="true" />}
                >
                  {showCreateMember ? '收起表单' : '新增成员'}
                </Button>
              </div>

              <SmoothCollapse open={showCreateMember}>
                {showCreateMember && (
                  <form
                    className="space-y-3 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] p-3.5"
                    onSubmit={e => void handleCreateMember(e)}
                  >
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Input
                        label="用户名"
                        name="member-username"
                        type="text"
                        autoComplete="off"
                        value={memberUsername}
                        onChange={setMemberUsername}
                        placeholder="用于登录（2–32 位）"
                        disabled={creatingMember}
                      />
                      <Input
                        label="显示昵称（可选）"
                        name="member-display-name"
                        type="text"
                        autoComplete="off"
                        value={memberDisplayName}
                        onChange={setMemberDisplayName}
                        placeholder="留空默认与用户名一致"
                        disabled={creatingMember}
                      />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
                      <PasswordInput
                        label="初始密码"
                        name="member-password"
                        autoComplete="new-password"
                        value={memberPassword}
                        onChange={setMemberPassword}
                        placeholder="至少 6 位字符"
                        showStrength
                        disabled={creatingMember}
                      />
                      <Select
                        label="角色权限"
                        value={memberRole}
                        onChange={v => setMemberRole(v === 'admin' ? 'admin' : 'member')}
                        options={ROLE_OPTIONS}
                        disabled={creatingMember}
                      />
                    </div>
                    <div className="flex gap-2 pt-1">
                      <Button type="submit" variant="primary" size="sm" loading={creatingMember} loadingText="创建中">
                        确认创建
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setShowCreateMember(false)}
                        disabled={creatingMember}
                      >
                        取消
                      </Button>
                    </div>
                  </form>
                )}
              </SmoothCollapse>

              {loadingMembers && members.length === 0 ? (
                <div className="surface-soft rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs text-tertiary">
                  正在读取成员列表…
                </div>
              ) : (
                <div className="space-y-2">
                  {members.map(member => {
                    const isSelf = member.id === user?.id
                    const busy = busyMemberId === member.id
                    const resetting = resetTargetId === member.id
                    return (
                      <div
                        key={member.id}
                        className="surface-soft space-y-2.5 rounded-[var(--app-radius-md)] p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-primary">
                                {member.displayName}
                              </span>
                              <span className="text-xs text-tertiary">@{member.username}</span>
                              <span
                                className={`rounded-[var(--app-radius-pill)] px-1.5 py-0.5 text-[10px] font-semibold ${
                                  member.role === 'admin'
                                    ? 'brand-chip'
                                    : 'bg-[var(--app-surface-muted)] text-secondary'
                                }`}
                              >
                                {member.role === 'admin' ? '管理员' : '成员'}
                              </span>
                              {isSelf ? (
                                <span className="rounded-[var(--app-radius-pill)] bg-[var(--app-surface-muted)] px-1.5 py-0.5 text-[10px] text-secondary">
                                  当前账号
                                </span>
                              ) : null}
                              {member.disabled ? (
                                <span className="status-danger rounded-[var(--app-radius-pill)] px-1.5 py-0.5 text-[10px] font-semibold">
                                  已禁用
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-0.5 text-[11px] tabular-nums text-tertiary">
                              活跃会话 {member.activeSessions ?? 0}
                              {member.lastLoginAt ? ` · 最近登录 ${formatDateTimeCompact(member.lastLoginAt)}` : ' · 尚未登录'}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {!isSelf && (
                              <>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => void handleUpdateMember(
                                    member,
                                    { role: member.role === 'admin' ? 'member' : 'admin' },
                                    `已将「${member.displayName}」设为${member.role === 'admin' ? '普通成员' : '管理员'}。`,
                                  )}
                                >
                                  {member.role === 'admin' ? '设为成员' : '设为管理员'}
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => void handleUpdateMember(
                                    member,
                                    { disabled: !member.disabled },
                                    member.disabled ? `已启用「${member.displayName}」。` : `已禁用「${member.displayName}」并注销其所有会话。`,
                                  )}
                                >
                                  {member.disabled ? '启用' : '禁用'}
                                </Button>
                              </>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              onClick={() => {
                                setResetTargetId(resetting ? null : member.id)
                                setResetPasswordValue('')
                              }}
                              icon={<KeyRound size={13} aria-hidden="true" />}
                            >
                              重置密码
                            </Button>
                            {!isSelf && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-label={`删除成员 ${member.displayName}`}
                                disabled={busy}
                                onClick={() => setDeleteTarget(member)}
                                icon={<Trash2 size={13} aria-hidden="true" />}
                              />
                            )}
                          </div>
                        </div>

                        {resetting && (
                          <form
                            className="flex flex-wrap items-end gap-2 border-t border-[var(--app-border)] pt-2.5"
                            onSubmit={e => {
                              e.preventDefault()
                              if (resetPasswordValue.length < 6) {
                                setFeedback({ type: 'error', text: '新密码至少需要 6 位字符' })
                                return
                              }
                              void handleUpdateMember(
                                member,
                                { password: resetPasswordValue },
                                `已重置「${member.displayName}」的密码并注销其历史会话。`,
                              )
                            }}
                          >
                            <div className="min-w-[12rem] flex-1">
                              <PasswordInput
                                label={`为 ${member.displayName} 设置新密码`}
                                name={`reset-pw-${member.id}`}
                                autoComplete="new-password"
                                value={resetPasswordValue}
                                onChange={setResetPasswordValue}
                                placeholder="至少 6 位字符"
                                disabled={busy}
                              />
                            </div>
                            <Button type="submit" variant="primary" size="sm" loading={busy} loadingText="保存中">
                              确认重置
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setResetTargetId(null)
                                setResetPasswordValue('')
                              }}
                            >
                              取消
                            </Button>
                          </form>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {feedback && (
            <p
              className={`rounded-[var(--app-radius-md)] px-3 py-2 text-xs leading-5 ${
                feedback.type === 'success' ? 'status-success' : 'status-danger'
              }`}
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
        message="将退出当前设备的登录状态并返回登录页；已绑定的森空岛账号和本地配置均会保留。"
        confirmText="退出登录"
        variant="danger"
      />

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeleteMember()}
        title="删除成员账号"
        message={`将永久删除成员「${deleteTarget?.displayName || deleteTarget?.username || ''}」的账号、活跃会话与 API 密钥。`}
        confirmText="确认删除"
        variant="danger"
      />
    </>
  )
}
