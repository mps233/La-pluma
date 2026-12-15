import { useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  ChevronRight,
  FlaskConical,
  RefreshCw,
  Sparkles,
  Users,
} from '@/icons'
import { getOperatorAvatarUrl } from '@/services/operatorQuotes'
import { useSklandStore, useStatusStore } from '@/state'
import { formatRemainingDuration } from '@/utils/format'
import { computeLiveSanity } from '@/utils/sklandSanity'

function resolveAvatarCharId(avatarType?: string, avatarId?: string, secretaryCharId?: string): string | null {
  if (secretaryCharId && secretaryCharId.startsWith('char_')) return secretaryCharId
  if (avatarId && avatarId.startsWith('char_')) return avatarId
  if (avatarType === 'ASSISTANT' && avatarId) return avatarId
  return null
}

interface PulseChip {
  key: string
  label: string
  value: string
  tone: 'default' | 'done' | 'warn' | 'accent'
}

export default function DashboardDoctorStrip() {
  const status = useSklandStore(s => s.status)
  const pending = useSklandStore(s => s.pending)
  const sync = useSklandStore(s => s.sync)
  const setAccountModalOpen = useSklandStore(s => s.setAccountModalOpen)
  const setGlobalMessage = useStatusStore(s => s.setMessage)

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [failedAvatarId, setFailedAvatarId] = useState<string | null>(null)

  const configured = Boolean(status?.configured)
  const liveSanity = useMemo(
    () => (configured ? computeLiveSanity(status?.sanity, nowMs) : null),
    [configured, status?.sanity, nowMs],
  )

  useEffect(() => {
    if (!configured || !liveSanity || liveSanity.isFull) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [configured, liveSanity])

  const pulses = useMemo<PulseChip[]>(() => {
    if (!configured || !status) return []
    const items: PulseChip[] = []
    if (status.routine && status.routine.dailyTotal > 0) {
      const done = status.routine.dailyCurrent >= status.routine.dailyTotal
      items.push({
        key: 'daily',
        label: '日常',
        value: `${status.routine.dailyCurrent}/${status.routine.dailyTotal}`,
        tone: done ? 'done' : 'default',
      })
    }
    if (status.routine && status.routine.weeklyTotal > 0) {
      const done = status.routine.weeklyCurrent >= status.routine.weeklyTotal
      items.push({
        key: 'weekly',
        label: '周常',
        value: `${status.routine.weeklyCurrent}/${status.routine.weeklyTotal}`,
        tone: done ? 'done' : 'default',
      })
    }
    if (status.campaign && status.campaign.total > 0) {
      const done = status.campaign.current >= status.campaign.total
      items.push({
        key: 'campaign',
        label: '剿灭',
        value: `${status.campaign.current}/${status.campaign.total}`,
        tone: done ? 'done' : 'default',
      })
    }
    if (status.building && status.building.laborMax > 0) {
      const full = status.building.laborCurrent >= status.building.laborMax
      items.push({
        key: 'labor',
        label: '无人机',
        value: `${status.building.laborCurrent}/${status.building.laborMax}`,
        tone: full ? 'warn' : 'default',
      })
    }
    if (status.building && status.building.tiredCount > 0) {
      items.push({
        key: 'tired',
        label: '疲劳干员',
        value: `${status.building.tiredCount}`,
        tone: 'warn',
      })
    }
    if (status.building && status.building.recruitReady > 0) {
      items.push({
        key: 'recruit',
        label: '公招可领',
        value: `${status.building.recruitReady}`,
        tone: 'accent',
      })
    }
    return items
  }, [configured, status])

  if (!configured || !status) {
    return (
      <div className="dashboard-flow-doctor-wrap">
        <button
          type="button"
          className="dashboard-flow-doctor-empty"
          onClick={() => setAccountModalOpen(true)}
        >
          <span className="dashboard-flow-doctor-empty-icon" aria-hidden="true">
            <FlaskConical className="h-4 w-4" strokeWidth={1.9} />
          </span>
          <span className="min-w-0 flex-1 truncate text-left text-xs font-medium text-secondary">
            关联森空岛账号，实时查看博士名片、理智恢复与基建动态
          </span>
          <span className="dashboard-flow-doctor-empty-cta">
            <span>去绑定</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </button>
      </div>
    )
  }

  const nickname = status.nickname || '博士'
  const level = status.profile?.level
  const channel = status.channel
  const uid = status.uid
  const accountCount = status.accounts?.length ?? 1
  const avatarCharId = resolveAvatarCharId(
    status.profile?.avatarType,
    status.profile?.avatarId,
    status.profile?.secretaryCharId,
  )
  const showAvatar = Boolean(avatarCharId) && failedAvatarId !== avatarCharId
  const syncing = pending === 'sync'

  const sanityTone = liveSanity?.isFull ? 'is-full' : liveSanity?.isHigh ? 'is-high' : ''
  const sanityHint = !liveSanity
    ? '等待同步理智'
    : liveSanity.isFull
      ? '理智已回满'
      : `${formatRemainingDuration(liveSanity.remainSecs)}后回满${liveSanity.fullAtLabel ? ` · ${liveSanity.fullAtLabel}` : ''}`

  const handleSync = async () => {
    if (pending !== null) return
    const ok = await sync()
    if (ok) {
      setNowMs(Date.now())
      setGlobalMessage('森空岛状态已同步', 'success')
    }
  }

  return (
    <div className="dashboard-flow-doctor-wrap">
      <div className={`dashboard-flow-doctor ${sanityTone}`}>
        <div className="dashboard-flow-doctor-main">
          <button
            type="button"
            className="dashboard-flow-doctor-identity"
            onClick={() => setAccountModalOpen(true)}
            title="管理或切换森空岛账号"
          >
            <span className="dashboard-flow-doctor-avatar" aria-hidden="true">
              {showAvatar && avatarCharId ? (
                <img
                  src={getOperatorAvatarUrl(avatarCharId)}
                  alt=""
                  width={40}
                  height={40}
                  decoding="async"
                  className="h-full w-full object-cover"
                  onError={() => setFailedAvatarId(avatarCharId)}
                />
              ) : (
                <span className="dashboard-flow-doctor-initial">{nickname.slice(0, 1)}</span>
              )}
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-bold tracking-tight text-primary">
                  {nickname}
                </span>
                {level ? (
                  <span className="dashboard-flow-doctor-badge is-level tabular-nums">
                    Lv.{level}
                  </span>
                ) : null}
                {channel ? (
                  <span className="dashboard-flow-doctor-badge">
                    {channel}
                  </span>
                ) : null}
                {accountCount > 1 ? (
                  <span className="dashboard-flow-doctor-badge is-multi">
                    <Users className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>{accountCount}</span>
                  </span>
                ) : null}
              </span>
              <span className="dashboard-flow-doctor-meta mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] tabular-nums text-tertiary">
                {uid ? <span>UID {uid}</span> : null}
                {status.profile?.mainStageProgress ? (
                  <>
                    {uid ? <span aria-hidden="true">·</span> : null}
                    <span>主线 {status.profile.mainStageProgress}</span>
                  </>
                ) : null}
              </span>
            </span>
          </button>

          <div className="dashboard-flow-doctor-sanity">
            <div className="dashboard-flow-sanity-readout">
              <div className="flex items-baseline justify-end gap-1">
                <FlaskConical className={`dashboard-flow-sanity-icon ${sanityTone}`} aria-hidden="true" />
                {liveSanity ? (
                  <>
                    <strong className={`dashboard-flow-sanity-current ${sanityTone}`}>
                      {liveSanity.current}
                    </strong>
                    <span className="dashboard-flow-sanity-max">/{liveSanity.max}</span>
                  </>
                ) : (
                  <span className="text-xs font-medium text-secondary">待同步</span>
                )}
              </div>
              <div className={`dashboard-flow-sanity-hint ${sanityTone}`}>
                {sanityHint}
              </div>
            </div>

            <button
              type="button"
              className="dashboard-flow-doctor-sync"
              onClick={() => void handleSync()}
              disabled={pending !== null}
              aria-label="同步森空岛状态"
              title="立即同步森空岛理智与状态"
            >
              <RefreshCw
                className={`h-3.5 w-3.5${syncing ? ' motion-safe:animate-spin' : ''}`}
                strokeWidth={2}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {liveSanity && (
          <div
            className="dashboard-flow-sanity-track"
            role="progressbar"
            aria-label="当前理智"
            aria-valuemin={0}
            aria-valuemax={liveSanity.max}
            aria-valuenow={liveSanity.current}
            aria-valuetext={`${liveSanity.current}/${liveSanity.max}（${sanityHint}）`}
          >
            <span
              className={`dashboard-flow-sanity-fill ${sanityTone}`}
              style={{ width: `${liveSanity.percent}%` }}
            />
          </div>
        )}

        {(pulses.length > 0 || status.training) && (
          <div className="dashboard-flow-doctor-pulses">
            {pulses.map(item => (
              <span key={item.key} className={`dashboard-flow-pulse-chip is-${item.tone}`}>
                {item.tone === 'done' && <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />}
                <span>{item.label}</span>
                <strong className="tabular-nums">{item.value}</strong>
              </span>
            ))}
            {status.training && status.training.remainSecs > 0 ? (
              <span className="dashboard-flow-pulse-chip is-accent">
                <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  训练室 · {status.training.traineeName || status.training.traineeId || '进行中'}
                </span>
                <strong className="tabular-nums">{formatRemainingDuration(status.training.remainSecs)}</strong>
              </span>
            ) : null}
          </div>
        )}
      </div>
    </div>
  )
}
