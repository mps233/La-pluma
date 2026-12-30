import type { ProfessionGlyphKey } from '@/icons/professionGlyphs'
import type { TrainingPlan } from '@/types/components'

const STAGE_OPEN_DAYS: Record<string, string> = {
  'PR-A': '周一/四/五/日',
  'PR-B': '周一/二/五/六',
  'PR-C': '周三/四/六/日',
  'PR-D': '周二/三/六/日',
  'CE-6': '周二/四/六/日',
  'CA-5': '周二/三/五/日',
  'AP-5': '周一/三/五/日',
  'SK-5': '周一/三/五/日',
}

export const isStageOpenFlag = (isOpen: boolean | { isOpen: boolean } | undefined): boolean =>
  typeof isOpen === 'object' && isOpen !== null ? isOpen.isOpen !== false : isOpen !== false

export const getStageOpenSchedule = (stage: string): string | null => {
  const upper = stage.toUpperCase()
  if (STAGE_OPEN_DAYS[upper]) return STAGE_OPEN_DAYS[upper]
  const prefix = upper.match(/^(PR-[A-D])/)?.[1]
  return prefix ? (STAGE_OPEN_DAYS[prefix] ?? null) : null
}

export const getOpenStagePlan = (p: TrainingPlan): TrainingPlan => ({
  ...p,
  stages: p.openStages ?? p.stages?.filter(s => isStageOpenFlag(s.isOpen)) ?? [],
})

export const getOpenStageCount = (p: TrainingPlan | null) =>
  !p ? 0 : (p.openStages?.length ?? p.stages?.filter(s => isStageOpenFlag(s.isOpen)).length ?? 0)

export const stageMatSummary = (mats: Array<{ name: string; count?: number }> | undefined, fallback: string) =>
  mats?.slice(0, 2).map(m => `${m.name}×${m.count}`).join('、') || fallback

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
