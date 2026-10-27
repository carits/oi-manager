'use client'

import { Download, FileText } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ActivityDocument } from './ActivityProblemReader'
import { activityProblemLabel, type ActivityAttachment, type ActivitySolution } from './model'
import styles from './ActivityContent.module.css'

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

export function ActivitySolutionPanel({
  solutions,
  unavailableMessage,
  emptyMessage = '暂无题解',
  onEdit,
}: {
  solutions: ActivitySolution[]
  unavailableMessage?: string
  emptyMessage?: string
  onEdit?: (solution: ActivitySolution) => void
}) {
  if (unavailableMessage) return <div className={styles.empty}>{unavailableMessage}</div>
  if (!solutions.length) return <div className={styles.empty}>{emptyMessage}</div>
  return <div className={styles.resourceList}>
    {solutions.map(solution => <section className={styles.resourceSection} key={solution.id}>
      <header className={styles.resourceHeader}>
        <div>
          <strong>{activityProblemLabel(solution.problem.orderIndex)} · {solution.problem.alias || solution.problem.title}</strong>
          {solution.sourceLabel && <span>{solution.sourceLabel}</span>}
        </div>
        {onEdit && <Button size="sm" variant="ghost" onClick={() => onEdit(solution)}>编辑题解</Button>}
      </header>
      <ActivityDocument document={solution} resourceUrl={solution.resourceUrl} />
    </section>)}
  </div>
}

export function ActivityAttachmentPanel({
  attachments,
  emptyMessage = '暂无附件',
  onDownload,
}: {
  attachments: ActivityAttachment[]
  emptyMessage?: string
  onDownload: (attachment: ActivityAttachment) => void
}) {
  if (!attachments.length) return <div className={styles.empty}>{emptyMessage}</div>
  const grouped = new Map<string, { problem: ActivityAttachment['problem']; items: ActivityAttachment[] }>()
  for (const attachment of attachments) {
    const current = grouped.get(String(attachment.problem.id)) || { problem: attachment.problem, items: [] }
    current.items.push(attachment)
    grouped.set(String(attachment.problem.id), current)
  }
  return <div className={styles.resourceList}>
    {[...grouped.values()].map(group => <section className={styles.resourceSection} key={group.problem.id}>
      <header className={styles.resourceHeader}>
        <strong>{activityProblemLabel(group.problem.orderIndex)} · {group.problem.alias || group.problem.title}</strong>
      </header>
      <div className={styles.attachmentList}>
        {group.items.map(attachment => <div className={styles.attachmentRow} key={attachment.id}>
          <FileText size={18} aria-hidden="true" />
          <span>
            <strong>{attachment.fileName}</strong>
            <small>{formatBytes(attachment.fileSize)}{attachment.description ? ` · ${attachment.description}` : ''}</small>
          </span>
          {attachment.available === false
            ? <small role="status" className={styles.unavailable}>文件暂不可用</small>
            : <Button size="sm" variant="outline" icon={<Download size={15} />} onClick={() => onDownload(attachment)}>下载</Button>}
        </div>)}
      </div>
    </section>)}
  </div>
}
