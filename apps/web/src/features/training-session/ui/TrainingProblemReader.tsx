'use client'

import { useEffect, useMemo, useState } from 'react'
import { Download, FileText } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/FormControls'
import { MarkdownRenderer } from '@/components/ui/MarkdownRenderer'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { saveBlobDownload } from '@/lib/download'
import { downloadTrainingProblemFile, getTrainingProblemContent, trainingProblemFileUrl } from '../api/trainingSessionApi'
import styles from './TrainingClassroom.module.css'

type Content = Awaited<ReturnType<typeof getTrainingProblemContent>>

function fileUrl(path: string) {
  if (/^https?:\/\//.test(path)) return path
  return `${process.env.NEXT_PUBLIC_API_URL || ''}${path}`
}

function problemLabel(index: number) {
  let value = index + 1
  let label = ''
  while (value > 0) {
    value--
    label = String.fromCharCode(65 + value % 26) + label
    value = Math.floor(value / 26)
  }
  return label
}

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

export function TrainingProblemReader({
  sessionId,
  stageId,
  groupId,
  sessionProblemId,
}: {
  sessionId: string
  stageId: string
  groupId: string
  sessionProblemId: string
}) {
  const toast = useToast()
  const [content, setContent] = useState<Content>()
  const [error, setError] = useState('')
  const [active, setActive] = useState<'statement' | 'solution' | 'attachments'>('statement')
  const [statementId, setStatementId] = useState('')
  const [solutionId, setSolutionId] = useState('')

  useEffect(() => {
    let current = true
    setContent(undefined)
    setError('')
    setActive('statement')
    void getTrainingProblemContent(sessionId, { stageId, groupId, sessionProblemId })
      .then(value => {
        if (!current) return
        setContent(value)
        setStatementId(value.statements[0]?.id || '')
        setSolutionId(value.solutions[0]?.id || '')
      })
      .catch(reason => {
        if (current) setError(publicErrorMessage(reason, '题目内容加载失败'))
      })
    return () => { current = false }
  }, [groupId, sessionId, sessionProblemId, stageId])

  const statement = useMemo(() => content?.statements.find(item => item.id === statementId) || content?.statements[0], [content, statementId])
  const solution = useMemo(() => content?.solutions.find(item => item.id === solutionId) || content?.solutions[0], [content, solutionId])
  const scope = useMemo(() => ({ stageId, groupId, sessionProblemId }), [groupId, sessionProblemId, stageId])
  const scopedFileUrl = (path: string) => {
    const fileId = path.match(/^\/api\/files\/([^/]+)\/download$/)?.[1]
    return fileId ? trainingProblemFileUrl(sessionId, fileId, scope) : fileUrl(path)
  }

  const download = async (attachment: NonNullable<Content>['attachments'][number]) => {
    try {
      const fileId = attachment.fileUrl.match(/^\/api\/files\/([^/]+)\/download$/)?.[1]
      if (fileId) {
        const result = await downloadTrainingProblemFile(sessionId, fileId, scope)
        saveBlobDownload(result.blob, attachment.fileName)
      } else {
        window.open(fileUrl(attachment.fileUrl), '_blank', 'noopener,noreferrer')
      }
    } catch (reason) {
      toast.error(publicErrorMessage(reason, '附件下载失败'))
    }
  }

  if (error) return <div className={styles.readerState} role="alert">{error}</div>
  if (!content) return <div className={styles.readerState}>正在加载题目内容…</div>

  return <div className={styles.problemReader}>
    <header className={styles.problemReaderHeader}>
      <div>
        <span className={styles.problemOrder}>{problemLabel(content.orderIndex)}</span>
        <h3>{content.alias || content.title}</h3>
        {content.alias && <p>{content.title}</p>}
      </div>
      <dl>
        <div><dt>来源</dt><dd>{content.source.platform} {content.source.problemId}</dd></div>
        <div><dt>时间限制</dt><dd>{content.limits.timeMs == null ? '未设置' : `${content.limits.timeMs} ms`}</dd></div>
        <div><dt>空间限制</dt><dd>{content.limits.memoryMb == null ? '未设置' : `${content.limits.memoryMb} MB`}</dd></div>
      </dl>
    </header>

    <div className={styles.contentTabs} role="tablist" aria-label="训练题目内容">
      <Button type="button" size="sm" variant={active === 'statement' ? 'primary' : 'text'} role="tab" aria-selected={active === 'statement'} onClick={() => setActive('statement')}>题目</Button>
      {(content.canViewSolutions || content.solutions.length > 0) && <Button type="button" size="sm" variant={active === 'solution' ? 'primary' : 'text'} role="tab" aria-selected={active === 'solution'} onClick={() => setActive('solution')}>题解</Button>}
      <Button type="button" size="sm" variant={active === 'attachments' ? 'primary' : 'text'} role="tab" aria-selected={active === 'attachments'} onClick={() => setActive('attachments')}>附件{content.attachments.length ? `（${content.attachments.length}）` : ''}</Button>
    </div>

    {active === 'statement' && <div className={styles.contentBody}>
      {content.statements.length > 1 && <Select aria-label="选择题面版本" value={statement?.id || ''} onChange={event => setStatementId(event.target.value)}>
        {content.statements.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </Select>}
      {!statement ? <p className={styles.readerState}>暂无题面内容</p> : statement.format === 'pdf' && statement.fileUrl
        ? <iframe className={styles.problemPdf} src={scopedFileUrl(statement.fileUrl)} title={statement.label} />
        : <MarkdownRenderer content={statement.content || ''} />}
    </div>}

    {active === 'solution' && <div className={styles.contentBody}>
      {content.solutions.length > 1 && <Select aria-label="选择题解版本" value={solution?.id || ''} onChange={event => setSolutionId(event.target.value)}>
        {content.solutions.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </Select>}
      {!solution ? <p className={styles.readerState}>{content.canViewSolutions ? '暂无可用题解' : '题解暂未公开'}</p> : solution.format === 'pdf' && solution.fileUrl
        ? <iframe className={styles.problemPdf} src={scopedFileUrl(solution.fileUrl)} title={solution.label} />
        : <MarkdownRenderer content={solution.content || ''} />}
    </div>}

    {active === 'attachments' && <div className={styles.attachmentList}>
      {!content.attachments.length && <p className={styles.readerState}>暂无附件</p>}
      {content.attachments.map(attachment => <div key={attachment.id} className={styles.attachmentRow}>
        <FileText size={18} aria-hidden="true" />
        <span><strong>{attachment.fileName}</strong><small>{formatBytes(attachment.fileSize)}{attachment.description ? ` · ${attachment.description}` : ''}</small></span>
        <Button size="sm" variant="outline" icon={<Download size={15} />} onClick={() => void download(attachment)}>下载</Button>
      </div>)}
    </div>}
  </div>
}
