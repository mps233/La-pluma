// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { inferEnvironment } from 'iphone-geometry'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { drawerPath } from './drawer-geometry'
import { RoundedDrawerProvider } from './provider'
import { RoundedDrawer, RoundedDrawerContent } from './rounded-drawer'
import { canMatchScreenCorners, canRenderUnderToolbar } from './screen-alignment'

afterEach(() => {
  cleanup()
  document.documentElement.classList.remove('drawer-under-toolbar')
  vi.restoreAllMocks()
})

function mockMatchMedia(matchesMap: Record<string, boolean>) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: Boolean(matchesMap[query]),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

describe('rounded-drawer screen corner matching', () => {
  const standaloneIPhoneEnv = inferEnvironment(
    { width: 402, height: 874, dpr: 3 },
    {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
      portrait: true,
      largeViewportHeight: 874,
      smallViewportHeight: 874,
      viewportWidth: 402,
      visualViewportHeight: 874,
      visualViewportOffsetTop: 0,
      standalone: true,
    },
  )

  it('enables physical screen corners in iOS Standalone PWA without enabling Safari under-toolbar mode', () => {
    expect(standaloneIPhoneEnv.device.isIPhone).toBe(true)
    expect(standaloneIPhoneEnv.hasCornerData).toBe(true)
    expect(standaloneIPhoneEnv.profile).not.toBeNull()
    expect(canRenderUnderToolbar(standaloneIPhoneEnv)).toBe(false)
    expect(canMatchScreenCorners(standaloneIPhoneEnv, { standalone: true })).toBe(true)
    expect(canMatchScreenCorners(standaloneIPhoneEnv, { standalone: false })).toBe(false)
  })

  it('draws physical screen-matched bottom corners in Standalone PWA while keeping the drawer viewport-contained', () => {
    mockMatchMedia({
      '(display-mode: standalone)': true,
      '(prefers-reduced-motion: reduce)': true,
    })

    const offsetWidthSpy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(386)
    const offsetHeightSpy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(520)

    try {
      render(
        <RoundedDrawerProvider environment={standaloneIPhoneEnv}>
          <RoundedDrawer open>
            <RoundedDrawerContent>
              <p>PWA 抽屉内容</p>
            </RoundedDrawerContent>
          </RoundedDrawer>
        </RoundedDrawerProvider>,
      )

      expect(document.documentElement.classList.contains('drawer-under-toolbar')).toBe(false)
      expect(document.querySelector('.rd-drawer-layer')?.classList.contains('rd-screen-aligned')).toBe(false)

      const path = document.querySelector('.rd-drawer-surface path')?.getAttribute('d')
      const expectedScreenMatched = drawerPath(386, 520, standaloneIPhoneEnv.profile!, 8, false, true)
      const fallbackPath = drawerPath(386, 520, standaloneIPhoneEnv.profile!, 8, false, false)

      expect(path).toBe(expectedScreenMatched)
      expect(path).not.toBe(fallbackPath)
    } finally {
      offsetWidthSpy.mockRestore()
      offsetHeightSpy.mockRestore()
    }
  })
})
