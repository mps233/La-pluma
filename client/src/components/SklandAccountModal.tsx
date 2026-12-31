import { useMemo, useState } from 'react'
import { GlassSegmented } from '@/components/glass'
import {
  Check,
  CheckCircle2,
  KeyRound,
  LockKeyhole,
  Package,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Users,
} from '@/icons'
import { Button, Input, Select, Switch } from '@/components/common'
import { ConfirmDialog, Modal } from '@/components/common/Modal'
import SmoothCollapse from '@/components/common/SmoothCollapse'
import { getOperatorAvatarUrl } from '@/services/operatorQuotes'
import { useSklandStore, useStatusStore } from '@/state'
import type { SklandAccountSummary } from '@/types/components'
import { formatDateTimeCompact, formatRemainingDuration } from '@/utils/format'

type LoginMethod = 'password' | 'token'
type FormMode = 'closed' | 'add' | 'relogin'

const CRED_INPUT_PROPS = {
  type: 'text' as const,
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
  spellCheck: false,
}

const LOGIN_METHODS: ReadonlyArray<{ value: LoginMethod; label: string }> = [
  { value: 'password', label: '账号密码' },
  { value: 'token', label: 'Cred / Token' },
]

function resolveAvatarCharId(avatarType?: string, avatarId?: string, secretaryCharId?: string): string | null {
  if (secretaryCharId && secretaryCharId.startsWith('char_')) return secretaryCharId
  if (avatarId && avatarId.startsWith('char_')) return avatarId
  if (avatarType === 'ASSISTANT' && avatarId) return avatarId
  return null
}

function formatSanityRecovery(completeRecoveryTime?: number): string {
  if (!completeRecoveryTime || completeRecoveryTime <= 0) return ''
  const secs = Math.round(completeRecoveryTime - Date.now() / 1000)
  if (secs <= 0) return '已回满'
  return `${formatRemainingDuration(secs)}后回满`
}

export default function SklandAccountModal() {
  const isOpen = useSklandStore(s => s.accountModalOpen)
  const setOpen = useSklandStore(s => s.setAccountModalOpen)
  const status = useSklandStore(s => s.status)
  const pending = useSklandStore(s => s.pending)
  const error = useSklandStore(s => s.error)
  const clearError = useSklandStore(s => s.clearError)
  const login = useSklandStore(s => s.login)
  const saveCredentials = useSklandStore(s => s.saveCredentials)
  const sync = useSklandStore(s => s.sync)
  const signIn = useSklandStore(s => s.signIn)
  const updateSignInConfig = useSklandStore(s => s.updateSignInConfig)
  const selectAccount = useSklandStore(s => s.selectAccount)
  const selectUid = useSklandStore(s => s.selectUid)
  const removeAccount = useSklandStore(s => s.removeAccount)
  const clear = useSklandStore(s => s.clear)
  const setGlobalMessage = useStatusStore(s => s.setMessage)

  const [method, setMethod] = useState<LoginMethod>('password')
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [cred, setCred] = useState('')
  const [token, setToken] = useState('')
  const [uid, setUid] = useState('')
  const [formMode, setFormMode] = useState<FormMode>('closed')
  const [removeTarget, setRemoveTarget] = useState<SklandAccountSummary | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({})

  const configured = Boolean(status?.configured)
  const accounts = useMemo(() => status?.accounts || [], [status?.accounts])
  const avatarCharId = resolveAvatarCharId(
    status?.profile?.avatarType,
    status?.profile?.avatarId,
    status?.profile?.secretaryCharId,
  )

  const handleClose = () => {
    if (pending) return
    setLocalError(null)
    setFormMode('closed')
    setOpen(false)
  }

  const displayError = localError || error
  const bindingOptions = useMemo(
    () => (status?.bindings || []).map(b => ({
      value: b.uid,
      label: `${b.nickname || b.uid} · ${b.channelName || (b.isOfficial ? '官服' : 'B服')} (${b.uid})`,
    })),
    [status?.bindings],
  )

  const targetAccountIdForForm = formMode === 'relogin' ? status?.activeAccountId : undefined

  const handlePasswordLogin = async () => {
    setLocalError(null)
    clearError()
    if (!account.trim() || !password) {
      setLocalError('请填写森空岛手机号和密码')
      return
    }
    const ok = await login(account.trim(), password, uid.trim() || undefined, targetAccountIdForForm)
    if (ok) {
      setAccount('')
      setPassword('')
      setUid('')
      setFormMode('closed')
      setGlobalMessage(formMode === 'add' ? '已绑定新的森空岛账号并同步' : '森空岛登录并同步成功', 'success')
    }
  }

  const handleSaveToken = async (withSync: boolean) => {
    setLocalError(null)
    clearError()
    if (!cred.trim() || !token.trim()) {
      setLocalError('cred 和 token 都必须填写')
      return
    }
    const ok = await saveCredentials(cred.trim(), token.trim(), uid.trim() || undefined, withSync, targetAccountIdForForm)
    if (ok) {
      setCred('')
      setToken('')
      setUid('')
      setFormMode('closed')
      setGlobalMessage(withSync ? '森空岛凭证已保存并同步' : '森空岛凭证已保存', 'success')
    }
  }

  const handleSync = async () => {
    setLocalError(null)
    clearError()
    const ok = await sync()
    if (ok) setGlobalMessage('森空岛数据已同步', 'success')
  }

  const signInSummary = status?.signIn ?? null
  const signInConfig = signInSummary?.config ?? {
    autoSignIn: false,
    arknights: true,
    endfield: true,
    notifyOnSignIn: false,
  }

  const handleSignInNow = async () => {
    setLocalError(null)
    clearError()
    const summary = await signIn()
    if (summary) {
      const okCount = summary.lastRecord?.results.filter(r => r.status !== 'failed').length ?? 0
      setGlobalMessage(okCount > 0 ? `森空岛签到完成（成功 ${okCount} 项）` : '森空岛签到已执行', summary.signedToday ? 'success' : 'warning')
    }
  }

  const handleUpdateSignInConfig = async (patch: Partial<typeof signInConfig>) => {
    setLocalError(null)
    clearError()
    const ok = await updateSignInConfig({ ...signInConfig, ...patch })
    if (ok) setGlobalMessage('森空岛签到设置已保存', 'success')
  }

  const handleSwitchAccount = async (target: SklandAccountSummary) => {
    if (target.active || pending !== null) return
    setLocalError(null)
    clearError()
    const ok = await selectAccount(target.id)
    if (ok) setGlobalMessage(`已切换至 ${target.nickname || target.uid}`, 'success')
  }

  const handleSwitchUid = async (nextUid: string) => {
    if (!nextUid || nextUid === status?.uid) return
    setLocalError(null)
    clearError()
    const ok = await selectUid(nextUid)
    if (ok) setGlobalMessage('已切换森空岛角色并同步数据', 'success')
  }

  const handleConfirmRemove = async () => {
    const target = removeTarget
    setRemoveTarget(null)
    if (!target) return
    const ok = accounts.length > 0 ? await removeAccount(target.id) : await clear()
    if (ok) {
      setFormMode('closed')
      setGlobalMessage(`已解绑森空岛账号 ${target.nickname || target.uid}`, 'info')
    }
  }

  const sanity = status?.sanity
  const recoveryHint = formatSanityRecovery(sanity?.completeRecoveryTime)
  const formOpen = !configured || formMode !== 'closed'

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={handleClose}
        title={configured ? '森空岛账号管理' : '绑定森空岛账号'}
        size="md"
      >
        <div className="space-y-4">
          {configured && status ? (
            <div className="space-y-3">
              {/* Bound Skland accounts switcher */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-secondary">
                    已绑定森空岛账号（{Math.max(accounts.length, 1)}）
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setFormMode(mode => (mode === 'add' ? 'closed' : 'add'))
                      setLocalError(null)
                      clearError()
                    }}
                    disabled={pending !== null}
                    icon={<Plus size={14} aria-hidden="true" />}
                  >
                    {formMode === 'add' ? '收起添加' : '绑定新账号'}
                  </Button>
                </div>

                {accounts.length > 0 && (
                  <div className="space-y-1.5" role="list" aria-label="已绑定森空岛账号列表">
                    {accounts.map(item => {
                      const itemAvatar = resolveAvatarCharId(item.avatarType, item.avatarId, item.secretaryCharId)
                      const itemFailed = itemAvatar ? Boolean(failedAvatars[itemAvatar]) : false
                      return (
                        <div
                          key={item.id}
                          role="listitem"
                          className={`la-pluma-skland-account-row${item.active ? ' is-active' : ''}`}
                        >
                          <button
                            type="button"
                            className="la-pluma-skland-account-select"
                            onClick={() => void handleSwitchAccount(item)}
                            disabled={pending !== null || item.active}
                            aria-current={item.active ? 'true' : undefined}
                          >
                            <div className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[var(--app-radius-md)] bg-[var(--app-surface-muted)]">
                              {itemAvatar && !itemFailed ? (
                                <img
                                  src={getOperatorAvatarUrl(itemAvatar)}
                                  alt=""
                                  width={36}
                                  height={36}
                                  className="h-full w-full object-cover"
                                  onError={() => setFailedAvatars(prev => ({ ...prev, [itemAvatar]: true }))}
                                />
                              ) : (
                                <Users className="h-4 w-4 text-secondary" aria-hidden="true" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1 text-left">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-sm font-semibold text-primary">
                                  {item.nickname || '博士'}
                                </span>
                                {item.channel ? (
                                  <span className="rounded-[var(--app-radius-pill)] bg-[var(--app-surface-muted)] px-1.5 py-0.5 text-[10px] font-medium text-secondary">
                                    {item.channel}
                                  </span>
                                ) : null}
                                {item.active ? (
                                  <span className="brand-chip inline-flex items-center gap-0.5 rounded-[var(--app-radius-pill)] px-1.5 py-0.5 text-[10px] font-semibold">
                                    <Check size={10} aria-hidden="true" />
                                    当前
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] tabular-nums text-tertiary">
                                <span>UID {item.uid}</span>
                                {item.sanity ? (
                                  <>
                                    <span>·</span>
                                    <span>理智 {item.sanity.current}/{item.sanity.max}</span>
                                  </>
                                ) : null}
                              </div>
                            </div>
                          </button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`解绑 ${item.nickname || item.uid}`}
                            disabled={pending !== null}
                            onClick={() => setRemoveTarget(item)}
                            icon={<Trash2 size={14} aria-hidden="true" />}
                          />
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Active account summary card */}
              <div className="surface-soft flex items-center gap-3.5 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] p-3.5">
                <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-[var(--app-radius-md)] bg-[var(--app-surface-muted)]">
                  {avatarCharId && !failedAvatars[avatarCharId] ? (
                    <img
                      src={getOperatorAvatarUrl(avatarCharId)}
                      alt={status.nickname || '博士头像'}
                      width={48}
                      height={48}
                      className="h-full w-full object-cover"
                      onError={() => setFailedAvatars(prev => ({ ...prev, [avatarCharId]: true }))}
                    />
                  ) : (
                    <Users className="h-5 w-5 text-secondary" aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-base font-bold text-primary">
                      {status.nickname || '博士'}
                    </span>
                    {status.profile?.level ? (
                      <span className="brand-chip rounded-[var(--app-radius-pill)] px-2 py-0.5 text-[11px] font-semibold tabular-nums">
                        Lv.{status.profile.level}
                      </span>
                    ) : null}
                    {status.channel ? (
                      <span className="rounded-[var(--app-radius-pill)] bg-[var(--app-surface-muted)] px-2 py-0.5 text-[11px] font-medium text-secondary">
                        {status.channel}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums text-tertiary">
                    <span>UID {status.uid || '未绑定'}</span>
                    <span>·</span>
                    <span>上次同步 {formatDateTimeCompact(status.lastSyncedAt || null)}</span>
                  </div>
                  {status.autoRefresh ? (
                    <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--app-success-text)]">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>已加密保存凭据 · 过期自动续期</span>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div className="surface-soft rounded-[var(--app-radius-md)] p-3">
                  <div className="text-[11px] font-medium text-tertiary">实时理智</div>
                  <div className="mt-1 text-base font-bold tabular-nums text-primary">
                    {sanity ? `${sanity.current} / ${sanity.max}` : '待同步'}
                  </div>
                  {recoveryHint ? (
                    <div className="mt-0.5 text-[11px] text-secondary">{recoveryHint}</div>
                  ) : null}
                </div>
                <div className="surface-soft rounded-[var(--app-radius-md)] p-3">
                  <div className="flex items-center gap-1 text-[11px] font-medium text-tertiary">
                    <Users className="h-3 w-3" aria-hidden="true" />
                    <span>已同步干员</span>
                  </div>
                  <div className="mt-1 text-base font-bold tabular-nums text-primary">
                    {status.characterCount} 名
                  </div>
                  {status.profile?.mainStageProgress ? (
                    <div className="mt-0.5 truncate text-[11px] text-secondary">
                      主线 {status.profile.mainStageProgress}
                    </div>
                  ) : null}
                </div>
                <div className="surface-soft col-span-2 rounded-[var(--app-radius-md)] p-3 sm:col-span-1">
                  <div className="flex items-center gap-1 text-[11px] font-medium text-tertiary">
                    <Package className="h-3 w-3" aria-hidden="true" />
                    <span>仓库材料</span>
                  </div>
                  <div className="mt-1 text-base font-bold tabular-nums text-primary">
                    {status.itemCount ? `${status.itemCount} 种` : '待同步'}
                  </div>
                  {status.campaign ? (
                    <div className="mt-0.5 text-[11px] tabular-nums text-secondary">
                      剿灭 {status.campaign.current}/{status.campaign.total}
                    </div>
                  ) : null}
                </div>
              </div>

              {status.training ? (
                <div className="surface-soft flex items-center gap-2 rounded-[var(--app-radius-md)] px-3 py-2 text-xs text-secondary">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--app-accent)]" aria-hidden="true" />
                  <span className="min-w-0 truncate">
                    训练室：{status.training.traineeName || status.training.traineeId || '进行中'} · {formatRemainingDuration(status.training.remainSecs)}
                  </span>
                </div>
              ) : null}

              {bindingOptions.length > 1 ? (
                <Select
                  label="切换同账号下游戏角色"
                  value={status.uid || ''}
                  onChange={v => void handleSwitchUid(v)}
                  options={bindingOptions}
                  disabled={pending !== null}
                />
              ) : null}

              <div className="surface-soft space-y-2.5 rounded-[var(--app-radius-md)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-primary">森空岛每日签到</span>
                    {signInSummary?.signedToday ? (
                      <span className="rounded-[var(--app-radius-pill)] status-success px-2 py-0.5 text-[11px] font-medium">今日已签</span>
                    ) : (
                      <span className="rounded-[var(--app-radius-pill)] bg-[var(--app-surface-muted)] px-2 py-0.5 text-[11px] font-medium text-secondary">待签到</span>
                    )}
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleSignInNow()}
                    loading={pending === 'signin'}
                    loadingText="签到中"
                    disabled={pending !== null || (!signInConfig.arknights && !signInConfig.endfield)}
                    icon={<Check size={14} strokeWidth={2} aria-hidden="true" />}
                  >
                    立即签到
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                  <div className="flex min-h-8 items-center justify-between gap-2">
                    <span className="text-xs text-secondary">每日自动签到</span>
                    <Switch compact checked={signInConfig.autoSignIn} onChange={v => void handleUpdateSignInConfig({ autoSignIn: v })} disabled={pending !== null} label="每日自动签到" />
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-2">
                    <span className="text-xs text-secondary">签到结果通知</span>
                    <Switch compact checked={signInConfig.notifyOnSignIn} onChange={v => void handleUpdateSignInConfig({ notifyOnSignIn: v })} disabled={pending !== null} label="签到结果通知" />
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-2">
                    <span className="text-xs text-secondary">明日方舟</span>
                    <Switch compact checked={signInConfig.arknights} onChange={v => void handleUpdateSignInConfig({ arknights: v })} disabled={pending !== null} label="明日方舟签到" />
                  </div>
                  <div className="flex min-h-8 items-center justify-between gap-2">
                    <span className="text-xs text-secondary">终末地</span>
                    <Switch compact checked={signInConfig.endfield} onChange={v => void handleUpdateSignInConfig({ endfield: v })} disabled={pending !== null} label="终末地签到" />
                  </div>
                </div>
                {signInSummary?.lastRecord && signInSummary.lastRecord.results.length > 0 ? (
                  <div className="space-y-1 pt-0.5 text-[11px] text-secondary">
                    {signInSummary.lastRecord.results.map((r, idx) => (
                      <div key={`${r.game}-${r.uid || r.roleId || idx}`} className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-primary">
                          {r.gameName}{r.nickname ? ` · ${r.nickname}` : ''}
                        </span>
                        <span className={r.status === 'failed' ? 'shrink-0 text-danger' : 'shrink-0 text-secondary'}>
                          {r.message || (r.status === 'already_signed' ? '今日已签到' : r.status === 'signed' ? '签到成功' : '签到失败')}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleSync()}
                  loading={pending === 'sync'}
                  loadingText="同步中"
                  disabled={pending !== null}
                  icon={<RefreshCw size={14} strokeWidth={1.9} aria-hidden="true" />}
                >
                  立即同步
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setFormMode(mode => (mode === 'relogin' ? 'closed' : 'relogin'))
                    setLocalError(null)
                    clearError()
                  }}
                  disabled={pending !== null}
                  icon={<KeyRound size={14} strokeWidth={1.9} aria-hidden="true" />}
                >
                  {formMode === 'relogin' ? '收起更新' : '更新当前凭证'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="surface-soft flex items-start gap-2.5 rounded-[var(--app-radius-md)] px-3 py-2.5 text-xs leading-5 text-secondary">
              <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-[var(--app-accent)]" aria-hidden="true" />
              <p>
                可绑定一个或多个森空岛账号并随时切换，自动同步<strong>理智、干员、仓库与训练室进度</strong>；凭据仅加密保存在本机。
              </p>
            </div>
          )}

          <SmoothCollapse open={formOpen}>
            {formOpen && (
              <div className="space-y-3 rounded-[var(--app-radius-lg)] border border-[var(--app-border)] p-3.5">
                {configured && (
                  <div className="text-xs font-semibold text-primary">
                    {formMode === 'add' ? '绑定新的森空岛账号' : `更新 ${status?.nickname || status?.uid || '当前账号'} 的凭证`}
                  </div>
                )}
                <GlassSegmented
                  aria-label="森空岛绑定方式"
                  value={LOGIN_METHODS.findIndex(item => item.value === method)}
                  onChange={idx => {
                    const next = LOGIN_METHODS[idx]
                    if (next) setMethod(next.value)
                    setLocalError(null)
                    clearError()
                  }}
                  options={LOGIN_METHODS.map(item => ({ label: item.label }))}
                  className="w-full"
                />

                {method === 'password' ? (
                  <form
                    className="space-y-2.5"
                    onSubmit={e => { e.preventDefault(); if (pending === null) void handlePasswordLogin() }}
                  >
                    <p className="text-xs leading-5 text-tertiary">
                      凭据自动续期；如遇风控或 B 服账号，请改用 Cred / Token 绑定。
                    </p>
                    <Input
                      label="手机号"
                      name="skland-account"
                      type="text"
                      autoComplete="off"
                      value={account}
                      onChange={setAccount}
                      placeholder="森空岛账号手机号"
                      disabled={pending !== null}
                    />
                    <Input
                      label="密码"
                      name="skland-password"
                      type="password"
                      autoComplete="off"
                      value={password}
                      onChange={setPassword}
                      placeholder="森空岛账号密码"
                      disabled={pending !== null}
                    />
                    <Input
                      label="角色 UID（可选）"
                      name="skland-uid-password"
                      type="text"
                      autoComplete="off"
                      value={uid}
                      onChange={setUid}
                      placeholder="留空使用默认角色"
                      disabled={pending !== null}
                    />
                    <div className="pt-1">
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={pending === 'login'}
                        loadingText="绑定并同步中"
                        disabled={pending !== null}
                      >
                        {formMode === 'add' ? '绑定并同步' : '登录并同步'}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <form
                    className="space-y-2.5"
                    autoComplete="off"
                    onSubmit={e => { e.preventDefault(); if (pending === null) void handleSaveToken(true) }}
                  >
                    <Input
                      label="Cred"
                      name="skland-cred"
                      {...CRED_INPUT_PROPS}
                      value={cred}
                      onChange={setCred}
                      placeholder="森空岛 cred（32 位）"
                      disabled={pending !== null}
                    />
                    <Input
                      label="Token"
                      name="skland-token"
                      {...CRED_INPUT_PROPS}
                      value={token}
                      onChange={setToken}
                      placeholder="森空岛登录 token"
                      disabled={pending !== null}
                    />
                    <Input
                      label="角色 UID（可选）"
                      name="skland-uid-token"
                      type="text"
                      autoComplete="off"
                      value={uid}
                      onChange={setUid}
                      placeholder="留空使用默认角色"
                      disabled={pending !== null}
                    />
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={pending === 'save-sync'}
                        loadingText="同步中"
                        disabled={pending !== null}
                        icon={<RefreshCw size={14} strokeWidth={1.9} aria-hidden="true" />}
                      >
                        保存并同步
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleSaveToken(false)}
                        loading={pending === 'save'}
                        loadingText="保存中"
                        disabled={pending !== null}
                      >
                        仅保存
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </SmoothCollapse>

          <SmoothCollapse open={Boolean(displayError)}>
            {displayError ? (
              <div className="status-danger rounded-[var(--app-radius-md)] px-3 py-2 text-xs" role="alert">
                {displayError}
              </div>
            ) : null}
          </SmoothCollapse>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={removeTarget !== null}
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => void handleConfirmRemove()}
        title="解绑森空岛账号"
        message={`将移除「${removeTarget?.nickname || removeTarget?.uid || '该账号'}」在本机加密保存的凭据与快照缓存；已保存的养成队列不受影响。`}
        confirmText="确认解绑"
        variant="danger"
      />
    </>
  )
}
