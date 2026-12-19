'use client'

import type { ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { ActivityProblemLayout } from './ActivityProblemLayout'
import { ProblemReadingSurface, type ActivityStatement } from './ProblemReadingSurface'
import { activityProblemLabel, type ActivityMetadataItem, type ActivityProblemSummary } from './model'
import styles from './ActivityContent.module.css'

export { ActivityDocument, type ActivityStatement } from './ProblemReadingSurface'

export function ActivityProblemReader({
  problems, selectedId, onSelect, title, metadata, source, statements,
  selectedStatementId, onSelectStatement, resourceUrl, contentState, documentActions, actions, hideNavigation = false,
}: {
  problems: ActivityProblemSummary[]
  selectedId?: string | number | null
  onSelect: (id: string | number) => void
  title: string
  metadata: ActivityMetadataItem[]
  source?: ActivityMetadataItem
  statements: ActivityStatement[]
  selectedStatementId?: string | number | null
  onSelectStatement: (id: string | number) => void
  resourceUrl?: (url: string) => string
  contentState?: ReactNode
  documentActions?: (statement: ActivityStatement) => ReactNode
  actions: ReactNode
  hideNavigation?: boolean
}) {
  const selected = problems.find(item => item.id === selectedId)
  return <ActivityProblemLayout
    navigation={hideNavigation ? undefined : <div className={styles.readerNavigation}>
      {problems.map(problem => <Button
        key={problem.id}
        size="sm"
        variant="ghost"
        aria-pressed={problem.id === selectedId}
        className={styles.readerProblem}
        title={problem.alias || problem.title}
        aria-label={`${activityProblemLabel(problem.orderIndex)} - ${problem.alias || problem.title}`}
        onClick={() => onSelect(problem.id)}
      >
        <strong>{activityProblemLabel(problem.orderIndex)}</strong>
      </Button>)}
      {!problems.length && <div className={styles.documentEmpty}>暂无题目</div>}
    </div>}
    content={<ProblemReadingSurface
      testId="activity-problem-reader"
      title={selected ? `${activityProblemLabel(selected.orderIndex)} - ${title}` : undefined}
      source={source}
      metadata={metadata}
      statements={statements}
      selectedStatementId={selectedStatementId}
      onSelectStatement={onSelectStatement}
      resourceUrl={resourceUrl}
      contentState={contentState}
      documentActions={documentActions}
    />}
    actions={<div className={styles.readerActions}>{actions}</div>}
  />
}
