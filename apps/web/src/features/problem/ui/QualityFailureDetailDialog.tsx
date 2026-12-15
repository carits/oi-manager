'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Copy, Download } from 'lucide-react'
import type { EndpointData, ProblemContracts, ProblemTestdataFile } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { DetailDialog } from '@/components/ui/Dialogs'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import { saveBlobDownload } from '@/lib/download'
import { publicErrorMessage } from '@/lib/humanErrors'
import { downloadProblemTestdata } from '../api/problemFilesApi'
import { listProblemTestdata } from '../api/problemJudgeSettingsApi'
import styles from './QualityFailureDetailDialog.module.css'

type FailureItem = EndpointData<typeof ProblemContracts.getReleaseWorkbench>['releaseQuality']['failures'][number]

const MAX_AUTO_FETCH_BYTES = 4 * 1024 * 1024
const MAX_PREVIEW_BYTES = 16 * 1024
const MAX_PREVIEW_LINES = 120

interface FilePreviewState {
  filename: string
  file: ProblemTestdataFile | null
  loading: boolean
  content: string | null
  truncated: boolean
  tooLarge: boolean
  error: string | null
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

async function readPreviewFromBlob(blob: Blob, totalBytes: number): Promise<{ content: string; truncated: boolean }> {
  const sliced = blob.size > MAX_PREVIEW_BYTES ? blob.slice(0, MAX_PREVIEW_BYTES) : blob
  const rawText = await sliced.text()
  const lines = rawText.split(/\r?\n/)
  const linesTruncated = lines.length > MAX_PREVIEW_LINES
  const content = linesTruncated ? lines.slice(0, MAX_PREVIEW_LINES).join('\n') : rawText
  return {
    content,
    truncated: totalBytes > MAX_PREVIEW_BYTES || blob.size > MAX_PREVIEW_BYTES || linesTruncated,
  }
}

export function QualityFailureDetailDialog({
  isOpen,
  problemId,
  failure,
  hrefPrefix,
  onClose,
}: {
  isOpen: boolean
  problemId: string
  failure: FailureItem | null
  hrefPrefix: string
  onClose: () => void
}) {
  const toast = useToast()
  const [inputPreview, setInputPreview] = useState<FilePreviewState | null>(null)
  const [outputPreview, setOutputPreview] = useState<FilePreviewState | null>(null)
  const [downloadingName, setDownloadingName] = useState<string | null>(null)

  const loadFiles = useCallback(async () => {
    if (!failure) return
    const needInput = Boolean(failure.inputName)
    const needOutput = Boolean(failure.outputName)
    if (!needInput && !needOutput) {
      setInputPreview(null)
      setOutputPreview(null)
      return
    }
    setInputPreview(needInput ? { filename: failure.inputName!, file: null, loading: true, content: null, truncated: false, tooLarge: false, error: null } : null)
    setOutputPreview(needOutput ? { filename: failure.outputName!, file: null, loading: true, content: null, truncated: false, tooLarge: false, error: null } : null)

    try {
      const testdata = await listProblemTestdata(problemId)
      const byName = new Map(testdata.files.map(file => [file.filename, file]))

      const loadOne = async (
        filename: string,
        setter: (state: FilePreviewState) => void,
      ) => {
        const file = byName.get(filename) || null
        if (!file) {
          setter({ filename, file: null, loading: false, content: null, truncated: false, tooLarge: false, error: '未在当前测试数据中找到该文件（可能已删除或更名）。' })
          return
        }
        if (file.size > MAX_AUTO_FETCH_BYTES) {
          setter({ filename, file, loading: false, content: null, truncated: true, tooLarge: true, error: null })
          return
        }
        try {
          const downloaded = await downloadProblemTestdata(problemId, file.id)
          const preview = await readPreviewFromBlob(downloaded.blob, file.size)
          setter({ filename, file, loading: false, content: preview.content, truncated: preview.truncated, tooLarge: false, error: null })
        } catch (cause) {
          setter({ filename, file, loading: false, content: null, truncated: false, tooLarge: false, error: publicErrorMessage(cause, '读取文件内容失败') })
        }
      }

      await Promise.all([
        needInput ? loadOne(failure.inputName!, setInputPreview) : Promise.resolve(),
        needOutput ? loadOne(failure.outputName!, setOutputPreview) : Promise.resolve(),
      ])
    } catch (cause) {
      const message = publicErrorMessage(cause, '测试数据列表读取失败')
      if (needInput) setInputPreview({ filename: failure.inputName!, file: null, loading: false, content: null, truncated: false, tooLarge: false, error: message })
      if (needOutput) setOutputPreview({ filename: failure.outputName!, file: null, loading: false, content: null, truncated: false, tooLarge: false, error: message })
    }
  }, [failure, problemId])

  useEffect(() => {
    if (!isOpen || !failure) return
    void loadFiles()
  }, [isOpen, failure, loadFiles])

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`已复制${label}`)
    } catch {
      toast.error('复制失败，请手动选中复制')
    }
  }

  const handleDownload = async (state: FilePreviewState) => {
    if (!state.file || downloadingName) return
    setDownloadingName(state.filename)
    try {
      const downloaded = await downloadProblemTestdata(problemId, state.file.id)
      saveBlobDownload(downloaded.blob, state.filename)
    } catch (cause) {
      toast.error(publicErrorMessage(cause, '下载文件失败'))
    } finally {
      setDownloadingName(null)
    }
  }

  const renderFileCard = (label: string, state: FilePreviewState | null) => {
    if (!state) return null
    return (
      <section className={styles.fileCard} aria-label={label}>
        <div className={styles.sectionHeader}>
          <h4 className={styles.sectionTitle}>
            <span>{label}</span>
            <code className={styles.fileBadge}>{state.filename}</code>
            {state.file && <span className={styles.sizeHint}>{formatBytes(state.file.size)}</span>}
          </h4>
          <div className={styles.sectionActions}>
            {state.content !== null && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                icon={<Copy size={14} aria-hidden="true" />}
                onClick={() => void handleCopy(state.content!, label)}
              >
                复制
              </Button>
            )}
            {state.file && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                icon={<Download size={14} aria-hidden="true" />}
                loading={downloadingName === state.filename}
                onClick={() => void handleDownload(state)}
              >
                下载
              </Button>
            )}
          </div>
        </div>

        {state.loading ? (
          <p className={styles.muted} role="status">正在读取文件内容…</p>
        ) : state.error ? (
          <p className={styles.muted} role="alert">{state.error}</p>
        ) : state.tooLarge ? (
          <p className={styles.muted}>文件超过 4 MB，为避免页面卡顿未自动加载预览，请点击右上角「下载」查看完整内容。</p>
        ) : (
          <>
            <pre className={styles.codePre}>{state.content === '' ? '（空文件）' : state.content}</pre>
            {state.truncated && (
              <p className={styles.muted}>内容较长，仅预览前 {MAX_PREVIEW_LINES} 行 / 16 KB，完整内容请点击「下载」。</p>
            )}
          </>
        )}
      </section>
    )
  }

  if (!failure) return null

  const baseHref = `${hrefPrefix}/problems/${problemId}/manage`
  const primaryActionHref = failure.actionHref.replace(/^\/problems\//, `${hrefPrefix}/problems/`)
  const extraLink = failure.stageCode === 'input_validation'
    ? { label: '前往修改 Validator', href: `${baseHref}?section=testdata&focus=validator` }
    : failure.stageCode === 'standard_verification'
      ? { label: '前往修改 STD', href: `${baseHref}?section=testdata&focus=standard` }
      : null

  return (
    <DetailDialog
      isOpen={isOpen}
      onClose={onClose}
      title={failure.title}
      size="xl"
    >
      <div className={styles.body}>
        <dl className={styles.metaGrid}>
          <div className={styles.metaItem}>
            <dt>检查阶段</dt>
            <dd>{failure.stageName}</dd>
          </div>
          {failure.caseIndex != null && (
            <div className={styles.metaItem}>
              <dt>测试点编号</dt>
              <dd>#{failure.caseIndex}</dd>
            </div>
          )}
          {failure.verdict && (
            <div className={styles.metaItem}>
              <dt>判定结果</dt>
              <dd><StatusBadge variant="error">{failure.verdict}</StatusBadge></dd>
            </div>
          )}
          {failure.timeMs != null && (
            <div className={styles.metaItem}>
              <dt>运行耗时</dt>
              <dd>{failure.timeMs} ms</dd>
            </div>
          )}
          {failure.memoryKb != null && (
            <div className={styles.metaItem}>
              <dt>内存占用</dt>
              <dd>{failure.memoryKb >= 1024 ? `${(failure.memoryKb / 1024).toFixed(1)} MB` : `${failure.memoryKb} KB`}</dd>
            </div>
          )}
        </dl>

        <section className={styles.section} aria-label="失败详情">
          <div className={styles.sectionHeader}>
            <h4 className={styles.sectionTitle}>详细报错</h4>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon={<Copy size={14} aria-hidden="true" />}
              onClick={() => void handleCopy(failure.detail, '报错详情')}
            >
              复制报错
            </Button>
          </div>
          <pre className={styles.detailPre}>{failure.detail}</pre>
        </section>

        {(inputPreview || outputPreview) && (
          <div className={styles.filesGrid}>
            {renderFileCard('输入文件', inputPreview)}
            {renderFileCard('正式答案', outputPreview)}
          </div>
        )}

        <div className={styles.footer}>
          <div className={styles.footerLinks}>
            {extraLink && (
              <Link prefetch={false} className={styles.footerLink} href={extraLink.href} onClick={onClose}>
                {extraLink.label}
              </Link>
            )}
            <Link prefetch={false} className={styles.footerLink} href={primaryActionHref} onClick={onClose}>
              {failure.stageCode === 'input_validation' || failure.stageCode === 'standard_verification' ? '前往管理测试数据' : failure.actionLabel}
            </Link>
          </div>
          <Button type="button" variant="primary" onClick={onClose}>关闭</Button>
        </div>
      </div>
    </DetailDialog>
  )
}
