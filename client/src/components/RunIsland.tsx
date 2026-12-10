import { useEffect, useRef, useState } from 'react'
import { useActivity } from '@/components/islandcn/use-activity'
import { Glyph, type GlyphIcon } from '@/components/islandcn/glyph'
import { CheckCircleGlyph, DesktopGlyph, StopGlyph, WarningGlyph } from '@/components/islandcn/glyphs'
import { Caption, CompactText, ContextLabel, ExpandedSubtitle, ExpandedTitle, MinimalPair, withBubble } from '@/components/islandcn/island-text'
import { ExpandedBottom, SensorRow } from '@/components/islandcn/island-layout'
import { MediaLead, MediaText, MediaTrail, SharePicture, ShareRing, mediaRow } from '@/components/islandcn/media-row'
import { IconRing } from '@/components/islandcn/progress-ring'
import { islandAccent } from '@/components/islandcn/theme'
import { useThemeAccent } from '@/hooks/useThemeAccent'
import { useIslandActions } from '@/lib/island'
import { useRunStore, useStatusStore } from '@/state'
import { isActiveRunState, type AgentRun, type AgentRunState } from '@/types/run'
import { formatRunDuration, runFinishedWithin, runProgressOf, runResultSummary, runStepText, runTaskName } from '@/utils/runIsland'

const ACTIVITY_ID = 'la-pluma-run'
const FINISH_MAP: Partial<Record<AgentRunState, { title: string; compact: string; color: string; glyph: GlyphIcon }>> = {
  succeeded: { title: '任务已完成', compact: '完成', color: islandAccent.green, glyph: CheckCircleGlyph },
  failed: { title: '任务失败', compact: '失败', color: islandAccent.red, glyph: WarningGlyph },
  stopped: { title: '任务已停止', compact: '停止', color: islandAccent.orange, glyph: StopGlyph },
}
const DEFAULT_FINISH = { title: '任务已中断', compact: '中断', color: islandAccent.orange, glyph: WarningGlyph }

function RunActivity({ run, final, task, step, total, stage, progress, stateText }: {
  run: AgentRun | null; final: boolean; task: string; step: number | null; total: number | null; stage: string; progress: number; stateText: string
}) {
  const island = useIslandActions()
  const accent = useThemeAccent()
  const finish = final && run ? (FINISH_MAP[run.state] ?? DEFAULT_FINISH) : null
  const color = finish ? finish.color : accent
  const stepText = runStepText(task, stage, step, total)
  const actionText = task && task !== '任务执行中' ? `${stateText} ${task}` : stateText
  const summary = finish && run ? runResultSummary(run) : ''
  const duration = finish && run ? formatRunDuration(run.startedAt, run.finishedAt) : null
  const error = finish && run && run.state === 'failed' && typeof run.error?.message === 'string' ? run.error.message.trim() : ''
  const finishDetail = finish && run ? (error ? `${task} · ${error}` : [task, summary].filter(Boolean).join(' · ')) : ''

  const controls = useActivity(() => {
    if (finish) {
      return {
        id: ACTIVITY_ID, priority: 1, onPress: () => island.expand(ACTIVITY_ID), label: `${finish.title}：${finishDetail || task}`,
        compact: { leading: <Glyph icon={finish.glyph} color={color} />, trailing: <CompactText color={color}>{finish.compact}</CompactText> },
        minimal: <MinimalPair leading={<Glyph icon={finish.glyph} color={color} />} trailing={<CompactText color={color}>{finish.compact}</CompactText>} />,
        expanded: {
          leading: <SensorRow glyph={<Glyph icon={finish.glyph} color={color} size={18} />}><ContextLabel>自动化</ContextLabel></SensorRow>,
          center: null,
          trailing: <SensorRow align="end"><Caption>{duration || '已结束'}</Caption></SensorRow>,
          bottom: <ExpandedBottom gap={4}><ExpandedTitle>{finish.title}</ExpandedTitle><ExpandedSubtitle>{finishDetail || task}</ExpandedSubtitle></ExpandedBottom>,
        },
      }
    }
    const ring = <ShareRing value={progress} accent={accent} />
    return {
      id: ACTIVITY_ID, priority: 1, onPress: () => island.expand(ACTIVITY_ID), label: `自动化任务：${task}，${stepText}，进度 ${Math.round(progress * 100)}%`,
      compact: withBubble({ leading: <SharePicture icon={DesktopGlyph} accent={accent} />, trailing: ring }, ring),
      minimal: <IconRing icon={DesktopGlyph} value={progress} accent={accent} />,
      expanded: {
        leading: <MediaLead><SharePicture icon={DesktopGlyph} accent={accent} size={mediaRow.lead} /></MediaLead>,
        center: <MediaText line={actionText} title={stepText} />,
        trailing: <MediaTrail><ShareRing value={progress} accent={accent} size={mediaRow.ring} mark="count" /></MediaTrail>,
        bottom: null,
      },
    }
  }, [accent, actionText, color, duration, error, final, finish, finishDetail, island, progress, run, stage, step, stepText, summary, task, total])

  const alertedRun = useRef<string | null>(null)
  useEffect(() => {
    if (!final || run?.state !== 'failed' || !run || alertedRun.current === run.runId) return
    alertedRun.current = run.runId
    controls.alert()
  }, [controls, final, run])

  return null
}

export default function RunIsland() {
  const run = useRunStore(s => s.run)
  const lastRun = useRunStore(s => s.lastRun)
  const runStatus = useStatusStore(s => s.runStatus)
  const [now, setNow] = useState(() => Date.now())
  const [mountedAt] = useState(() => Date.now())
  const active = run ? isActiveRunState(run.state) : runStatus.isRunning
  const finishedAt = lastRun?.finishedAt ? Date.parse(lastRun.finishedAt) : Number.NaN
  const completion = !active && runFinishedWithin(lastRun, now, 6_500) && Number.isFinite(finishedAt) && finishedAt >= mountedAt ? lastRun : null

  useEffect(() => {
    if (!completion) return undefined
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [completion])

  if (!active && !completion) return null
  if (completion) return <RunActivity run={completion} final task={runTaskName(completion)} step={null} total={null} stage="" progress={runProgressOf(completion)} stateText="" />

  const task = run?.progress?.currentTask?.trim() || runStatus.label?.replace(/^正在执行[:：]\s*/, '') || '任务执行中'
  const stateText = run?.state === 'stopping' || runStatus.phase === 'stopping' ? '正在停止' : run?.state === 'waiting' ? '等待继续' : run?.state === 'accepted' ? '等待执行' : '正在执行'
  return <RunActivity run={run} final={false} task={task} step={run?.progress?.currentStep ?? null} total={run?.progress?.totalSteps ?? null} stage={run?.progress?.currentStage?.trim() || ''} progress={runProgressOf(run)} stateText={stateText} />
}
