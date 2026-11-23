'use client'

import type { ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import { Select } from '@/components/ui/FormControls'
import { MarkdownRenderer } from '@/components/ui/MarkdownRenderer'
import type { ActivityMetadataItem } from './model'
import styles from './ActivityContent.module.css'

export type ActivityStatement = {
  id: string | number
  label: string
  detail?: string
  format: 'markdown' | 'pdf'
  content?: string | null
  fileUrl?: string | null
}

function difficultyBand(value: string | number) {
  const match = String(value).match(/^D(\d+)/)
  if (!match) return 'pending'
  const level = Number(match[1])
  if (level <= 2) return 'beginner'
  if (level <= 5) return 'basic'
  if (level <= 8) return 'advanced'
  return 'expert'
}

function ReadingValue({ item }: { item: ActivityMetadataItem }) {
  const isDifficulty = item.label === '难度'
  const isLimit = item.label === '时间限制' || item.label === '空间限制'
  const className = isDifficulty ? styles.difficultyBadge : isLimit ? styles.limitValue : styles.metadataValue
  const props = isDifficulty ? { 'data-band': difficultyBand(item.value) } : undefined
  return item.href
    ? <a className={className} {...props} href={item.href} target={item.external ? '_blank' : undefined} rel={item.external ? 'noopener noreferrer' : undefined}>
      {item.value}{item.external && <ExternalLink size={12} aria-hidden="true" />}
    </a>
    : <span className={className} {...props}>{item.value}</span>
}

export function ProblemReadingHeader({ title, source, metadata = [], actions, headingLevel = 3 }: {
  title: string
  source?: ActivityMetadataItem
  metadata?: ActivityMetadataItem[]
  actions?: ReactNode
  headingLevel?: 1 | 3
}) {
  const Heading = headingLevel === 1 ? 'h1' : 'h3'
  return <>
    <header className={styles.readerIdentity}>
      <Heading>{title}</Heading>
      {source && <span className={styles.readerSource}><ReadingValue item={source} /></span>}
      {actions && <div className={styles.readerHeaderActions}>{actions}</div>}
    </header>
    <dl className={styles.readerMetadata}>{metadata.map(item => <div className={item.label === '时间限制' || item.label === '空间限制' ? styles.limitMeta : undefined} key={item.label}>
      <dt>{item.label}</dt><dd><ReadingValue item={item} /></dd>
    </div>)}</dl>
  </>
}

export function ActivityDocument({ document, resourceUrl }: {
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

export function ProblemReadingSurface({
  title, source, metadata, statements, selectedStatementId, onSelectStatement,
  resourceUrl, contentState, documentActions, testId = 'problem-reading-surface',
}: {
  title?: string
  source?: ActivityMetadataItem
  metadata?: ActivityMetadataItem[]
  statements: ActivityStatement[]
  selectedStatementId?: string | number | null
  onSelectStatement: (id: string | number) => void
  resourceUrl?: (url: string) => string
  contentState?: ReactNode
  documentActions?: (statement: ActivityStatement) => ReactNode
  testId?: string
}) {
  const statement = statements.find(item => item.id === selectedStatementId) || statements[0]
  const editAction = statement && documentActions?.(statement)
  return <article className={styles.readerArticle} data-testid={testId}>
    {title !== undefined && <ProblemReadingHeader title={title} source={source} metadata={metadata} />}
    <div className={styles.readerBody}>
      {(statements.length > 1 || editAction) && <div className={styles.statementToolbar}>
        {statements.length > 1 && <Select
          aria-label="题面版本"
          className={styles.statementSelect}
          value={statement?.id || ''}
          onChange={event => onSelectStatement(event.target.value)}
        >
          {statements.map(item => <option key={item.id} value={item.id} title={item.detail}>{item.label}</option>)}
        </Select>}
        {editAction}
      </div>}
      <div className={styles.readerDocument}>
        {contentState || <ActivityDocument document={statement} resourceUrl={resourceUrl} />}
      </div>
    </div>
  </article>
}
