import type { ComponentType, SVGProps } from 'react'
import { Cpu, HardDrive, Memorychip, Thermometer } from '@/icons'
import { SmoothPanel, TruncatedText } from './common'
import { SpringCard, SpringLayoutGroup, SpringPresence, useBreakpointReflowKey } from '@/components/motion'
import type { DeviceStats } from '@/state'

const TEMP_MIN = 20
const TEMP_MAX = 60
const TELEMETRY_REFLOW_QUERIES = [
  '(min-height: 1080px) and (max-aspect-ratio: 11/10)',
  '(min-height: 1440px) and (max-aspect-ratio: 4/5)',
] as const

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))

type AlertTone = 'normal' | 'warning' | 'danger'
type IconComp = ComponentType<SVGProps<SVGSVGElement> & { strokeWidth?: number }>

function usageTone(pct?: number | null): { tone: AlertTone; badge?: string } {
  if (pct == null) return { tone: 'normal' }
  if (pct >= 90) return { tone: 'danger', badge: '紧张' }
  if (pct >= 75) return { tone: 'warning', badge: '偏高' }
  return { tone: 'normal' }
}

function thermalProfile(temp?: number | null): { tone: AlertTone; badge?: string; ratio: number | null } {
  if (temp == null || !Number.isFinite(temp)) return { tone: 'normal', ratio: null }
  const ratio = clamp01((temp - TEMP_MIN) / (TEMP_MAX - TEMP_MIN))
  if (temp >= 50) return { tone: 'danger', badge: '高温', ratio }
  if (temp >= 45) return { tone: 'warning', badge: '偏热', ratio }
  return { tone: 'normal', ratio }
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

function StatusPill({ label, tone }: { label: string; tone: AlertTone }) {
  return (
    <span className={`dashboard-device-status is-${tone}`}>
      <span className="dashboard-device-status-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  )
}

function DeviceHead({ label, Icon, badge, tone }: { label: string; Icon: IconComp; badge?: string; tone: AlertTone }) {
  return (
    <div className="dashboard-device-head">
      <span className={`dashboard-device-icon-well is-${tone}`} aria-hidden="true">
        <Icon className="dashboard-device-glyph" strokeWidth={1.75} />
      </span>
      <span className="dashboard-device-label">{label}</span>
      <SpringPresence show={Boolean(badge)} preset="scaleFade" spring="snappy" as="span" className="inline-flex">
        {badge ? <StatusPill label={badge} tone={tone} /> : null}
      </SpringPresence>
    </div>
  )
}

function UsageGauge({ ratio, tone }: { ratio: number | null; tone: AlertTone }) {
  const active = ratio != null
  const pct = active ? clamp01(ratio) * 100 : 0
  return (
    <div className={`dashboard-device-meter is-${tone}`} aria-hidden="true">
      <div className="dashboard-device-meter-track">
        <div className="dashboard-device-meter-ticks">
          <span />
          <span />
          <span />
        </div>
        {active && pct > 0 && (
          <div className="dashboard-device-meter-fill" style={{ width: `${pct.toFixed(1)}%` }} />
        )}
      </div>
    </div>
  )
}

export default function DeviceTelemetryStrip({ stats, temperatureHistory }: { stats: DeviceStats; temperatureHistory: number[] }) {
  const reflowKey = useBreakpointReflowKey(TELEMETRY_REFLOW_QUERIES)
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
    <SpringLayoutGroup id="dashboard-telemetry">
      <div className="dashboard-device-section" aria-label="模拟器硬件状态">
        <div className="dashboard-device-grid">
          {usageCards.map(({ key, label, pct, sub, tone, badge, Icon }) => (
            <SpringCard key={key} className="min-w-0 h-full" layoutDependency={reflowKey}>
              <SmoothPanel
                cornerSize="compact"
                className="dashboard-device-card-shell h-full"
                surfaceClassName={`dashboard-device-card is-${tone}`}
              >
                <DeviceHead label={label} Icon={Icon} badge={badge} tone={tone} />
                <div className="dashboard-device-body">
                  <div className={`dashboard-device-reading ${tone === 'danger' ? 'is-danger' : ''}`}>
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
                <UsageGauge ratio={pct != null ? pct / 100 : null} tone={tone} />
              </SmoothPanel>
            </SpringCard>
          ))}

          <SpringCard className="min-w-0 h-full" layoutDependency={reflowKey}>
            <SmoothPanel
              cornerSize="compact"
              className="dashboard-device-card-shell h-full"
              surfaceClassName={`dashboard-device-card is-${thermal.tone}`}
              title={tempSub.tooltip}
            >
              <DeviceHead label="温度" Icon={Thermometer} badge={thermal.badge} tone={thermal.tone} />
              <div className="dashboard-device-body">
                <div
                  className={`dashboard-device-reading ${thermal.tone === 'danger' ? 'is-danger' : ''}`}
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
              <UsageGauge ratio={thermal.ratio} tone={thermal.tone} />
            </SmoothPanel>
          </SpringCard>
        </div>
      </div>
    </SpringLayoutGroup>
  )
}
