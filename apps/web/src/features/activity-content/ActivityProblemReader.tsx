'use client'

import type { ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/FormControls'
import { MarkdownRenderer } from '@/components/ui/MarkdownRenderer'
import { ActivityProblemLayout } from './ActivityProblemLayout'
import { activityProblemLabel, type ActivityMetadataItem, type ActivityProblemSummary } from './model'
import styles from './ActivityContent.module.css'

export type ActivityStatement = {
  id: string
  label: string
  detail?: string
  format: 'markdown' | 'pdf'
  content?: string | null
  fileUrl?: string | null
}

export function ActivityDocument({
  document,
  resourceUrl,
}: {
  document?: ActivityStatement
  resourceUrl?: (url: string) => string
}) {
  if (!document) return <div className={styles.documentEmpty}>暂无内容</div>
  if (document.format === 'pdf' && document.fileUrl) {
    const url = resourceUrl ? resourceUrl(document.fileUrl) : document.fileUrl
    return <div className={styles.document}>
      <a href={url} target="_blank" rel="noopener noreferrer">在新窗口查看 PDF</a>
      <iframe className={styles.documentPdf} src={url} title={document.label} />
    </div>
  }
  return <div className={styles.document}>
    <MarkdownRenderer content={document.content || ''} resourceUrl={resourceUrl} />
  </div>
}

export function ActivityProblemReader({
  problems,
  selectedId,
  onSelect,
  title,
  metadata,
  source,
  statements,
  selectedStatementId,
  onSelectStatement,
  resourceUrl,
  contentState,
  documentActions,
  actions,
}: {
  problems: ActivityProblemSummary[]
  selectedId?: string | null
  onSelect: (id: string) => void
  title: string
  metadata: ActivityMetadataItem[]
  source?: ActivityMetadataItem
  statements: ActivityStatement[]
  selectedStatementId?: string | null
  onSelectStatement: (id: string) => void
  resourceUrl?: (url: string) => string
  contentState?: ReactNode
  documentActions?: (statement: ActivityStatement) => ReactNode
  actions: ReactNode
}) {
  const statement = statements.find(item => item.id === selectedStatementId) || statements[0]
  const selected = problems.find(item => item.id === selectedId)
  const editAction = statement && documentActions?.(statement)
  const renderValue = (item: ActivityMetadataItem) => item.href
    ? <a href={item.href} target={item.external ? '_blank' : undefined} rel={item.external ? 'noopener noreferrer' : undefined}>
      {item.value}{item.external && <ExternalLink size={12} aria-hidden="true" />}
    </a>
    : item.value
  return <ActivityProblemLayout
    navigation={<div className={styles.readerNavigation}>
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
    content={<article className={styles.readerArticle} data-testid="activity-problem-reader">
      {selected && <>
        <header className={styles.readerIdentity}>
          <h3>{activityProblemLabel(selected.orderIndex)} - {title}</h3>
          {source && <span className={styles.readerSource}>{renderValue(source)}</span>}
        </header>
        <dl className={styles.readerMetadata}>{metadata.map(item => <div key={item.label}>
          <dt>{item.label}</dt><dd>{renderValue(item)}</dd>
        </div>)}</dl>
      </>}
      <div className={styles.readerBody}>
        {(statements.length > 1 || editAction) && <div className={styles.statementToolbar}>
          {statements.length > 1 && <Select
            aria-label="题面版本"
            className={styles.statementSelect}
            value={statement?.id || ''}
            onChange={event => onSelectStatement(event.target.value)}
          >
            {statements.map(item => <option key={item.id} value={item.id} title={item.detail}>
              {item.label}
            </option>)}
          </Select>}
          {editAction}
        </div>}
        <div className={styles.readerDocument}>
          {contentState || <>
            <ActivityDocument document={statement} resourceUrl={resourceUrl} />
          </>}
        </div>
      </div>
    </article>}
    actions={<div className={styles.readerActions}>{actions}</div>}
  />
}
