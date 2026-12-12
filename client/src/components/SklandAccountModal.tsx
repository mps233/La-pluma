import { useMemo, useState } from 'react'
import { GlassSegmented } from '@/components/glass'
import { CheckCircle2, KeyRound, LockKeyhole, Package, RefreshCw, Sparkles, Users } from '@/icons'
import { Button, Input, Select } from '@/components/common'
import { ConfirmDialog, Modal } from '@/components/common/Modal'
import SmoothCollapse from '@/components/common/SmoothCollapse'
import { getOperatorAvatarUrl } from '@/services/operatorQuotes'
import { useSklandStore, useStatusStore } from '@/state'
import { formatDateTimeCompact, formatRemainingDuration } from '@/utils/format'

type LoginMethod = 'password' | 'token'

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
  const selectUid = useSklandStore(s => s.selectUid)
  const clear = useSklandStore(s => s.clear)
  const setGlobalMessage = useStatusStore(s => s.setMessage)

  const [method, setMethod] = useState<LoginMethod>('password')
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [cred, setCred] = useState('')
  const [token, setToken] = useState('')
  const [uid, setUid] = useState('')
  const [showRelogin, setShowRelogin] = useState(false)
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [failedAvatarCharId, setFailedAvatarCharId] = useState<string | null>(null)

  const configured = Boolean(status?.configured)
  const avatarCharId = resolveAvatarCharId(
    status?.profile?.avatarType,
    status?.profile?.avatarId,
    status?.profile?.secretaryCharId,
  )
  const avatarFailed = avatarCharId !== null && failedAvatarCharId === avatarCharId

  const handleClose = () => {
    if (pending) return
    setLocalError(null)
    setShowRelogin(false)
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

  const handlePasswordLogin = async () => {
    setLocalError(null)
    clearError()
    if (!account.trim() || !password) {
      setLocalError('请填写森空岛手机号和密码')
      return
    }
    const ok = await login(account.trim(), password, uid.trim() || undefined)
    if (ok) {
      setAccount('')
      setPassword('')
      setUid('')
      setShowRelogin(false)
      setGlobalMessage('森空岛登录并同步成功', 'success')
    }
  }

  const handleSaveToken = async (withSync: boolean) => {
    setLocalError(null)
    clearError()
    if (!cred.trim() || !token.trim()) {
      setLocalError('cred 和 token 都必须填写')
      return
    }
    const ok = await saveCredentials(cred.trim(), token.trim(), uid.trim() || undefined, withSync)
    if (ok) {
      setCred('')
      setToken('')
      setUid('')
      setShowRelogin(false)
      setGlobalMessage(withSync ? '森空岛凭证已保存并同步' : '森空岛凭证已保存', 'success')
    }
  }

  const handleSync = async () => {
    setLocalError(null)
    clearError()
    const ok = await sync()
    if (ok) setGlobalMessage('森空岛数据已同步', 'success')
  }

  const handleSwitchUid = async (nextUid: string) => {
    if (!nextUid || nextUid === status?.uid) return
    setLocalError(null)
    clearError()
    const ok = await selectUid(nextUid)
    if (ok) setGlobalMessage('已切换森空岛角色并同步数据', 'success')
  }

  const handleClear = async () => {
    setClearConfirmOpen(false)
    const ok = await clear()
    if (ok) {
      setShowRelogin(false)
      setGlobalMessage('已退出森空岛账号', 'info')
    }
  }

  const sanity = status?.sanity
  const recoveryHint = formatSanityRecovery(sanity?.completeRecoveryTime)

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={handleClose}
        title={configured ? '森空岛账号' : '登录森空岛账号'}
        size="md"
      >
        <div className="space-y-4">
          {configured && status ? (
            <div className="space-y-3">
              <div className="flex items-center gap-3.5 rounded-2xl border border-[var(--app-border)] p-3.5 surface-soft">
                <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--app-surface-muted)]">
                  {avatarCharId && !avatarFailed ? (
                    <img
                      src={getOperatorAvatarUrl(avatarCharId)}
                      alt={status.nickname || '博士头像'}
                      width={48}
                      height={48}
                      className="h-full w-full object-cover"
                      onError={() => setFailedAvatarCharId(avatarCharId)}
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
                      <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums brand-chip">
                        Lv.{status.profile.level}
                      </span>
                    ) : null}
                    {status.channel ? (
                      <span className="rounded-full bg-[var(--app-surface-muted)] px-2 py-0.5 text-[11px] font-medium text-secondary">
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
                <div className="rounded-xl p-3 surface-soft">
                  <div className="text-[11px] font-medium text-tertiary">实时理智</div>
                  <div className="mt-1 text-base font-bold tabular-nums text-primary">
                    {sanity ? `${sanity.current} / ${sanity.max}` : '待同步'}
                  </div>
                  {recoveryHint ? (
                    <div className="mt-0.5 text-[11px] text-secondary">{recoveryHint}</div>
                  ) : null}
                </div>
                <div className="rounded-xl p-3 surface-soft">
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
                <div className="col-span-2 rounded-xl p-3 surface-soft sm:col-span-1">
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
                <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-secondary surface-soft">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--app-accent)]" aria-hidden="true" />
                  <span className="min-w-0 truncate">
                    训练室：{status.training.traineeName || status.training.traineeId || '进行中'} · {formatRemainingDuration(status.training.remainSecs)}
                  </span>
                </div>
              ) : null}

              {bindingOptions.length > 1 ? (
                <Select
                  label="切换绑定角色"
                  value={status.uid || ''}
                  onChange={v => void handleSwitchUid(v)}
                  options={bindingOptions}
                  disabled={pending !== null}
                />
              ) : null}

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
                  onClick={() => { setShowRelogin(v => !v); setLocalError(null); clearError() }}
                  disabled={pending !== null}
                  icon={<KeyRound size={14} strokeWidth={1.9} aria-hidden="true" />}
                >
                  {showRelogin ? '收起登录表单' : '切换/更新凭证'}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setClearConfirmOpen(true)}
                  disabled={pending !== null}
                >
                  退出登录
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-xs leading-5 text-secondary surface-soft">
              <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-[var(--app-accent)]" aria-hidden="true" />
              <p>
                登录森空岛后会自动同步<strong>实时理智、全量干员练度（含专精与模组）、仓库养成材料与训练室进度</strong>，直接供灵动岛、数据页、养成规划和作业匹配使用。账号密码仅使用 AES-256-GCM 加密保存在本机。
              </p>
            </div>
          )}

          <SmoothCollapse open={!configured || showRelogin}>
            {(!configured || showRelogin) && (
              <div className="space-y-3 rounded-2xl border border-[var(--app-border)] p-3.5">
                <GlassSegmented
                  aria-label="登录方式"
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
                      使用鹰角通行证手机号与密码登录森空岛；密码加密保存于本机，凭证过期时自动重新登录续期。若触发人机验证风控，请切换到右侧 Cred / Token 登录。
                    </p>
                    <Input
                      label="手机号"
                      name="skland-account"
                      type="text"
                      autoComplete="username"
                      value={account}
                      onChange={setAccount}
                      placeholder="森空岛账号手机号"
                      disabled={pending !== null}
                    />
                    <Input
                      label="密码"
                      name="skland-password"
                      type="password"
                      autoComplete="current-password"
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
                      placeholder="多角色绑定时可指定，留空自动使用默认角色"
                      disabled={pending !== null}
                    />
                    <div className="pt-1">
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        loading={pending === 'login'}
                        loadingText="登录并同步中"
                        disabled={pending !== null}
                      >
                        登录并同步
                      </Button>
                    </div>
                  </form>
                ) : (
                  <form
                    className="space-y-2.5"
                    autoComplete="off"
                    onSubmit={e => { e.preventDefault(); if (pending === null) void handleSaveToken(true) }}
                  >
                    <p className="text-xs leading-5 text-tertiary">
                      粘贴从森空岛或明日方舟工具箱获取的 32 位 cred 与 token；仅保存在本机加密文件。
                    </p>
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
                      placeholder="多角色绑定时可指定，留空自动使用默认角色"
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
              <div className="rounded-xl px-3 py-2 text-xs status-danger" role="alert">
                {displayError}
              </div>
            ) : null}
          </SmoothCollapse>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={clearConfirmOpen}
        onClose={() => setClearConfirmOpen(false)}
        onConfirm={() => void handleClear()}
        title="退出森空岛账号"
        message="将删除本机加密保存的森空岛账号凭据与快照缓存；已保存的养成队列和历史识别数据不受影响。"
        confirmText="退出登录"
        variant="danger"
      />
    </>
  )
}
