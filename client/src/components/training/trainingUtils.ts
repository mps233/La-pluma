import type { ProfessionGlyphKey } from '@/icons/professionGlyphs'

export const TRAINING_RARITY_OPTIONS = [
  { value: '', label: '全部稀有度' },
  { value: '6', label: '6 星' },
  { value: '5', label: '5 星' },
  { value: '4', label: '4 星' },
]

const PROFESSION_LABELS: Record<ProfessionGlyphKey, string> = {
  PIONEER: '先锋',
  WARRIOR: '近卫',
  TANK: '重装',
  SNIPER: '狙击',
  CASTER: '术师',
  MEDIC: '医疗',
  SUPPORT: '辅助',
  SPECIAL: '特种',
}

const PROFESSION_KEY_BY_LABEL: Record<string, ProfessionGlyphKey> = {
  PIONEER: 'PIONEER',
  VANGUARD: 'PIONEER',
  先锋: 'PIONEER',
  WARRIOR: 'WARRIOR',
  GUARD: 'WARRIOR',
  近卫: 'WARRIOR',
  TANK: 'TANK',
  DEFENDER: 'TANK',
  重装: 'TANK',
  SNIPER: 'SNIPER',
  狙击: 'SNIPER',
  CASTER: 'CASTER',
  术师: 'CASTER',
  MEDIC: 'MEDIC',
  医疗: 'MEDIC',
  SUPPORT: 'SUPPORT',
  SUPPORTER: 'SUPPORT',
  辅助: 'SUPPORT',
  SPECIAL: 'SPECIAL',
  SPECIALIST: 'SPECIAL',
  特种: 'SPECIAL',
}

export function resolveProfessionKey(
  profession?: string | null,
  professionId?: string | null,
): ProfessionGlyphKey | null {
  for (const candidate of [professionId, profession]) {
    const raw = candidate?.trim()
    if (!raw) continue
    const key = PROFESSION_KEY_BY_LABEL[raw] ?? PROFESSION_KEY_BY_LABEL[raw.toUpperCase()]
    if (key) return key
  }
  return null
}

export function formatProfessionName(profession?: string | null): string {
  const raw = profession?.trim()
  if (!raw) return '未知'
  const key = resolveProfessionKey(raw)
  return key ? PROFESSION_LABELS[key] : raw
}
