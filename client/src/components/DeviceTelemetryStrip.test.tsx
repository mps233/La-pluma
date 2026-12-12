// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import DeviceTelemetryStrip from './DeviceTelemetryStrip'

afterEach(cleanup)

describe('DeviceTelemetryStrip', () => {
  it('renders precision icon medallions, calibrated usage gauges, and thermal scale', () => {
    const { container } = render(
      <DeviceTelemetryStrip
        stats={{
          cpuPct: 7,
          load1m: 1.3,
          memPct: 94,
          memUsed: '5.5G',
          memTotal: '5.8G',
          diskPct: 16,
          diskUsed: '20G',
          diskTotal: '125G',
          temp: 36,
        }}
        temperatureHistory={[36, 36, 36]}
      />,
    )

    expect(container.querySelectorAll('.dashboard-device-card-shell')).toHaveLength(4)
    expect(container.querySelectorAll('.dashboard-device-icon-well')).toHaveLength(4)
    expect(container.querySelectorAll('.dashboard-device-meter-track')).toHaveLength(4)
    expect(container.querySelectorAll('.dashboard-device-meter-ticks')).toHaveLength(4)
    expect(container.querySelectorAll('.dashboard-device-meter-fill')).toHaveLength(4)
    expect(screen.getByText('负载 1.3')).toBeTruthy()
    expect(screen.getByText('5.5G / 5.8G')).toBeTruthy()
    expect(screen.getByText('20G / 125G')).toBeTruthy()
    expect(screen.getByText('紧张')).toBeTruthy()
    expect(screen.getByText('恒温稳定')).toBeTruthy()
    expect(container.querySelector('.dashboard-device-thermal-marker')).toBeNull()
    expect(container.querySelector('.dashboard-device-thermal-range')).toBeNull()
  })

  it('shows warning badge when temperature is elevated and handles missing readings cleanly', () => {
    const { rerender, container } = render(
      <DeviceTelemetryStrip
        stats={{ cpuPct: 80, memPct: 40, diskPct: 20, temp: 47 }}
        temperatureHistory={[43, 45, 47]}
      />,
    )

    expect(screen.getByText('偏高')).toBeTruthy()
    expect(screen.getByText('偏热')).toBeTruthy()
    expect(screen.getByText('波动 43°–47°')).toBeTruthy()

    rerender(<DeviceTelemetryStrip stats={{}} temperatureHistory={[]} />)
    expect(screen.getByText('等待采样')).toBeTruthy()
    expect(container.querySelectorAll('.dashboard-device-meter-fill')).toHaveLength(0)
  })
})
