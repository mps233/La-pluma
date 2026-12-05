// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd } from 'node:process'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const indexSource = readFileSync(resolve(cwd(), 'index.html'), 'utf8')
const sourceDocument = new DOMParser().parseFromString(indexSource, 'text/html')
const bootScript = Array.from(sourceDocument.scripts)
  .find(script => !script.type && !script.src)
  ?.textContent ?? ''
const originalMatchMedia = window.matchMedia

function installThemeDocument() {
  document.documentElement.className = 'dark'
  document.documentElement.removeAttribute('style')
  document.head.innerHTML = `
    <meta name="theme-color" media="(prefers-color-scheme: light)" content="#f2f2f7" />
    <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#101318" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />
  `
  document.body.innerHTML = '<div id="root"></div>'
  Object.defineProperty(window.navigator, 'standalone', {
    configurable: true,
    value: false,
  })
}

function runBootScript({ systemDark = false }: { systemDark?: boolean } = {}) {
  window.matchMedia = vi.fn().mockImplementation(query => ({
    matches: query === '(prefers-color-scheme: dark)' && systemDark,
    media: query,
  }))
  window.eval(bootScript)
}

interface ThemeCase {
  storedTheme: string
  systemDark: boolean
  dark: boolean
  background: string
  themeColor: string
}

describe('PWA document boot shell', () => {
  beforeEach(() => {
    window.localStorage.clear()
    installThemeDocument()
  })

  afterAll(() => {
    window.matchMedia = originalMatchMedia
  })

  it('paints a static shell before the module entry can run', () => {
    const bootStyle = sourceDocument.querySelector('#la-pluma-boot-style')
    const root = sourceDocument.querySelector('#root')
    const bootShell = root?.firstElementChild
    const styleIndex = indexSource.indexOf('id="la-pluma-boot-style"')
    const moduleIndex = indexSource.indexOf('src="/src/main.tsx"')

    expect(bootStyle?.textContent).toMatch(/html,\s*body,\s*#root\s*{[^}]*background-color:/s)
    expect(styleIndex).toBeGreaterThan(0)
    expect(moduleIndex).toBeGreaterThan(styleIndex)
    expect(bootShell?.classList.contains('la-pluma-boot')).toBe(true)
    expect(bootShell?.getAttribute('aria-busy')).toBe('true')
  })

  it('matches the live PWA viewport and safe-area rules', () => {
    const bootCss = sourceDocument.querySelector('#la-pluma-boot-style')?.textContent ?? ''
    const themeCss = readFileSync(resolve(cwd(), 'src/ios-theme.css'), 'utf8')

    expect(bootCss).toMatch(/--boot-viewport-height:\s*100dvh/)
    expect(bootCss).not.toMatch(/100lvh/)
    expect(bootCss).toMatch(/@supports not \(height:\s*100dvh\)/)
    expect(bootCss).toMatch(/--boot-bottom-clearance:\s*clamp\([\s\S]*?0\.5rem,[\s\S]*?safe-area-inset-bottom[\s\S]*?1\.25rem[\s\S]*?\)/)
    expect(bootCss).toMatch(/right:\s*max\(var\(--boot-tabbar-side\),\s*env\(safe-area-inset-right/)
    expect(bootCss).toMatch(/left:\s*max\(var\(--boot-tabbar-side\),\s*env\(safe-area-inset-left/)
    expect(bootCss).toMatch(/bottom:\s*var\(--boot-bottom-clearance\)/)
    expect(bootCss).toMatch(/@keyframes la-pluma-boot-sweep/)
    expect(bootCss).toMatch(/prefers-reduced-motion:\s*reduce/)

    expect(themeCss).not.toMatch(/--la-pluma-viewport-height:\s*100lvh/)
    expect(themeCss).not.toMatch(/html\.la-pluma-standalone\s+\.la-pluma-app\s+\.la-pluma-tabbar\s*{[^}]*position:\s*absolute/s)
    expect(themeCss).toMatch(/html\.la-pluma-standalone[\s\S]*?height:\s*100%/)
  })

  it('is replaced by the first React commit', async () => {
    const sourceRoot = sourceDocument.querySelector('#root')
    document.body.innerHTML = sourceRoot?.outerHTML ?? '<div id="root"></div>'
    const rootElement = document.getElementById('root') as HTMLElement
    expect(rootElement?.querySelector('.la-pluma-boot')).toBeTruthy()

    const reactRoot = createRoot(rootElement)
    await act(async () => {
      reactRoot.render(createElement('main', { 'data-react-ready': 'true' }, '已恢复'))
    })

    expect(rootElement?.querySelector('.la-pluma-boot')).toBeNull()
    expect(rootElement?.querySelector('[data-react-ready="true"]')?.textContent).toBe('已恢复')

    await act(async () => reactRoot.unmount())
  })

  it.each([
    { storedTheme: 'light', systemDark: false, dark: false, background: 'rgb(242, 242, 247)', themeColor: '#f2f2f7' },
    { storedTheme: 'dark', systemDark: false, dark: true, background: 'rgb(16, 19, 24)', themeColor: '#101318' },
    { storedTheme: 'system', systemDark: true, dark: true, background: 'rgb(16, 19, 24)', themeColor: '#101318' },
    { storedTheme: 'system', systemDark: false, dark: false, background: 'rgb(242, 242, 247)', themeColor: '#f2f2f7' },
  ])('applies $storedTheme before external assets load', ({ storedTheme, systemDark, dark, background, themeColor }: ThemeCase) => {
    window.localStorage.setItem('ui-storage', JSON.stringify({ state: { theme: storedTheme } }))

    runBootScript({ systemDark })

    expect(document.documentElement.classList.contains('dark')).toBe(dark)
    expect(document.documentElement.style.colorScheme).toBe(dark ? 'dark' : 'light')
    expect(document.documentElement.style.backgroundColor).toBe(background)
    // Both media-scoped metas are rewritten, so either one the browser picks
    // carries the app's chosen theme.
    const themeColors = Array.from(document.querySelectorAll('meta[name="theme-color"]'))
      .map(meta => meta.getAttribute('content'))
    expect(themeColors).toEqual([themeColor, themeColor])
    expect(document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute('content')).toBe('default')
  })

  it('falls back to the default dark boot surface when stored state is corrupt', () => {
    window.localStorage.setItem('ui-storage', '{invalid-json')

    runBootScript()

    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.style.backgroundColor).toBe('rgb(16, 19, 24)')
  })
})
