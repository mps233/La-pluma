import { useEffect, useState } from 'react'
import { Users } from '@/icons'
import { GlassLiveCardButton } from '@/components/common'
import { getOperatorAvatarUrl } from '@/services/operatorQuotes'
import { useSklandStore } from '@/state'
import SklandAccountModal from './SklandAccountModal'

function resolveAvatarCharId(avatarType?: string, avatarId?: string, secretaryCharId?: string): string | null {
  if (secretaryCharId && secretaryCharId.startsWith('char_')) return secretaryCharId
  if (avatarId && avatarId.startsWith('char_')) return avatarId
  if (avatarType === 'ASSISTANT' && avatarId) return avatarId
  return null
}

export default function SklandAccountButton() {
  const status = useSklandStore(s => s.status)
  const initialized = useSklandStore(s => s.initialized)
  const pending = useSklandStore(s => s.pending)
  const load = useSklandStore(s => s.load)
  const setAccountModalOpen = useSklandStore(s => s.setAccountModalOpen)
  const [failedAvatarCharId, setFailedAvatarCharId] = useState<string | null>(null)

  useEffect(() => {
    if (!initialized) void load(true)
  }, [initialized, load])

  const configured = Boolean(status?.configured)
  const avatarCharId = configured
    ? resolveAvatarCharId(status?.profile?.avatarType, status?.profile?.avatarId, status?.profile?.secretaryCharId)
    : null
  const avatarFailed = avatarCharId !== null && failedAvatarCharId === avatarCharId

  const label = configured
    ? `${status?.nickname || '森空岛账号'}（森空岛账号）`
    : '登录森空岛账号'
  const tooltip = configured
    ? `${status?.nickname || '森空岛账号'}${status?.channel ? ` · ${status.channel}` : ''}`
    : '登录森空岛账号'

  const icon = configured && avatarCharId && !avatarFailed ? (
    <span className="la-pluma-account-avatar-wrap">
      <img
        src={getOperatorAvatarUrl(avatarCharId)}
        alt=""
        width={30}
        height={30}
        decoding="async"
        className="la-pluma-account-avatar"
        onError={() => setFailedAvatarCharId(avatarCharId)}
      />
      <span className={`la-pluma-account-dot${pending ? ' is-syncing' : ''}`} aria-hidden="true" />
    </span>
  ) : configured ? (
    <span className="la-pluma-account-avatar-wrap is-fallback">
      <span className="la-pluma-account-initial" aria-hidden="true">
        {(status?.nickname || '博').slice(0, 1)}
      </span>
      <span className={`la-pluma-account-dot${pending ? ' is-syncing' : ''}`} aria-hidden="true" />
    </span>
  ) : (
    <Users strokeWidth={1.85} aria-hidden="true" />
  )

  return (
    <>
      <GlassLiveCardButton
        type="button"
        className={`link la-pluma-account-trigger h-11 w-11${configured ? ' is-configured' : ''}`}
        aria-label={label}
        title={tooltip}
        onClick={() => {
          setAccountModalOpen(true)
          void load(true)
        }}
        icon={icon}
      />
      <SklandAccountModal />
    </>
  )
}
