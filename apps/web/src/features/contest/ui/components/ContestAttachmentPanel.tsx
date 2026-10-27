'use client'

import {
  ActivityAttachmentPanel,
  activityProblemLabel,
  type ActivityAttachment,
} from '@/features/activity-content'
import type { ContestProblem, Attachment } from '../../model/types'

interface ContestAttachmentPanelProps {
  problems: ContestProblem[]
  allAttachments: Record<string, Attachment[]>
  onDownload: (attachment: Attachment) => void
}

export function ContestAttachmentPanel({ problems, allAttachments, onDownload }: ContestAttachmentPanelProps) {
  const sourceById = new Map<string, Attachment>()
  const attachments: ActivityAttachment[] = problems.flatMap(problem =>
    (allAttachments[problem.id] || []).map(attachment => {
      const key = `${problem.id}:${attachment.id}`
      sourceById.set(key, attachment)
      return {
        id: key,
        problem: {
          id: problem.id,
          orderIndex: problem.orderIndex ?? 0,
          alias: problem.alias,
          title: problem.problemTitle || problem.alias || `第 ${activityProblemLabel(problem.orderIndex ?? 0)} 题`,
        },
        fileName: attachment.fileName,
        fileSize: attachment.fileSize,
        available: attachment.available,
        description: attachment.description,
      }
    }),
  )
  return <ActivityAttachmentPanel
    attachments={attachments}
    onDownload={attachment => {
      const source = sourceById.get(String(attachment.id))
      if (source) onDownload(source)
    }}
  />
}
