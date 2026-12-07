/// <reference types="vite/client" />
/// <reference types="node" />
// @vitest-environment node

import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const CLIENT_DIR = fileURLToPath(new URL('../..', import.meta.url))
const SRC_DIR = fileURLToPath(new URL('..', import.meta.url))
const VENDORED_DIRS = ['components/liquid-glass/', 'components/islandcn/', 'lib/island/']

function walkFiles(dir: string, exts: string[]): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return walkFiles(full, exts)
    return exts.some(ext => entry.name.endsWith(ext)) ? [full] : []
  })
}

function isVendored(relPath: string): boolean {
  return VENDORED_DIRS.some(prefix => relPath.startsWith(prefix))
}

const inlineSvgAllowlist = new Set([
  'components/Dashboard.tsx',
  'components/Layout.tsx',
  'components/ProfessionIcon.tsx',
  'components/common/StatusMark.tsx',
])

describe('design and architecture guard boundaries', () => {
  it('keeps heavy animation and popup components out of the common barrel', () => {
    const barrel = readFileSync(join(SRC_DIR, 'components/common/index.ts'), 'utf8')
    for (const forbidden of ['Modal', 'ConfirmDialog', 'StatusMark', 'SmoothSurface', './fields']) {
      expect(barrel).not.toMatch(new RegExp(`export\\s+.*\\b${forbidden.replace('.', '\\.')}\\b`))
    }
  })

  it('forbids legacy button/tab/glasswork classes in application source', () => {
    const legacyPattern = /\b(?:app-button(?!-primary-)|app-icon-button|app-liquid-tab-pill|Glasswork)\b/
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.ts', '.tsx', '.css'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || isVendored(rel)) continue
      const content = readFileSync(file, 'utf8')
      content.split('\n').forEach((line, idx) => {
        if (legacyPattern.test(line)) {
          violations.push(`${rel}:${idx + 1}: ${line.trim()}`)
        }
      })
    }
    expect(violations).toEqual([])
  })

  it('forbids line-break: anywhere in stylesheets', () => {
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.css'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (isVendored(rel)) continue
      const content = readFileSync(file, 'utf8')
      content.split('\n').forEach((line, idx) => {
        if (/line-break\s*:\s*anywhere/i.test(line)) {
          violations.push(`${rel}:${idx + 1}: ${line.trim()}`)
        }
      })
    }
    expect(violations).toEqual([])
  })

  it('forbids dynamic Tailwind color template strings', () => {
    const dynamicColorPattern = /\b(?:bg|from|to|via|text|border)-\$\{/
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.ts', '.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || isVendored(rel)) continue
      const content = readFileSync(file, 'utf8')
      content.split('\n').forEach((line, idx) => {
        if (dynamicColorPattern.test(line)) {
          violations.push(`${rel}:${idx + 1}: ${line.trim()}`)
        }
      })
    }
    expect(violations).toEqual([])
  })

  it('keeps .dark classList mutations inside theme owner files', () => {
    const allowed = new Set(['state/uiStore.ts', 'App.tsx'])
    const darkMutation = /classList\.(?:add|remove|toggle)\(\s*['"]dark['"]/
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.ts', '.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || isVendored(rel) || allowed.has(rel)) continue
      const content = readFileSync(file, 'utf8')
      if (darkMutation.test(content)) {
        violations.push(rel)
      }
    }
    expect(violations).toEqual([])
  })

  it('forbids legacy createRoot boilerplate in client tests', () => {
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.test.ts', '.test.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel === 'styles/designGuardBoundary.test.ts') continue
      const content = readFileSync(file, 'utf8')
      if (/\bcreateRoot\s*\(/.test(content)) {
        violations.push(rel)
      }
    }
    expect(violations).toEqual([])
  })

  it('forbids focus-visible:ring-2 so controls use the unified outline recipe', () => {
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.ts', '.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || isVendored(rel)) continue
      const content = readFileSync(file, 'utf8')
      if (content.includes('focus-visible:ring-2')) {
        violations.push(rel)
      }
    }
    expect(violations).toEqual([])
  })

  it('ratchets inline <svg> in components so UI icons come from @/icons', () => {
    const violations: string[] = []
    for (const file of walkFiles(join(SRC_DIR, 'components'), ['.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || isVendored(rel) || rel.startsWith('components/icons/') || inlineSvgAllowlist.has(rel)) continue
      const content = readFileSync(file, 'utf8')
      if (/<svg[\s>]/.test(content)) {
        violations.push(rel)
      }
    }
    expect(violations).toEqual([])
  })

  it('requires motion-safe or motion-reduce guard on animate-spin/pulse/bounce', () => {
    const bareMotion = /\banimate-(?:spin|pulse|bounce)\b/
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.ts', '.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || isVendored(rel)) continue
      const content = readFileSync(file, 'utf8')
      content.split('\n').forEach((line, idx) => {
        if (!bareMotion.test(line)) return
        if (line.includes('motion-safe:animate-') || line.includes('motion-reduce:animate-none')) return
        violations.push(`${rel}:${idx + 1}: ${line.trim()}`)
      })
    }
    expect(violations).toEqual([])
  })

  it('forbids data-testid in production JSX so tests query by role/label/text', () => {
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || isVendored(rel)) continue
      const content = readFileSync(file, 'utf8')
      if (content.includes('data-testid')) {
        violations.push(rel)
      }
    }
    expect(violations).toEqual([])
  })

  it('keeps the 3-tier semantic border scale unified and forbids hardcoded white/black borders in JSX', () => {
    const indexCss = readFileSync(join(SRC_DIR, 'index.css'), 'utf8')
    const iosCss = readFileSync(join(SRC_DIR, 'ios-theme.css'), 'utf8')
    expect(indexCss).toMatch(/::file-selector-button\s*\{\s*border-color:\s*var\(--app-border\);/)
    for (const token of ['--app-border-subtle:', '--app-border:', '--app-border-strong:']) {
      expect(indexCss).toContain(token)
      expect(iosCss).toContain(token)
    }
    const rawMonochromeBorder = /\bborder(?:-[trblxy])?-(?:white|black)(?:\/[0-9]+)?\b/
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || isVendored(rel)) continue
      const content = readFileSync(file, 'utf8')
      content.split('\n').forEach((line, idx) => {
        if (rawMonochromeBorder.test(line)) {
          violations.push(`${rel}:${idx + 1}: ${line.trim()}`)
        }
      })
    }
    expect(violations).toEqual([])
  })

  it('keeps focus, elevation, stacking, radius, motion, and surface tokens unified', () => {
    const indexCss = readFileSync(join(SRC_DIR, 'index.css'), 'utf8')
    const iosCss = readFileSync(join(SRC_DIR, 'ios-theme.css'), 'utf8')
    const requiredTokens = [
      '--app-focus-ring:',
      '--app-focus-ring-soft:',
      '--app-focus-glow:',
      '--app-shadow-sm:',
      '--app-shadow-card:',
      '--app-shadow-floating:',
      '--app-duration-fast:',
      '--app-duration-base:',
      '--app-duration-slow:',
      '--app-ease-standard:',
      '--app-ease-emphasized:',
      '--app-z-sticky:',
      '--app-z-chrome:',
      '--app-z-tabbar:',
      '--app-z-popover:',
      '--app-z-modal:',
    ]
    for (const token of requiredTokens) {
      expect(indexCss, `index.css missing ${token}`).toContain(token)
      expect(iosCss, `ios-theme.css missing ${token}`).toContain(token)
    }

    const cssViolations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.css'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (isVendored(rel)) continue
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, idx) => {
          const radiusMatch = line.match(/border-radius\s*:\s*([^;]+);/)
          if (radiusMatch) {
            const val = radiusMatch[1].trim()
            if (!/^(?:var\(|0\b|inherit|unset|50%|calc\(var\()/.test(val)) {
              cssViolations.push(`${rel}:${idx + 1} raw border-radius: ${val}`)
            }
          }
          if (/^\s*transition(?:-duration)?\s*:/.test(line) && !line.includes('0.01ms')) {
            if (/\b(?:100|120|150|160|180|220|260|280)ms\b|\b0\.2s\b/.test(line)) {
              cssViolations.push(`${rel}:${idx + 1} raw transition duration: ${line.trim()}`)
            }
          }
        })
    }
    expect(cssViolations).toEqual([])

    // Video viewports legitimately use black letterboxing and dark OSD scrims.
    const videoCanvasAllowlist = new Set([
      'components/DashboardPreviewEntry.tsx',
      'components/ScrcpyDeviceView.tsx',
    ])
    const rawMonochromeBg = /\bbg-(?:white|black)\/(?:\[[^\]]+\]|[0-9]+)\b/
    const bgViolations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || isVendored(rel) || videoCanvasAllowlist.has(rel)) continue
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, idx) => {
          if (rawMonochromeBg.test(line)) {
            bgViolations.push(`${rel}:${idx + 1}: ${line.trim()}`)
          }
        })
    }
    expect(bgViolations).toEqual([])
  })

  it('keeps CSS cascade layer order aligned across index.html, main.tsx, and glisse-layer.ts', () => {
    const expected = '@layer properties, theme, base, glisse, components, utilities;'
    const indexHtml = readFileSync(join(CLIENT_DIR, 'index.html'), 'utf8')
    const mainTsx = readFileSync(join(SRC_DIR, 'main.tsx'), 'utf8')
    const glisseLayer = readFileSync(join(SRC_DIR, 'styles/glisse-layer.ts'), 'utf8')

    expect(indexHtml).toContain(`<style>${expected}</style>`)
    expect(mainTsx).toContain(`'${expected}'`)
    expect(glisseLayer).toContain("style.id = 'glisse-styles'")
    expect(glisseLayer).toContain('@layer glisse')
  })

  it('keeps boot/PWA theme canvas colors aligned across index.html, ios-theme.css, and vite.config.ts', () => {
    const indexHtml = readFileSync(join(CLIENT_DIR, 'index.html'), 'utf8')
    const iosCss = readFileSync(join(SRC_DIR, 'ios-theme.css'), 'utf8')
    const viteConfig = readFileSync(join(CLIENT_DIR, 'vite.config.ts'), 'utf8')

    const lightMatch = iosCss.match(/--la-gray-50:\s*(#[0-9a-fA-F]{6});/)
    const darkMatch = iosCss.match(/--la-slate-950:\s*(#[0-9a-fA-F]{6});/)
    expect(lightMatch, 'ios-theme.css missing --la-gray-50').toBeTruthy()
    expect(darkMatch, 'ios-theme.css missing --la-slate-950').toBeTruthy()

    const lightHex = lightMatch![1].toLowerCase()
    const darkHex = darkMatch![1].toLowerCase()
    expect(indexHtml).toContain(`media="(prefers-color-scheme: light)" content="${lightHex}"`)
    expect(indexHtml).toContain(`media="(prefers-color-scheme: dark)" content="${darkHex}"`)
    expect(indexHtml).toContain(`--boot-bg: ${lightHex};`)
    expect(indexHtml).toContain(`--boot-bg: ${darkHex};`)
    expect(viteConfig).toContain(`theme_color: '${darkHex}'`)
    expect(viteConfig).toContain(`background_color: '${darkHex}'`)
  })

  it('keeps BRAND_ASSET_VERSION synchronized with favicon and apple-touch-icon links in index.html', () => {
    const brandAssets = readFileSync(join(SRC_DIR, 'utils/brandAssets.ts'), 'utf8')
    const versionMatch = brandAssets.match(/BRAND_ASSET_VERSION\s*=\s*'([^']+)'/)
    expect(versionMatch, 'BRAND_ASSET_VERSION missing').toBeTruthy()
    const version = versionMatch![1]

    const indexHtml = readFileSync(join(CLIENT_DIR, 'index.html'), 'utf8')
    const iconVersions = [...indexHtml.matchAll(/(?:favicon|apple-touch-icon)[^"'`]*\?v=([^"'&\s]+)/g)].map(m => m[1])
    expect(iconVersions.length).toBeGreaterThanOrEqual(4)
    expect(new Set(iconVersions)).toEqual(new Set([version]))
  })

  it('keeps continuous corner radius constants in sync with --app-continuous-radius', () => {
    const iosCss = readFileSync(join(SRC_DIR, 'ios-theme.css'), 'utf8')
    expect(iosCss).toMatch(/--app-continuous-radius:\s*(?:1rem|var\(--la-radius-16\));/)

    const smoothPanel = readFileSync(join(SRC_DIR, 'components/common/SmoothPanel.tsx'), 'utf8')
    const smoothSurface = readFileSync(join(SRC_DIR, 'components/common/SmoothSurface.tsx'), 'utf8')
    expect(smoothPanel).toMatch(/panel:\s*16\b/)
    expect(smoothPanel).toMatch(/compact:\s*16\b/)
    expect(smoothSurface).toMatch(/IOS_CONTINUOUS_RADIUS\s*=\s*16\b/)
  })

  it('keeps applyRunStatus writes exclusively in useRunStatusMonitor', () => {
    const allowed = new Set(['state/statusStore.ts', 'hooks/useRunStatusMonitor.ts'])
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.ts', '.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || isVendored(rel) || allowed.has(rel)) continue
      const content = readFileSync(file, 'utf8')
      if (/\bapplyRunStatus\b/.test(content)) {
        violations.push(rel)
      }
    }
    expect(violations).toEqual([])
  })

  it('keeps .ascii-field positioned absolute rather than fixed for Safari status-bar sampling', () => {
    const css = readFileSync(join(SRC_DIR, 'components/backgrounds/AsciiBackdrop.css'), 'utf8')
    const rule = css.match(/\.ascii-field\s*\{([^}]*)\}/)
    expect(rule, '.ascii-field rule missing').toBeTruthy()
    expect(rule![1]).toContain('position: absolute;')
    expect(rule![1]).not.toMatch(/position\s*:\s*fixed/)
  })

  it('uses Card padding="none" instead of !p-0 overrides in JSX', () => {
    const violations: string[] = []
    for (const file of walkFiles(SRC_DIR, ['.tsx'])) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      if (rel.includes('.test.') || isVendored(rel) || rel === 'components/common/Button.tsx') continue
      const content = readFileSync(file, 'utf8')
      content.split('\n').forEach((line, idx) => {
        if (line.includes('!p-0')) {
          violations.push(`${rel}:${idx + 1}: ${line.trim()}`)
        }
      })
    }
    expect(violations).toEqual([])
  })
})
