'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { formatProblemDifficulty } from '@oi-manager/contracts'
import { getOjProblemUrl, ojPlatformDisplayName } from '@/lib/oj-platforms'
import { LoadError } from '@/components/ui/LoadError'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { saveBlobDownload } from '@/lib/download'
import {
  ActivityProblemFiles,
  ActivityProblemReader,
  ActivitySolutionPanel,
  type ActivitySolution,
} from '@/features/activity-content'
import {
  downloadTrainingProblemFile,
  getTrainingGroupContent,
  trainingProblemFileUrl,
} from '../api/trainingSessionApi'
import styles from './TrainingClassroom.module.css'

type GroupContent = Awaited<ReturnType<typeof getTrainingGroupContent>>
type ProblemContent = GroupContent['items'][number]

function externalFileUrl(path: string) {
  if (/^https?:\/\//.test(path)) return path
  return `${process.env.NEXT_PUBLIC_API_URL || ''}${path}`
}

function useTrainingGroupContent(sessionId: string | number, stageId: string | number, groupId: string | number) {
  const [data, setData] = useState<GroupContent>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setData(undefined)
    setError('')
    void getTrainingGroupContent(String(sessionId), { stageId: String(stageId), groupId: String(groupId) }, controller.signal)
      .then(value => {
        if (!controller.signal.aborted) setData(value)
      })
      .catch(reason => {
        if (!controller.signal.aborted) setError(publicErrorMessage(reason, '训练内容加载失败'))
      })
    return () => controller.abort()
  }, [groupId, revision, sessionId, stageId])
  return { data, error, retry: () => setRevision(value => value + 1) }
}

function scopedFileUrl(sessionId: string | number, content: ProblemContent, path: string) {
  const fileId = path.match(/^\/api\/files\/([^/]+)\/download$/)?.[1]
  if (!fileId) return externalFileUrl(path)
  return externalFileUrl(trainingProblemFileUrl(String(sessionId), fileId, {
    stageId: content.stageId,
    groupId: content.groupId,
    sessionProblemId: content.sessionProblemId,
  }))
}

export function TrainingProblemPanel({
  sessionId,
  stageId,
  groupId,
  selectedId,
  focusedProblemId,
  onSelect,
  readOnlyLabel,
  problemLinks,
  difficultyValues,
  actions,
}: {
  sessionId: string | number
  stageId: string | number
  groupId: string | number
  selectedId: string | number
  focusedProblemId?: string
  onSelect: (id: string | number) => void
  readOnlyLabel?: string
  problemLinks?: Record<string, string>
  difficultyValues: Record<string, string | null | undefined>
  actions: (problem: ProblemContent) => ReactNode
}) {
  const resource = useTrainingGroupContent(sessionId, stageId, groupId)
  const [statementId, setStatementId] = useState('')
  const effectiveSelectedId = focusedProblemId || selectedId
  const selected = resource.data?.items.find(item => item.sessionProblemId === effectiveSelectedId)
    || resource.data?.items[0]

  const statementProblemId = selected?.sessionProblemId
  useEffect(() => {
    if (!statementProblemId) return
    setStatementId(localStorage.getItem(`training-stmt-pref-${sessionId}-${statementProblemId}`) || '')
  }, [statementProblemId, sessionId])
  useEffect(() => {
    if (focusedProblemId) return
    if (resource.data?.items.length && !resource.data.items.some(item => item.sessionProblemId === selectedId)) {
      onSelect(resource.data.items[0].sessionProblemId)
    }
  }, [focusedProblemId, onSelect, resource.data, selectedId])

  if (resource.error) return <LoadError compact message={resource.error} onRetry={resource.retry} />
  if (!resource.data) return <SkeletonRegion rows={8} label="题目内容正在准备" />
  if (!selected) return <p className={styles.readerState}>当前分组没有题目。</p>

  const sourceHref = selected.source.platform === 'carits'
    ? problemLinks?.[selected.sessionProblemId]
    : getOjProblemUrl(selected.source.platform, selected.source.problemId)

  return <ActivityProblemReader
    hideNavigation={Boolean(focusedProblemId)}
    problems={resource.data.items.map(problem => ({
      id: problem.sessionProblemId,
      orderIndex: problem.orderIndex,
      alias: problem.alias,
      title: problem.title,
    }))}
    selectedId={selected.sessionProblemId}
    onSelect={onSelect}
    title={selected.alias || selected.title}
    source={selected.source.platform && selected.source.problemId ? {
      label: '来源', value: `${selected.source.platform === 'carits' ? 'Carits' : ojPlatformDisplayName(selected.source.platform)} ${selected.source.problemId}`,
      ...(sourceHref ? { href: sourceHref, external: true } : {}),
    } : undefined}
    metadata={[
      { label: '难度', value: formatProblemDifficulty(difficultyValues[selected.sessionProblemId]) },
      { label: '时间限制', value: selected.limits.timeMs == null ? '未设置' : `${selected.limits.timeMs} ms` },
      { label: '空间限制', value: selected.limits.memoryMb == null ? '未设置' : `${selected.limits.memoryMb} MB` },
    ]}
    statements={selected.statements.map(item => ({
      ...item,
      fileUrl: item.fileUrl ? scopedFileUrl(sessionId, selected, item.fileUrl) : null,
    }))}
    selectedStatementId={statementId}
    onSelectStatement={id => {
      setStatementId(String(id))
      localStorage.setItem(`training-stmt-pref-${sessionId}-${selected.sessionProblemId}`, String(id))
    }}
    resourceUrl={url => scopedFileUrl(sessionId, selected, url)}
    actions={<>
      {readOnlyLabel && <p className={styles.muted}>{readOnlyLabel}</p>}
      {actions(selected)}
      <TrainingProblemFiles key={selected.sessionProblemId} sessionId={sessionId} content={selected} />
    </>}
  />
}

export function TrainingSolutionPanel({
  sessionId,
  stageId,
  groupId,
}: {
  sessionId: string | number
  stageId: string | number
  groupId: string | number
}) {
  const resource = useTrainingGroupContent(sessionId, stageId, groupId)
  if (resource.error) return <LoadError compact message={resource.error} onRetry={resource.retry} />
  if (!resource.data) return <SkeletonRegion rows={5} label="题解正在准备" />
  const canView = resource.data.items.some(item => item.canViewSolutions)
  const solutions: ActivitySolution[] = resource.data.items.flatMap(problem =>
    problem.solutions.map(solution => ({
      id: `${problem.sessionProblemId}:${solution.id}`,
      problem: {
        id: problem.sessionProblemId,
        orderIndex: problem.orderIndex,
        alias: problem.alias,
        title: problem.title,
      },
      label: solution.label,
      format: solution.format,
      content: solution.content,
      fileUrl: solution.fileUrl ? scopedFileUrl(sessionId, problem, solution.fileUrl) : null,
      resourceUrl: url => scopedFileUrl(sessionId, problem, url),
    })),
  )
  return <ActivitySolutionPanel
    solutions={solutions}
    unavailableMessage={!canView && !solutions.length ? '题解暂未公开' : undefined}
  />
}

function TrainingProblemFiles({ sessionId, content }: { sessionId: string | number; content: ProblemContent }) {
  const toast = useToast()
  const download = async (attachment: ProblemContent['attachments'][number]) => {
    try {
      const fileId = attachment.fileUrl.match(/^\/api\/files\/([^/]+)\/download$/)?.[1]
      if (fileId) {
        const result = await downloadTrainingProblemFile(String(sessionId), fileId, {
          stageId: content.stageId,
          groupId: content.groupId,
          sessionProblemId: content.sessionProblemId,
        })
        saveBlobDownload(result.blob, attachment.fileName)
      } else {
        window.open(scopedFileUrl(sessionId, content, attachment.fileUrl), '_blank', 'noopener,noreferrer')
      }
    } catch (reason) {
      toast.error(publicErrorMessage(reason, '附件下载失败'))
    }
  }
  return <ActivityProblemFiles files={content.attachments} onDownload={item => void download(item)} />
}
