import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Parser } from 'budoux/parser'
import { resolveCjkScript, type CjkScript } from '@/utils/cjkScript'

const HAN_RE = /\p{Script=Han}/u
const CLOSING_PUNCT = /^[、。，．！？；：）］｝〉》」』】〕”’〙〛…—～]/u
const OPENING_PUNCT = /[（［｛〈《「『【〔“‘〘〚]$/u
const segmentCache = new Map<string, string[]>()

let hansParser: Parser | undefined, hantParser: Parser | undefined, hansPromise: Promise<Parser> | null = null

const loadHans = () => (hansPromise ??= Promise.all([import('budoux/parser'), import('budoux/model-zh-hans')]).then(([{ Parser }, { model }]) => {
  const parser = new Parser(model)
  hansParser = parser
  return parser
}))

if (typeof window !== 'undefined') {
  void loadHans().catch(() => { hansPromise = null })
}

function segmentText(text: string, script: CjkScript) {
  const parser = script === 'hant' ? hantParser : hansParser
  if (!text || !HAN_RE.test(text) || !parser) return [text]
  const key = `${script}\u0000${text}`
  const cached = segmentCache.get(key)
  if (cached) return cached
  const segments = parser.parse(text)
  if (segmentCache.size >= 512) segmentCache.clear()
  segmentCache.set(key, segments)
  return segments
}

const canBreak = (prev: string, next: string) =>
  Boolean(prev && next) && !/\s$/.test(prev) && !/^\s/.test(next) && !CLOSING_PUNCT.test(next) && !OPENING_PUNCT.test(prev)

export default function CjkText({ children, lang, className = '' }: { children: ReactNode; lang?: string; className?: string }) {
  const script = resolveCjkScript(lang)
  const [, setReady] = useState(false)
  const fallbackRef = useRef<HTMLSpanElement>(null)
  const frozenPlainRef = useRef(false)

  const activeParser = script === 'hant' ? hantParser : hansParser
  const needsSegmentation = typeof children === 'string' && Boolean(children) && HAN_RE.test(children)

  useLayoutEffect(() => {
    if (!needsSegmentation || activeParser) return
    const rect = fallbackRef.current?.getBoundingClientRect()
    if (rect && rect.height > 0) frozenPlainRef.current = true
  }, [needsSegmentation, activeParser])

  useEffect(() => {
    let cancelled = false
    if (script === 'hant') {
      if (hantParser) return undefined
      void import('@/utils/budouxHant').then(({ getTraditionalChineseParser }) => {
        if (!cancelled) {
          hantParser = getTraditionalChineseParser()
          if (!frozenPlainRef.current) setReady(r => !r)
        }
      }).catch(() => undefined)
      return () => { cancelled = true }
    }
    if (hansParser) return undefined
    void loadHans().then(p => {
      if (!cancelled) {
        hansParser = p
        if (!frozenPlainRef.current) setReady(r => !r)
      }
    }).catch(() => { hansPromise = null })
    return () => { cancelled = true }
  }, [script])

  const segments = needsSegmentation && !frozenPlainRef.current ? segmentText(children, script) : null
  if (!segments || segments.length < 2) {
    if (needsSegmentation && !activeParser && !frozenPlainRef.current) {
      return <span ref={fallbackRef}>{children}</span>
    }
    return <>{children}</>
  }
  return (
    <span className={`app-cjk-breaks${className ? ` ${className}` : ''}`}>
      {segments.map((seg, i) => <Fragment key={i}>{i > 0 && canBreak(segments[i - 1]!, seg) ? <wbr /> : null}{seg}</Fragment>)}
    </span>
  )
}
