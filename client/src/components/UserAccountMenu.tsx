import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronRight,
  Crown,
  Plus,
  Power,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Users,
} from '@/icons'
import { ReactBitsGlassButton } from '@/components/glass'
import { ConfirmDialog } from '@/components/common/Modal'
import { getOperatorAvatarUrl } from '@/services/operatorQuotes'
import { useAuthStore, useSklandStore, useStatusStore, useUIStore } from '@/state'
import type { SklandAccountSummary } from '@/types/components'
import SklandAccountModal from './SklandAccountModal'

function resolveAvatarCharId(avatarType?: string, avatarId?: string, secretaryCharId?: string): string | null {
  if (secretaryCharId && secretaryCharId.startsWith('char_')) return secretaryCharId
  if (avatarId && avatarId.startsWith('char_')) return avatarId
  if (avatarType === 'ASSISTANT' && avatarId) return avatarId
  return null
}

export default function UserAccountMenu() {
  const user = useAuthStore(s => s.user)
  const logout = useAuthStore(s => s.logout)
  const sklandStatus = useSklandStore(s => s.status)
  const sklandInitialized = useSklandStore(s => s.initialized)
  const sklandPending = useSklandStore(s => s.pending)
  const loadSkland = useSklandStore(s => s.load)
  const syncSkland = useSklandStore(s => s.sync)
  const selectAccount = useSklandStore(s => s.selectAccount)
  const setAccountModalOpen = useSklandStore(s => s.setAccountModalOpen)
  const setActiveTab = useUIStore(s => s.setActiveTab)
  const setGlobalMessage = useStatusStore(s => s.setMessage)

  const [open, setOpen] = useState(false)
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false)
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({})
  const anchorRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!sklandInitialized) void loadSkland(true)
  }, [sklandInitialized, loadSkland])

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const configured = Boolean(sklandStatus?.configured)
  const accounts = useMemo(() => sklandStatus?.accounts ?? [], [sklandStatus?.accounts])
  const accountCount = accounts.length || (configured ? 1 : 0)
  const avatarCharId = configured
    ? resolveAvatarCharId(
        sklandStatus?.profile?.avatarType,
        sklandStatus?.profile?.avatarId,
        sklandStatus?.profile?.secretaryCharId,
      )
    : null
  const avatarFailed = avatarCharId !== null && Boolean(failedAvatars[avatarCharId])

  const displayName = user?.displayName?.trim() || user?.username || '博士'
  const username = user?.username || ''
  const isAdmin = user?.role === 'admin'
  const roleLabel = isAdmin ? '管理员' : '成员'
  const initial = displayName.slice(0, 1).toUpperCase() || '博'

  const triggerLabel = `${displayName}（账号菜单）`
  const triggerTooltip = username
    ? `${displayName} (@${username}) · ${roleLabel}${configured && sklandStatus?.nickname ? ` · 森空岛：${sklandStatus.nickname}` : ''}`
    : displayName

  const triggerIcon = configured && avatarCharId && !avatarFailed ? (
    <span className="la-pluma-account-avatar-wrap">
      <img
        src={getOperatorAvatarUrl(avatarCharId)}
        alt=""
        width={30}
        height={30}
        decoding="async"
        className="la-pluma-account-avatar"
        onError={() => setFailedAvatars(prev => ({ ...prev, [avatarCharId]: true }))}
      />
      {accountCount > 1 ? (
        <span className="la-pluma-account-count-badge" aria-hidden="true">
          {accountCount}
        </span>
      ) : (
        <span className={`la-pluma-account-dot${sklandPending ? ' is-syncing' : ''}`} aria-hidden="true" />
      )}
    </span>
  ) : (
    <span className="la-pluma-account-avatar-wrap is-fallback">
      <span className="la-pluma-account-initial" aria-hidden="true">
        {initial}
      </span>
      {configured ? (
        accountCount > 1 ? (
          <span className="la-pluma-account-count-badge" aria-hidden="true">
            {accountCount}
          </span>
        ) : (
          <span className={`la-pluma-account-dot${sklandPending ? ' is-syncing' : ''}`} aria-hidden="true" />
        )
      ) : null}
    </span>
  )

  const handleOpenSklandManager = () => {
    setOpen(false)
    setAccountModalOpen(true)
    void loadSkland(true)
  }

  const handleSwitchSkland = async (item: SklandAccountSummary) => {
    if (item.active || sklandPending !== null) return
    const ok = await selectAccount(item.id)
    if (ok) {
      setGlobalMessage(`已切换森空岛账号：${item.nickname || item.uid}`, 'success')
      setOpen(false)
    }
  }

  const handleQuickSync = async () => {
    if (sklandPending !== null) return
    const ok = await syncSkland()
    if (ok) setGlobalMessage('森空岛数据已同步', 'success')
  }

  const handleOpenSecuritySettings = () => {
    setOpen(false)
    try {
      localStorage.setItem('laPlumaConfigSection', 'system')
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent('la-pluma-config-section', { detail: 'system' }))
    setActiveTab('config')
  }

  const handleConfirmLogout = async () => {
    setLogoutConfirmOpen(false)
    setOpen(false)
    useSklandStore.getState().reset()
    await logout()
  }

  return (
    <>
      <div ref={anchorRef} className="la-pluma-user-menu-anchor">
        <ReactBitsGlassButton
          type="button"
          tint="auto"
          borderRadius={25}
          iconOnly
          className={`link lg-button la-pluma-account-trigger h-11 w-11 !px-0${configured ? ' is-configured' : ''}`}
          aria-label={triggerLabel}
          aria-haspopup="menu"
          aria-expanded={open}
          title={triggerTooltip}
          onClick={() => {
            setOpen(prev => {
              const next = !prev
              if (next) void loadSkland(true)
              return next
            })
          }}
        >
          {triggerIcon}
        </ReactBitsGlassButton>

        {open && (
          <div
            role="menu"
            aria-label="当前账号菜单"
            className="la-pluma-user-menu-popover"
          >
            {/* Section 1: Project User Profile */}
            <div className="la-pluma-user-menu-header">
              <div className="la-pluma-user-menu-avatar" aria-hidden="true">
                {initial}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-semibold text-primary">
                    {displayName}
                  </span>
                  <span
                    className={`inline-flex shrink-0 items-center gap-0.5 rounded-[var(--app-radius-pill)] px-1.5 py-0.5 text-[10px] font-semibold ${
                      isAdmin
                        ? 'brand-chip'
                        : 'bg-[var(--app-surface-muted)] text-secondary'
                    }`}
                  >
                    {isAdmin ? <Crown size={10} aria-hidden="true" /> : <ShieldCheck size={10} aria-hidden="true" />}
                    {roleLabel}
                  </span>
                </div>
                {username ? (
                  <div className="mt-0.5 truncate text-xs text-tertiary">@{username}</div>
                ) : null}
              </div>
            </div>

            <div className="la-pluma-user-menu-divider" role="separator" />

            {/* Section 2: Connected Skland Accounts */}
            <div className="la-pluma-user-menu-section">
              <div className="la-pluma-user-menu-section-head">
                <span className="text-[11px] font-medium text-tertiary">
                  森空岛账号{accountCount > 0 ? ` (${accountCount})` : ''}
                </span>
                {configured ? (
                  <button
                    type="button"
                    className="la-pluma-user-menu-mini-btn"
                    onClick={() => void handleQuickSync()}
                    disabled={sklandPending !== null}
                    aria-label="立即同步当前森空岛账号"
                  >
                    <RefreshCw
                      size={12}
                      className={sklandPending === 'sync' ? 'motion-safe:animate-spin' : undefined}
                      aria-hidden="true"
                    />
                    <span>{sklandPending === 'sync' ? '同步中' : '同步'}</span>
                  </button>
                ) : null}
              </div>

              {accounts.length > 0 ? (
                <div className="space-y-1">
                  {accounts.map(item => {
                    const itemAvatar = resolveAvatarCharId(item.avatarType, item.avatarId, item.secretaryCharId)
                    const itemFailed = itemAvatar ? Boolean(failedAvatars[itemAvatar]) : false
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={item.active}
                        className={`la-pluma-user-menu-skland-row${item.active ? ' is-active' : ''}`}
                        disabled={sklandPending !== null}
                        onClick={() => void handleSwitchSkland(item)}
                      >
                        <span className="la-pluma-user-menu-skland-avatar" aria-hidden="true">
                          {itemAvatar && !itemFailed ? (
                            <img
                              src={getOperatorAvatarUrl(itemAvatar)}
                              alt=""
                              width={28}
                              height={28}
                              className="h-full w-full object-cover"
                              onError={() => setFailedAvatars(prev => ({ ...prev, [itemAvatar]: true }))}
                            />
                          ) : (
                            <Users size={13} className="text-secondary" />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 text-left">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-primary">
                              {item.nickname || '博士'}
                            </span>
                            {item.channel ? (
                              <span className="shrink-0 rounded-[var(--app-radius-pill)] bg-[var(--app-surface-muted)] px-1.5 py-0.5 text-[10px] text-tertiary">
                                {item.channel}
                              </span>
                            ) : null}
                          </span>
                          <span className="block truncate text-[11px] tabular-nums text-tertiary">
                            {item.sanity ? `理智 ${item.sanity.current}/${item.sanity.max}` : `UID ${item.uid}`}
                          </span>
                        </span>
                        {item.active ? (
                          <Check size={14} className="shrink-0 text-[var(--app-accent)]" aria-hidden="true" />
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              ) : configured && sklandStatus ? (
                <div className="la-pluma-user-menu-skland-row is-active">
                  <span className="la-pluma-user-menu-skland-avatar" aria-hidden="true">
                    <Users size={13} className="text-secondary" />
                  </span>
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-xs font-medium text-primary">
                      {sklandStatus.nickname || '博士'}
                    </span>
                    <span className="block truncate text-[11px] tabular-nums text-tertiary">
                      {sklandStatus.sanity
                        ? `理智 ${sklandStatus.sanity.current}/${sklandStatus.sanity.max}`
                        : `UID ${sklandStatus.uid || ''}`}
                    </span>
                  </span>
                  <Check size={14} className="shrink-0 text-[var(--app-accent)]" aria-hidden="true" />
                </div>
              ) : (
                <div className="px-2 py-1.5 text-xs text-tertiary">
                  尚未绑定森空岛账号
                </div>
              )}

              <button
                type="button"
                role="menuitem"
                className="la-pluma-user-menu-item mt-1"
                onClick={handleOpenSklandManager}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {configured ? <Users size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                  <span className="truncate">{configured ? '管理森空岛账号' : '绑定森空岛账号'}</span>
                </span>
                <ChevronRight size={13} className="shrink-0 text-tertiary" aria-hidden="true" />
              </button>
            </div>

            <div className="la-pluma-user-menu-divider" role="separator" />

            {/* Section 3: Account Security Settings & Logout */}
            <div className="la-pluma-user-menu-section">
              <button
                type="button"
                role="menuitem"
                className="la-pluma-user-menu-item"
                onClick={handleOpenSecuritySettings}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Settings2 size={14} aria-hidden="true" />
                  <span className="truncate">{isAdmin ? '账号、安全与成员设置' : '账号与安全设置'}</span>
                </span>
                <ChevronRight size={13} className="shrink-0 text-tertiary" aria-hidden="true" />
              </button>

              <button
                type="button"
                role="menuitem"
                className="la-pluma-user-menu-item is-danger"
                onClick={() => {
                  setOpen(false)
                  setLogoutConfirmOpen(true)
                }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Power size={14} aria-hidden="true" />
                  <span>退出登录</span>
                </span>
              </button>
            </div>
          </div>
        )}
      </div>

      <SklandAccountModal />

      <ConfirmDialog
        isOpen={logoutConfirmOpen}
        onClose={() => setLogoutConfirmOpen(false)}
        onConfirm={() => void handleConfirmLogout()}
        title="退出 La Pluma"
        message="将退出当前设备的登录状态并返回登录页；已绑定的森空岛账号和本地配置均会保留。"
        confirmText="退出登录"
        variant="danger"
      />
    </>
  )
}
