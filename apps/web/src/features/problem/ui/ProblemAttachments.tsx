'use client'

import { Download, Paperclip, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import collisionStyles from './ProblemForm.collision.module.css'
import styles from './ProblemForm.unified.module.css'

export type ProblemAttachmentItem = {
  id: number
  fileName: string
  fileSize: number
  fileUrl?: string
}

export type ProblemRemoteAttachmentItem = {
  filename: string
  downloadLink: string
}

export type AttachmentUploadError = {
  file: File
  userMessage: string
}

type Props = {
  attachments: ProblemAttachmentItem[]
  remoteAttachments: ProblemRemoteAttachmentItem[]
  loading: boolean
  uploading: boolean
  uploadError?: AttachmentUploadError | null
  downloadingFilename: string | null
  downloadingAttachmentId?: number | null
  onUpload: (event: React.ChangeEvent<HTMLInputElement>) => void
  onRetryUpload?: (file: File) => void
  onDownloadLocal?: (attachment: ProblemAttachmentItem) => void
  onDelete: (id: number) => void
  onDownloadRemote: (attachment: ProblemRemoteAttachmentItem) => void
}

const formatFileSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function ProblemAttachments({
  attachments,
  remoteAttachments,
  loading,
  uploading,
  uploadError = null,
  downloadingFilename,
  downloadingAttachmentId = null,
  onUpload,
  onRetryUpload,
  onDownloadLocal,
  onDelete,
  onDownloadRemote,
}: Props) {
  return (
    <div className={styles.attachmentSection}>
      <div className={styles.attachmentUploadBox}>
        <label htmlFor="problem-attachment-upload" className={styles.fieldLabel}>上传本地附件</label>
        <p className={styles.fieldHint}>
          支持 PDF、ZIP、RAR、7Z、TXT、CPP、C、PY、JAVA、PAS、IN、OUT、MD 格式，单个文件最大 50MB。
        </p>
        <div className={styles.attachmentUploadRow}>
          <Input
            id="problem-attachment-upload"
            type="file"
            accept=".pdf,.zip,.rar,.7z,.txt,.cpp,.c,.py,.java,.pas,.in,.out,.md"
            onChange={onUpload}
            disabled={uploading}
            className={styles.fileInputControl}
          />
          {uploading && <span role="status" className={styles.fieldHint}>正在上传附件…</span>}
        </div>
        {uploadError && (
          <div className={styles.inlineAlertRow} role="alert">
            <span>{uploadError.userMessage}</span>
            {onRetryUpload && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploading}
                onClick={() => onRetryUpload(uploadError.file)}
              >
                重试上传
              </Button>
            )}
          </div>
        )}
      </div>

      <div className={styles.attachmentGroup}>
        <div className={styles.attachmentGroupHeader}>
          <span className={styles.fieldLabel}>本地附件</span>
          <span className={styles.workspaceCount}>{attachments.length} 个文件</span>
        </div>

        {loading ? (
          <div className={styles.attachmentEmpty}>
            <span className={['resource-skeleton-line', collisionStyles.u2].join(' ')} aria-label="内容正在准备" />
          </div>
        ) : attachments.length === 0 ? (
          <div className={styles.attachmentEmpty}>暂无本地附件</div>
        ) : (
          <div className={styles.attachmentList}>
            {attachments.map((attachment) => (
              <div key={attachment.id} className={styles.attachmentRow}>
                <div className={styles.attachmentInfo}>
                  <Paperclip aria-hidden="true" size={18} className={styles.attachmentIcon} />
                  <div className={styles.attachmentText}>
                    <div className={styles.attachmentName}>{attachment.fileName}</div>
                    <div className={styles.attachmentMeta}>
                      <span>{formatFileSize(attachment.fileSize)}</span>
                      <StatusBadge variant="neutral">本地</StatusBadge>
                    </div>
                  </div>
                </div>
                <div className={styles.attachmentActions}>
                  {attachment.fileUrl && onDownloadLocal && (
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      icon={<Download size={14} aria-hidden="true" />}
                      loading={downloadingAttachmentId === attachment.id}
                      disabled={downloadingAttachmentId !== null}
                      onClick={() => onDownloadLocal(attachment)}
                    >
                      下载
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    icon={<Trash2 size={14} aria-hidden="true" />}
                    onClick={() => onDelete(attachment.id)}
                    className={styles.dangerGhostButton}
                  >
                    删除
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {remoteAttachments.length > 0 && (
        <div className={styles.attachmentGroup}>
          <div className={styles.attachmentGroupHeader}>
            <span className={styles.fieldLabel}>远程 OJ 附件</span>
            <span className={styles.workspaceCount}>{remoteAttachments.length} 个待转存</span>
          </div>
          <div className={styles.attachmentList}>
            {remoteAttachments.map((attachment) => {
              const isDownloading = downloadingFilename === attachment.filename
              return (
                <div key={`${attachment.filename}-${attachment.downloadLink}`} className={styles.attachmentRemoteRow}>
                  <div className={styles.attachmentInfo}>
                    <Download aria-hidden="true" size={18} className={styles.attachmentIcon} />
                    <div className={styles.attachmentText}>
                      <div className={styles.attachmentName}>{attachment.filename}</div>
                      <div className={styles.attachmentMeta}>
                        <StatusBadge variant={isDownloading ? 'info' : 'warning'}>
                          {isDownloading ? '转存中' : '待转存'}
                        </StatusBadge>
                      </div>
                    </div>
                  </div>
                  <div className={styles.attachmentActions}>
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      loading={isDownloading}
                      onClick={() => onDownloadRemote(attachment)}
                      disabled={downloadingFilename !== null}
                    >
                      {isDownloading ? '转存中…' : '转存到本系统'}
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
