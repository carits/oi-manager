'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/FormControls'
import { MarkdownRenderer } from '@/components/ui/MarkdownRenderer'
import { LoadError } from '@/components/ui/LoadError'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { saveBlobDownload } from '@/lib/download'
import {
  ActivityAttachmentPanel,
  ActivityProblemLayout,
  ActivitySolutionPanel,
  activityProblemLabel,
  type ActivityAttachment,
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

function useTrainingGroupContent(sessionId: string, stageId: string, groupId: string) {
  const [data, setData] = useState<GroupContent>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let current = true
    setData(undefined)
    setError('')
    void getTrainingGroupContent(sessionId, { stageId, groupId })
      .then(value => {
        if (current) setData(value)
      })
      .catch(reason => {
        if (current) setError(publicErrorMessage(reason, '训练内容加载失败'))
      })
    return () => { current = false }
  }, [groupId, revision, sessionId, stageId])
  return { data, error, retry: () => setRevision(value => value + 1) }
}

function scopedFileUrl(sessionId: string, content: ProblemContent, path: string) {
  const fileId = path.match(/^\/api\/files\/([^/]+)\/download$/)?.[1]
  if (!fileId) return externalFileUrl(path)
  return externalFileUrl(trainingProblemFileUrl(sessionId, fileId, {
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
  onSelect,
  readOnlyLabel,
  actions,
}: {
  sessionId: string
  stageId: string
  groupId: string
  selectedId: string
  onSelect: (id: string) => void
  readOnlyLabel?: string
  actions: (problem: ProblemContent) => ReactNode
}) {
  const resource = useTrainingGroupContent(sessionId, stageId, groupId)
  const [statementId, setStatementId] = useState('')
  const selected = resource.data?.items.find(item => item.sessionProblemId === selectedId)
    || resource.data?.items[0]
  const statement = selected?.statements.find(item => item.id === statementId)
    || selected?.statements[0]

  useEffect(() => {
    setStatementId('')
    if (resource.data?.items.length && !resource.data.items.some(item => item.sessionProblemId === selectedId)) {
      onSelect(resource.data.items[0].sessionProblemId)
    }
  }, [onSelect, resource.data, selectedId])

  if (resource.error) return <LoadError compact message={resource.error} onRetry={resource.retry} />
  if (!resource.data) return <SkeletonRegion rows={8} label="题目内容正在准备" />
  if (!selected) return <p className={styles.readerState}>当前分组没有题目。</p>

  return <ActivityProblemLayout
    navigation={<div className={styles.activityProblemNav}>
      {resource.data.items.map(problem => <Button
        key={problem.sessionProblemId}
        size="sm"
        variant={problem.sessionProblemId === selected.sessionProblemId ? 'primary' : 'ghost'}
        onClick={() => onSelect(problem.sessionProblemId)}
      >
        <strong>{activityProblemLabel(problem.orderIndex)}</strong>
        <span>{problem.alias || problem.title}</span>
      </Button>)}
    </div>}
    content={<article className={styles.activityStatement}>
      <header className={styles.problemReaderHeader}>
        <div>
          <span className={styles.problemOrder}>{activityProblemLabel(selected.orderIndex)}</span>
          <h3>{selected.alias || selected.title}</h3>
          {selected.alias && <p>{selected.title}</p>}
        </div>
        <dl>
          <div><dt>来源</dt><dd>{selected.source.platform} {selected.source.problemId}</dd></div>
          <div><dt>时间限制</dt><dd>{selected.limits.timeMs == null ? '未设置' : `${selected.limits.timeMs} ms`}</dd></div>
          <div><dt>空间限制</dt><dd>{selected.limits.memoryMb == null ? '未设置' : `${selected.limits.memoryMb} MB`}</dd></div>
        </dl>
      </header>
      {selected.statements.length > 1 && <Select
        aria-label="选择题面版本"
        value={statement?.id || ''}
        onChange={event => setStatementId(event.target.value)}
      >
        {selected.statements.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </Select>}
      {!statement
        ? <p className={styles.readerState}>暂无题面内容</p>
        : statement.format === 'pdf' && statement.fileUrl
          ? <iframe
              className={styles.problemPdf}
              src={scopedFileUrl(sessionId, selected, statement.fileUrl)}
              title={statement.label}
            />
          : <MarkdownRenderer content={statement.content || ''} />}
    </article>}
    actions={<div className={styles.activityProblemActions}>
      {readOnlyLabel && <p className={styles.muted}>{readOnlyLabel}</p>}
      {actions(selected)}
    </div>}
  />
}

export function TrainingSolutionPanel({
  sessionId,
  stageId,
  groupId,
}: {
  sessionId: string
  stageId: string
  groupId: string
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
    })),
  )
  return <ActivitySolutionPanel
    solutions={solutions}
    unavailableMessage={!canView && !solutions.length ? '题解暂未公开' : undefined}
  />
}

export function TrainingAttachmentPanel({
  sessionId,
  stageId,
  groupId,
}: {
  sessionId: string
  stageId: string
  groupId: string
}) {
  const toast = useToast()
  const resource = useTrainingGroupContent(sessionId, stageId, groupId)
  if (resource.error) return <LoadError compact message={resource.error} onRetry={resource.retry} />
  if (!resource.data) return <SkeletonRegion rows={4} label="附件正在准备" />
  const source = new Map<string, { content: ProblemContent; attachment: ProblemContent['attachments'][number] }>()
  const attachments: ActivityAttachment[] = resource.data.items.flatMap(problem =>
    problem.attachments.map(attachment => {
      const id = `${problem.sessionProblemId}:${attachment.id}`
      source.set(id, { content: problem, attachment })
      return {
        id,
        problem: {
          id: problem.sessionProblemId,
          orderIndex: problem.orderIndex,
          alias: problem.alias,
          title: problem.title,
        },
        fileName: attachment.fileName,
        fileSize: attachment.fileSize,
        description: attachment.description,
      }
    }),
  )
  const download = async (item: ActivityAttachment) => {
    const original = source.get(item.id)
    if (!original) return
    try {
      const fileId = original.attachment.fileUrl.match(/^\/api\/files\/([^/]+)\/download$/)?.[1]
      if (fileId) {
        const result = await downloadTrainingProblemFile(sessionId, fileId, {
          stageId,
          groupId,
          sessionProblemId: original.content.sessionProblemId,
        })
        saveBlobDownload(result.blob, original.attachment.fileName)
      } else {
        window.open(externalFileUrl(original.attachment.fileUrl), '_blank', 'noopener,noreferrer')
      }
    } catch (reason) {
      toast.error(publicErrorMessage(reason, '附件下载失败'))
    }
  }
  return <ActivityAttachmentPanel attachments={attachments} onDownload={item => void download(item)} />
}
