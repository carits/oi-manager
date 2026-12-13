'use client'

import { useEffect, useRef, useState } from 'react'
import { Download, FileText, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { MarkdownRenderer } from '@/components/ui/MarkdownRenderer'
import { StatusBadge } from '@/components/ui/StatusBadge'
import styles from './ProblemForm.unified.module.css'

export type ProblemContentVersion = {
  id?: string
  format: 'markdown' | 'pdf'
  language: 'zh' | 'en' | null
  content: string | null
  fileUrl: string | null
  isVisible: boolean
}

export type ContentPdfError = {
  index: number
  userMessage: string
  file: File
}

type Props = {
  kind: 'statement' | 'solution'
  items: ProblemContentVersion[]
  mode: 'create' | 'edit'
  problemId?: string
  editMode?: 'edit' | 'preview'
  onEditModeChange?: (mode: 'edit' | 'preview') => void
  uploadingPdfIndex?: number | null
  pdfError?: ContentPdfError | null
  onUpdate: (index: number, updates: Partial<ProblemContentVersion>) => void
  onRemove: (index: number) => void
  onAdd: (format: 'markdown' | 'pdf', language: 'zh' | 'en' | null) => void
  onUploadPdf: (index: number, file: File) => void
  onDownloadPdf?: (fileUrl: string, label: string) => void
}

function versionLabel(item: ProblemContentVersion): string {
  if (item.format === 'pdf') return 'PDF 文件'
  if (item.language === 'zh') return '中文 Markdown'
  if (item.language === 'en') return '英文 Markdown'
  return 'Markdown'
}

export function ProblemContentVersions({
  kind,
  items,
  mode,
  problemId,
  uploadingPdfIndex = null,
  pdfError = null,
  onUpdate,
  onRemove,
  onAdd,
  onUploadPdf,
  onDownloadPdf,
}: Props) {
  const isStatement = kind === 'statement'
  const noun = isStatement ? '题面' : '题解'
  const [activeIndex, setActiveIndex] = useState(0)
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit')
  const [pendingDeleteIndex, setPendingDeleteIndex] = useState<number | null>(null)
  const prevCountRef = useRef(items.length)

  useEffect(() => {
    if (items.length > prevCountRef.current) {
      setActiveIndex(items.length - 1)
      setViewMode('edit')
    } else if (items.length === 0) {
      setActiveIndex(0)
    } else if (activeIndex >= items.length) {
      setActiveIndex(items.length - 1)
    }
    prevCountRef.current = items.length
  }, [items.length, activeIndex])

  const has = (format: 'markdown' | 'pdf', language: 'zh' | 'en' | null) =>
    items.some((item) => item.format === format && item.language === language)

  const allAdded = has('markdown', 'zh') && has('markdown', 'en') && has('pdf', null)
  const safeIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : -1
  const currentItem = safeIndex >= 0 ? items[safeIndex] : null
  const currentLabel = currentItem ? versionLabel(currentItem) : ''
  const isUploadingCurrentPdf = safeIndex >= 0 && uploadingPdfIndex === safeIndex
  const currentPdfError = safeIndex >= 0 && pdfError?.index === safeIndex ? pdfError : null

  const confirmDelete = () => {
    if (pendingDeleteIndex === null) return
    const targetIndex = pendingDeleteIndex
    setPendingDeleteIndex(null)
    onRemove(targetIndex)
  }

  return (
    <div className={styles.versionContainer}>
      {items.length === 0 ? (
        <div className={styles.versionEmpty}>
          <p className={styles.versionEmptyText}>尚未添加{noun}版本，选择一种格式开始编写。</p>
          <div className={styles.versionQuickActions}>
            <Button type="button" variant="outline" size="sm" onClick={() => onAdd('markdown', 'zh')}>
              + 中文 Markdown
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => onAdd('markdown', 'en')}>
              + 英文 Markdown
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => onAdd('pdf', null)}>
              + 上传 PDF
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className={styles.versionBar}>
            <div className={styles.versionTabs} role="tablist" aria-label={`${noun}版本列表`}>
              {items.map((item, index) => {
                const selected = index === safeIndex
                return (
                  <Button
                    key={item.id || `${item.format}-${item.language}-${index}`}
                    type="button"
                    variant="ghost"
                    size="sm"
                    role="tab"
                    aria-selected={selected}
                    className={selected ? `${styles.versionTab} ${styles.versionTabActive}` : styles.versionTab}
                    onClick={() => setActiveIndex(index)}
                  >
                    <span>{versionLabel(item)}</span>
                    {!item.isVisible && <span className={styles.versionHiddenTag}>（隐藏）</span>}
                  </Button>
                )
              })}
            </div>

            {!allAdded && (
              <Select
                aria-label={`添加${noun}版本`}
                defaultValue=""
                onChange={(event) => {
                  const value = event.target.value
                  if (value === 'markdown-zh') onAdd('markdown', 'zh')
                  else if (value === 'markdown-en') onAdd('markdown', 'en')
                  else if (value === 'pdf') onAdd('pdf', null)
                  event.target.value = ''
                }}
                className={styles.versionAddSelect}
              >
                <option value="">+ 添加{noun}版本</option>
                <option value="markdown-zh" disabled={has('markdown', 'zh')}>
                  中文 Markdown{has('markdown', 'zh') ? '（已添加）' : ''}
                </option>
                <option value="markdown-en" disabled={has('markdown', 'en')}>
                  英文 Markdown{has('markdown', 'en') ? '（已添加）' : ''}
                </option>
                <option value="pdf" disabled={has('pdf', null)}>
                  上传 PDF{has('pdf', null) ? '（已添加）' : ''}
                </option>
              </Select>
            )}
          </div>

          {currentItem && (
            <div className={styles.versionWorkspace} role="tabpanel" aria-label={`${noun}：${currentLabel}`}>
              <div className={styles.versionToolbar}>
                <div className={styles.versionToolbarGroup}>
                  {currentItem.format === 'markdown' ? (
                    <div className={styles.segmentedControl} role="group" aria-label={`切换${noun}编辑与预览`}>
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        onClick={() => setViewMode('edit')}
                        className={styles.segmentedButton}
                        aria-pressed={viewMode === 'edit'}
                      >
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        onClick={() => setViewMode('preview')}
                        className={styles.segmentedButton}
                        aria-pressed={viewMode === 'preview'}
                      >
                        预览
                      </Button>
                    </div>
                  ) : (
                    <StatusBadge variant={currentItem.fileUrl ? 'success' : 'neutral'}>
                      {currentItem.fileUrl ? 'PDF 已上传' : '等待上传 PDF'}
                    </StatusBadge>
                  )}
                </div>

                <div className={styles.versionToolbarGroup}>
                  <label className={styles.visibilityCheckbox}>
                    <Input
                      type="checkbox"
                      checked={currentItem.isVisible}
                      onChange={(event) => onUpdate(safeIndex, { isVisible: event.target.checked })}
                    />
                    <span>对外可见</span>
                  </label>
                  <StatusBadge variant={currentItem.isVisible ? 'success' : 'neutral'}>
                    {currentItem.isVisible ? '可见' : '隐藏'}
                  </StatusBadge>
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    icon={<Trash2 size={14} aria-hidden="true" />}
                    onClick={() => setPendingDeleteIndex(safeIndex)}
                    className={styles.dangerGhostButton}
                  >
                    删除版本
                  </Button>
                </div>
              </div>

              {currentItem.format === 'markdown' ? (
                viewMode === 'edit' ? (
                  <Textarea
                    aria-label={`${noun}内容（${currentLabel}）`}
                    value={currentItem.content || ''}
                    onChange={(event) => onUpdate(safeIndex, { content: event.target.value })}
                    className={isStatement ? styles.statementTextarea : styles.solutionTextarea}
                    placeholder={`请输入${noun}内容（支持 Markdown 和 LaTeX 公式）`}
                  />
                ) : (
                  <div
                    className={
                      isStatement
                        ? `${styles.markdownPreview} ${styles.markdownPreviewStatement}`
                        : styles.markdownPreview
                    }
                  >
                    {currentItem.content?.trim() ? (
                      <MarkdownRenderer content={currentItem.content} />
                    ) : (
                      <span className={styles.markdownEmpty}>暂无{noun}内容</span>
                    )}
                  </div>
                )
              ) : mode === 'edit' && problemId ? (
                <div className={styles.pdfPanel}>
                  <div className={styles.pdfStatusRow}>
                    <div className={styles.pdfMetaGroup}>
                      <FileText size={18} aria-hidden="true" className={styles.attachmentIcon} />
                      <span className={styles.attachmentName}>
                        {currentItem.fileUrl ? `已关联${noun} PDF 文档` : `尚未上传${noun} PDF 文档`}
                      </span>
                    </div>
                    {currentItem.fileUrl && onDownloadPdf && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        icon={<Download size={14} aria-hidden="true" />}
                        onClick={() => onDownloadPdf(currentItem.fileUrl!, `${noun}.pdf`)}
                      >
                        下载当前 PDF
                      </Button>
                    )}
                  </div>

                  <div className={styles.pdfUploadControls}>
                    <Input
                      type="file"
                      accept=".pdf"
                      aria-label={`选择${noun} PDF 文件`}
                      disabled={isUploadingCurrentPdf}
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        if (file) onUploadPdf(safeIndex, file)
                        event.target.value = ''
                      }}
                      className={styles.fileInputControl}
                    />
                    {isUploadingCurrentPdf && <span role="status" className={styles.fieldHint}>正在上传 PDF…</span>}
                  </div>

                  {currentPdfError && (
                    <div className={styles.inlineAlertRow} role="alert">
                      <span>{currentPdfError.userMessage}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isUploadingCurrentPdf}
                        onClick={() => onUploadPdf(safeIndex, currentPdfError.file)}
                      >
                        重试上传
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <div className={styles.pdfPanel}>
                  <p className={styles.fieldHint}>请先保存题目后再上传 PDF。</p>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <ConfirmModal
        isOpen={pendingDeleteIndex !== null}
        onClose={() => setPendingDeleteIndex(null)}
        onConfirm={confirmDelete}
        title={`删除${noun}版本`}
        message={
          pendingDeleteIndex !== null && items[pendingDeleteIndex]
            ? `确定要删除「${versionLabel(items[pendingDeleteIndex])}」吗？删除后将在保存题目内容时生效。`
            : `确定要删除该${noun}版本吗？`
        }
        confirmText="确认删除"
        danger
      />
    </div>
  )
}
