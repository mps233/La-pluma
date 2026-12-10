import { useId, type ComponentType, type CSSProperties, type SVGProps } from 'react'
import { Cpu, HardDrive, Memorychip, Thermometer } from '@/icons'
import { SmoothPanel, TruncatedText } from './common'
import type { DeviceStats } from '@/state'

const DIAL_CENTER = 32
const DIAL_RADIUS = 25
const DIAL_START_DEG = 145
const DIAL_SWEEP_DEG = 250
const DIAL_ARC_LEN = (DIAL_SWEEP_DEG / 360) * 2 * Math.PI * DIAL_RADIUS
const TEMP_MIN = 20
const TEMP_MAX = 60

const polarPoint = (deg: number, r = DIAL_RADIUS) => {
  const rad = (deg * Math.PI) / 180
  return { x: DIAL_CENTER + r * Math.cos(rad), y: DIAL_CENTER + r * Math.sin(rad) }
}

const DIAL_ARC_PATH = (() => {
  const s = polarPoint(DIAL_START_DEG)
  const e = polarPoint(DIAL_START_DEG + DIAL_SWEEP_DEG)
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${DIAL_RADIUS} ${DIAL_RADIUS} 0 1 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`
})()

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))

type ToneKey = 'normal' | 'warning' | 'danger' | 'thermal-cool' | 'thermal-comfort' | 'thermal-warm' | 'thermal-hot' | 'thermal-critical'
type IconComp = ComponentType<SVGProps<SVGSVGElement> & { strokeWidth?: number }>

function usageTone(pct?: number | null): { tone: 'normal' | 'warning' | 'danger'; badge?: string } {
  if (pct == null) return { tone: 'normal' }
  if (pct >= 90) return { tone: 'danger', badge: '紧张' }
  if (pct >= 75) return { tone: 'warning', badge: '偏高' }
  return { tone: 'normal' }
}

function thermalProfile(temp?: number | null): { tone: ToneKey; badge?: string; ratio: number | null } {
  if (temp == null || !Number.isFinite(temp)) return { tone: 'normal', ratio: null }
  const ratio = clamp01((temp - TEMP_MIN) / (TEMP_MAX - TEMP_MIN))
  if (temp < 35) return { tone: 'thermal-cool', badge: '清凉', ratio }
  if (temp < 40) return { tone: 'thermal-comfort', badge: '舒适', ratio }
  if (temp < 45) return { tone: 'thermal-warm', badge: '微温', ratio }
  if (temp < 50) return { tone: 'thermal-hot', badge: '偏热', ratio }
  return { tone: 'thermal-critical', badge: '高温', ratio }
}

function formatTempSub(temp: number | null | undefined, history: number[]): { text: string; tooltip: string } {
  if (temp == null || !Number.isFinite(temp)) return { text: '等待采样', tooltip: '等待设备返回温度采样' }
  const samples = history.filter(Number.isFinite)
  if (samples.length >= 2) {
    const min = Math.min(...samples)
    const max = Math.max(...samples)
    const spread = max - min
    const tooltip = spread >= 0.5
      ? `当前 ${temp}°C · 近期 ${min.toFixed(0)}°–${max.toFixed(0)}°（${samples.length} 次采样）`
      : `当前 ${temp}°C · 持续恒温（${samples.length} 次采样）`
    if (spread >= 1) return { text: `波动 ${Math.round(min)}°–${Math.round(max)}°`, tooltip }
    return { text: '恒温稳定', tooltip }
  }
  return { text: '实时温控', tooltip: `当前温度 ${temp}°C` }
}

function StatusCapsule({ label }: { label: string }) {
  return (
    <span className="dashboard-device-pill">
      <span className="dashboard-device-pill-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  )
}

function UsageDial({ ratio, tone, Icon, gradientId }: { ratio: number; tone: 'normal' | 'warning' | 'danger'; Icon: IconComp; gradientId: string }) {
  const clamped = clamp01(ratio)
  const offset = DIAL_ARC_LEN * (1 - clamped)
  return (
    <div className={`dashboard-device-dial is-${tone}`} aria-hidden="true">
      <svg viewBox="0 0 64 64" className="dashboard-device-dial-svg">
        <defs>
          <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="8" y1="42" x2="56" y2="16">
            <stop offset="0%" className="dashboard-dial-stop-start" />
            <stop offset="100%" className="dashboard-dial-stop-end" />
          </linearGradient>
        </defs>
        <path d={DIAL_ARC_PATH} className="dashboard-device-dial-groove" />
        <path d={DIAL_ARC_PATH} className="dashboard-device-dial-track" />
        {clamped > 0 && (
          <>
            <path
              d={DIAL_ARC_PATH}
              className="dashboard-device-dial-fill"
              stroke={`url(#${gradientId})`}
              style={{ strokeDasharray: DIAL_ARC_LEN, strokeDashoffset: offset }}
            />
            <path
              d={DIAL_ARC_PATH}
              className="dashboard-device-dial-sheen"
              style={{ strokeDasharray: DIAL_ARC_LEN, strokeDashoffset: offset }}
            />
          </>
        )}
      </svg>
      <span className="dashboard-device-lens">
        <Icon className="h-[15px] w-[15px]" strokeWidth={1.75} />
      </span>
    </div>
  )
}

function ThermalDial({ ratio, tone, gradientId }: { ratio: number | null; tone: ToneKey; gradientId: string }) {
  const active = ratio != null
  const clamped = active ? clamp01(ratio) : 0
  const offset = DIAL_ARC_LEN * (1 - clamped)
  const bead = active ? polarPoint(DIAL_START_DEG + clamped * DIAL_SWEEP_DEG) : null
  const dialStyle = active ? { '--thermal-ratio': clamped } as CSSProperties : undefined
  return (
    <div className={`dashboard-device-dial is-thermal is-${tone}`} style={dialStyle} aria-hidden="true">
      <svg viewBox="0 0 64 64" className="dashboard-device-dial-svg">
        <defs>
          <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="8" y1="36" x2="56" y2="36">
            <stop offset="0%" className="dashboard-thermal-stop-0" />
            <stop offset="30%" className="dashboard-thermal-stop-1" />
            <stop offset="56%" className="dashboard-thermal-stop-2" />
            <stop offset="80%" className="dashboard-thermal-stop-3" />
            <stop offset="100%" className="dashboard-thermal-stop-4" />
          </linearGradient>
        </defs>
        <path d={DIAL_ARC_PATH} className="dashboard-device-dial-groove" />
        <path d={DIAL_ARC_PATH} className="dashboard-device-dial-track is-spectrum" stroke={`url(#${gradientId})`} />
        {active && (
          <>
            <path
              d={DIAL_ARC_PATH}
              className="dashboard-device-dial-fill is-spectrum"
              stroke={`url(#${gradientId})`}
              style={{ strokeDasharray: DIAL_ARC_LEN, strokeDashoffset: offset }}
            />
            <path
              d={DIAL_ARC_PATH}
              className="dashboard-device-dial-sheen"
              style={{ strokeDasharray: DIAL_ARC_LEN, strokeDashoffset: offset }}
            />
          </>
        )}
        {bead && (
          <g className="dashboard-thermal-bead" transform={`translate(${bead.x.toFixed(2)} ${bead.y.toFixed(2)})`}>
            <circle r="7.2" className="dashboard-thermal-bead-halo" />
            <circle r="4.1" className="dashboard-thermal-bead-ring" />
            <circle r="1.55" className="dashboard-thermal-bead-core" />
            <circle cx="-1.25" cy="-1.25" r="0.85" className="dashboard-thermal-bead-glint" />
          </g>
        )}
      </svg>
      <span className="dashboard-device-lens is-thermal">
        <Thermometer className="h-[15px] w-[15px]" strokeWidth={1.75} />
      </span>
    </div>
  )
}

export default function DeviceTelemetryStrip({ stats, temperatureHistory }: { stats: DeviceStats; temperatureHistory: number[] }) {
  const uid = useId().replace(/:/g, '')
  const cpu = usageTone(stats.cpuPct)
  const mem = usageTone(stats.memPct)
  const disk = usageTone(stats.diskPct)
  const thermal = thermalProfile(stats.temp)
  const tempSub = formatTempSub(stats.temp, temperatureHistory)

  const usageCards = [
    {
      key: 'cpu',
      label: 'CPU',
      pct: stats.cpuPct,
      sub: stats.load1m != null ? `负载 ${stats.load1m.toFixed(1)}` : '实时负载',
      tone: cpu.tone,
      badge: cpu.badge,
      Icon: Cpu,
    },
    {
      key: 'mem',
      label: '内存',
      pct: stats.memPct,
      sub: `${stats.memUsed ?? '--'} / ${stats.memTotal ?? '--'}`,
      tone: mem.tone,
      badge: mem.badge,
      Icon: Memorychip,
    },
    {
      key: 'disk',
      label: '磁盘',
      pct: stats.diskPct,
      sub: `${stats.diskUsed ?? '--'} / ${stats.diskTotal ?? '--'}`,
      tone: disk.tone,
      badge: disk.badge,
      Icon: HardDrive,
    },
  ] as const

  return (
    <div className="dashboard-device-section" aria-label="模拟器硬件状态">
      <div className="dashboard-device-grid">
        {usageCards.map(({ key, label, pct, sub, tone, badge, Icon }) => (
          <SmoothPanel
            key={key}
            cornerSize="compact"
            className="dashboard-device-card-shell group surface-panel-hover transition-colors"
            surfaceClassName={`dashboard-device-card is-${tone}`}
          >
            <div className="dashboard-device-copy">
              <div className="dashboard-device-head">
                <span className="dashboard-device-label">{label}</span>
                {badge && <StatusCapsule label={badge} />}
              </div>
              <div className={`dashboard-device-reading ${tone !== 'normal' ? `is-${tone}` : ''}`}>
                {pct != null ? (
                  <>
                    <span className="dashboard-device-number">{pct}</span>
                    <span className="dashboard-device-unit">%</span>
                  </>
                ) : (
                  <span className="dashboard-device-number">--</span>
                )}
              </div>
              <TruncatedText as="div" className="dashboard-device-sub" tooltip={sub}>{sub}</TruncatedText>
            </div>
            <UsageDial ratio={pct != null ? pct / 100 : 0} tone={tone} Icon={Icon} gradientId={`${uid}-${key}`} />
          </SmoothPanel>
        ))}

        <SmoothPanel
          cornerSize="compact"
          className="dashboard-device-card-shell group surface-panel-hover transition-colors"
          surfaceClassName={`dashboard-device-card is-thermal is-${thermal.tone}`}
          title={tempSub.tooltip}
        >
          <div className="dashboard-device-copy">
            <div className="dashboard-device-head">
              <span className="dashboard-device-label">温度</span>
              {thermal.badge && <StatusCapsule label={thermal.badge} />}
            </div>
            <div
              className={`dashboard-device-reading ${thermal.tone === 'thermal-critical' ? 'is-danger' : thermal.tone === 'thermal-hot' ? 'is-warning' : ''}`}
              aria-label={stats.temp != null ? `当前温度 ${stats.temp} 摄氏度${thermal.badge ? `，${thermal.badge}` : ''}` : '等待温度采样'}
            >
              {stats.temp != null ? (
                <>
                  <span className="dashboard-device-number">{stats.temp}</span>
                  <span className="dashboard-device-unit">°C</span>
                </>
              ) : (
                <span className="dashboard-device-number">--</span>
              )}
            </div>
            <TruncatedText as="div" className="dashboard-device-sub" tooltip={tempSub.tooltip}>{tempSub.text}</TruncatedText>
          </div>
          <ThermalDial ratio={thermal.ratio} tone={thermal.tone} gradientId={`${uid}-temp`} />
        </SmoothPanel>
      </div>
    </div>
  )
}
