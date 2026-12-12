export const TRAINING_RARITY_OPTIONS = [
  { value: '', label: '全部稀有度' },
  { value: '6', label: '6 星' },
  { value: '5', label: '5 星' },
  { value: '4', label: '4 星' },
]

const PROFESSION_LABELS: Record<string, string> = {
  PIONEER: '先锋',
  WARRIOR: '近卫',
  TANK: '重装',
  SNIPER: '狙击',
  CASTER: '术师',
  MEDIC: '医疗',
  SUPPORT: '辅助',
  SPECIAL: '特种',
}

export function formatProfessionName(profession?: string | null): string {
  const raw = profession?.trim()
  if (!raw) return '未知'
  return PROFESSION_LABELS[raw.toUpperCase()] ?? raw
}
