'use client'

import { DetailDialog } from '@/components/ui/Dialogs'
import { SubmissionDetailModal } from '@/features/submission'
import { TrainingSubmissionPanel } from './TrainingSubmissionPanel'

export type TrainingRankingSubmissionTarget = {
  scopeKey: string
  kind: 'ranking'
  userId: string
  userName: string
  problemId: string
  problemTitle: string
}

export type TrainingSubmissionTarget =
  | { scopeKey: string; kind: 'detail'; id: number; returnTo?: TrainingRankingSubmissionTarget }
  | TrainingRankingSubmissionTarget

type Props = {
  sessionId: string
  stageId: string
  groupId: string
  target: TrainingSubmissionTarget
  onClose: () => void
  onOpen: (id: number, returnTo?: TrainingRankingSubmissionTarget) => void
  onUpdated: () => void
}

export function TrainingSubmissionDialog({ sessionId, stageId, groupId, target, onClose, onOpen, onUpdated }: Props) {
  if (target.kind === 'detail') return <SubmissionDetailModal
    isOpen
    onClose={onClose}
    submissionId={target.id}
    activity={{ kind: 'training', id: sessionId }}
    onSubmissionUpdated={onUpdated}
  />

  return <DetailDialog isOpen onClose={onClose} title={target.userName + ' 在 ' + target.problemTitle + ' 的提交记录'} size="xl">
    <TrainingSubmissionPanel
      key={target.userId + ':' + target.problemId}
      sessionId={sessionId}
      stageId={stageId}
      groupId={groupId}
      problems={[]}
      initialProblemId={target.problemId}
      initialUserId={target.userId}
      initialHistoryScope="through-stage"
      lockContext
      onOpen={id => onOpen(id, target)}
    />
  </DetailDialog>
}
