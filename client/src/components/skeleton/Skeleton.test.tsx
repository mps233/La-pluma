// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd } from 'node:process'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppTab } from '@/state'
import {
  AutomationEditorSkeleton,
  AutomationSequenceSkeleton,
  ConfigVersionSkeleton,
  DesktopAppInfoSkeleton,
  DeviceTelemetryStripSkeleton,
  DropRecordsSkeleton,
  PAGE_SKELETONS,
  PageSkeletonSuspense,
  SkelBar,
  SkelBlock,
  SkelCircle,
  SkelPill,
  SkeletonGate,
  TrainingCatalogSkeleton,
} from './index'

afterEach(cleanup)

describe('card-aligned skeleton system', () => {
  const pageCases: Array<[AppTab, string]> = [
    ['dashboard', '.dashboard-flow-layout'],
    ['automation', '.automation-workspace-grid'],
    ['combat', '.combat-mode-panels'],
    ['roguelike', '.roguelike-mode-panels'],
    ['training', '.training-workspace-grid'],
    ['tools', '.tools-workspace-grid'],
    ['logs', '.log-workspace-grid'],
    ['statistics', '.data-readout-grid'],
    ['config', '.config-workspace-grid'],
  ]

  it.each(pageCases)('renders card-aligned %s page skeleton with real layout grid', (tab, gridSelector) => {
    const PageSkeleton = PAGE_SKELETONS[tab]
    const { container } = render(<PageSkeleton />)

    expect(container.querySelector('.app-page')?.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector(gridSelector)).not.toBeNull()
    expect(container.querySelectorAll('.app-card, .smooth-panel-shell').length).toBeGreaterThan(0)
    expect(container.querySelectorAll('.skel-surface').length).toBeGreaterThan(0)
  })

  it('renders all 7 section skeletons with aligned layout classes', () => {
    const sections = [
      { element: <DeviceTelemetryStripSkeleton />, selector: '.dashboard-device-grid' },
      { element: <AutomationSequenceSkeleton />, selector: '.automation-sequence-list' },
      { element: <AutomationEditorSkeleton />, selector: '.automation-editor-content' },
      { element: <TrainingCatalogSkeleton />, selector: '.training-operator-grid' },
      { element: <DropRecordsSkeleton />, selector: '.drop-records-panels-grid' },
      { element: <ConfigVersionSkeleton variant="core" />, selector: '.skel-surface' },
      { element: <ConfigVersionSkeleton variant="resource" />, selector: '.skel-surface' },
      { element: <ConfigVersionSkeleton variant="cli" />, selector: '.skel-surface' },
      { element: <DesktopAppInfoSkeleton />, selector: '.surface-soft' },
    ]

    for (const { element, selector } of sections) {
      const { container, unmount } = render(element)
      expect(container.querySelector(selector)).not.toBeNull()
      expect(container.querySelectorAll('.skel-surface').length).toBeGreaterThan(0)
      unmount()
    }
  })

  it('renders decorative skeleton primitives as aria-hidden', () => {
    const { container } = render(
      <div>
        <SkelBar width="60%" />
        <SkelBlock height="3rem" radius="lg" />
        <SkelCircle size="2rem" />
        <SkelPill width="5rem" />
      </div>,
    )

    const items = container.querySelectorAll('.skel-surface')
    expect(items).toHaveLength(4)
    for (const item of items) {
      expect(item.getAttribute('aria-hidden')).toBe('true')
    }
  })

  it('transitions SkeletonGate cleanly from aria-busy skeleton to revealed content', () => {
    const { container, rerender } = render(
      <SkeletonGate loading fill label="正在加载数据" skeleton={<SkelBar width="50%" />}>
        <p>实时内容</p>
      </SkeletonGate>,
    )

    const status = screen.getByRole('status', { name: '正在加载数据' })
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(status.classList.contains('skel-fill')).toBe(true)
    expect(screen.queryByText('实时内容')).toBeNull()

    rerender(
      <SkeletonGate loading={false} fill label="正在加载数据" skeleton={<SkelBar width="50%" />}>
        <p>实时内容</p>
      </SkeletonGate>,
    )

    expect(screen.getByText('实时内容')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    expect(container.querySelector('.skel-content-reveal')).not.toBeNull()
  })

  it('drops the one-shot reveal class after it settles so hidden workspaces do not replay it', () => {
    vi.useFakeTimers()
    try {
      const { container, rerender } = render(
        <SkeletonGate loading skeleton={<SkelBar width="50%" />}>
          <p>实时内容</p>
        </SkeletonGate>,
      )

      rerender(
        <SkeletonGate loading={false} skeleton={<SkelBar width="50%" />}>
          <p>实时内容</p>
        </SkeletonGate>,
      )

      expect(container.querySelector('.skel-content-reveal')).not.toBeNull()
      act(() => { vi.advanceTimersByTime(300) })
      expect(container.querySelector('.skel-content-reveal')).toBeNull()
      expect(container.querySelector('.skel-host')?.textContent).toContain('实时内容')
    } finally {
      vi.useRealTimers()
    }
  })

  it('adds zero extra wrapper when SkeletonGate starts already loaded without layout flags', () => {
    const { container } = render(
      <SkeletonGate loading={false} skeleton={<SkelBar />}>
        <section className="direct-child">直接渲染</section>
      </SkeletonGate>,
    )

    expect(container.firstElementChild?.className).toBe('direct-child')
    expect(container.querySelector('.skel-host')).toBeNull()
  })

  it('shows the matching page skeleton while a lazy child suspends in PageSkeletonSuspense', () => {
    const neverResolves = new Promise<never>(() => {})
    function SuspendedChild(): never {
      throw neverResolves
    }

    const { container } = render(
      <PageSkeletonSuspense pageId="automation">
        <SuspendedChild />
      </PageSkeletonSuspense>,
    )

    const status = screen.getByRole('status')
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(status.classList.contains('skel-page-host')).toBe(true)
    expect(container.querySelector('.automation-workspace-grid')).not.toBeNull()
    expect(container.querySelector('.automation-flow-header')).not.toBeNull()
    expect(container.querySelector('.automation-sequence-footer')).not.toBeNull()
  })

  it('pauses shimmer during window resize and disables motion under prefers-reduced-motion', () => {
    const css = readFileSync(resolve(cwd(), 'src/components/skeleton/skeleton.css'), 'utf8')
    expect(css).toContain("html[data-window-resizing='true']")
    expect(css).toContain('animation-play-state: paused')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toContain(':where(.skel-page-host .automation-sequence-item')
  })
})
