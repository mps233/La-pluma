// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { normalizeBone, type ResponsiveBones } from 'boneyard-js'
import { Skeleton } from '@/components/common/BoneyardSkeleton'
import './registry'

const boneModules = import.meta.glob<ResponsiveBones>('./*.bones.json', { eager: true, import: 'default' })

afterEach(cleanup)

const REGISTERED_SKELETONS = [
  'page-dashboard',
  'dashboard-device-strip',
  'page-automation',
  'automation-sequence',
  'automation-editor',
  'page-combat',
  'page-roguelike',
  'page-training',
  'mastery-catalog',
  'training-operators',
  'page-tools',
  'page-logs',
  'page-statistics',
  'drop-records',
  'page-config',
  'config-core-version',
  'config-resource-status',
  'config-cli-version',
  'desktop-app-info',
] as const

describe('boneyard skeleton registry', () => {
  it('registers responsive bones for all application pages and loading sections', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })

    for (const name of REGISTERED_SKELETONS) {
      const { container, unmount } = render(
        <Skeleton name={name} loading select="viewport">
          <div>loaded content</div>
        </Skeleton>,
      )

      const host = container.querySelector(`[data-boneyard="${name}"]`)
      expect(host?.getAttribute('aria-busy')).toBe('true')
      expect(container.querySelector('[data-boneyard-overlay]')).not.toBeNull()
      expect(container.querySelectorAll('[data-boneyard-bone]').length).toBeGreaterThan(0)
      unmount()
    }
  })

  it('reveals real children once loading completes', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })

    const { container } = render(
      <Skeleton name="page-dashboard" loading={false} select="viewport">
        <div>控制台内容</div>
      </Skeleton>,
    )

    expect(container.querySelector('[data-boneyard-overlay]')).toBeNull()
    expect(container.querySelector('[data-boneyard-cards]')).toBeNull()
    expect(container.textContent).toContain('控制台内容')
  })

  it('renders surface card frames behind leaf bones for card-based pages and grids', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })

    const cardCases: Array<[string, number]> = [
      ['page-dashboard', 9],
      ['page-automation', 5],
      ['page-combat', 5],
      ['page-config', 5],
      ['dashboard-device-strip', 4],
      ['mastery-catalog', 9],
    ]

    for (const [name, expectedCards] of cardCases) {
      const { container, unmount } = render(
        <Skeleton name={name} loading>
          <div>loaded</div>
        </Skeleton>,
      )
      expect(container.querySelectorAll('[data-boneyard-card]')).toHaveLength(expectedCards)
      unmount()
    }
  })

  it('captures non-overlapping leaf bones across every responsive breakpoint', () => {
    const violations: string[] = []
    for (const [file, data] of Object.entries(boneModules)) {
      for (const [bp, snap] of Object.entries(data.breakpoints)) {
        const width = snap.width || 1
        const leaves = snap.bones
          .map(normalizeBone)
          .filter(bone => !bone.c)
          .map(bone => ({
            x1: (bone.x * width) / 100,
            y1: bone.y,
            x2: ((bone.x + bone.w) * width) / 100,
            y2: bone.y + bone.h,
          }))

        for (let i = 0; i < leaves.length; i += 1) {
          for (let j = i + 1; j < leaves.length; j += 1) {
            const a = leaves[i]
            const b = leaves[j]
            const ox = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)
            const oy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1)
            if (ox > 2 && oy > 2) {
              violations.push(`${file}@${bp}: bone #${i} overlaps bone #${j}`)
            }
          }
        }
      }
    }
    expect(violations).toEqual([])
  })
})
