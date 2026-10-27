'use client'

import type { ReactNode } from 'react'
import { Download, FileText } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import styles from './ActivityFiles.module.css'

export type ActivityFile = {
  id: string | number
  fileName: string
  fileSize: number
  available?: boolean
  description?: string | null
  uploadedAt?: string
}

export function formatActivityFileSize(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

export function ActivityFileList<T extends ActivityFile>({
  files, onDownload, actions,
}: {
  files: T[]
  onDownload: (file: T) => void
  actions?: (file: T) => ReactNode
}) {
  return <ul className={styles.fileList}>
    {files.map(file => <li key={file.id} className={styles.fileRow}>
      <FileText className={styles.fileIcon} size={18} aria-hidden="true" />
      <div className={styles.fileInfo}>
        <strong>{file.fileName}</strong>
        <small>{formatActivityFileSize(file.fileSize)}</small>
        {file.description && <p>{file.description}</p>}
        {file.uploadedAt && <time dateTime={file.uploadedAt}>{new Date(file.uploadedAt).toLocaleString('zh-CN')}</time>}
      </div>
      <div className={styles.fileActions}>
        {file.available === false
          ? <small role="status" className={styles.unavailable}>文件暂不可用</small>
          : <Button size="sm" variant="ghost" iconOnly aria-label={`下载 ${file.fileName}`} title={`下载 ${file.fileName}`} icon={<Download size={16} />} onClick={() => onDownload(file)} />}
        {actions?.(file)}
      </div>
    </li>)}
  </ul>
}

export function ActivityProblemFiles<T extends ActivityFile>({ files, onDownload }: { files: T[]; onDownload: (file: T) => void }) {
  if (!files.length) return null
  return <section className={styles.problemFiles} aria-label="配套文件">
    <h4>配套文件</h4>
    <ActivityFileList files={files} onDownload={onDownload} />
  </section>
}
