'use client'

import { useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { Upload } from 'lucide-react'
import { DetailDialog } from '@/components/ui/Dialogs'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/FormControls'
import { savePreferredSubmissionLanguage } from '@/features/problem/api/useSubmissionLanguageChoices'
import { SubmissionCodeEditor } from './SubmissionCodeEditor'
import styles from './SubmissionCodeDialog.module.css'

const MAX_SOURCE_UPLOAD_BYTES = 256 * 1024
const SOURCE_FILE_ACCEPT = '.c,.cc,.cpp,.cxx,.h,.hpp,.py,.java,.go,.rs,.pas,.js,.ts,.txt'

function inferLanguageFromFilename(filename: string, options: SubmissionLanguageOption[]): string | null {
  const ext = filename.split('.').pop()?.toLowerCase() || ''
  const preferredOrder: Record<string, string[]> = {
    cpp: ['cpp20', 'cpp17', 'cpp14', 'cpp11', 'cpp'],
    cc: ['cpp20', 'cpp17', 'cpp14', 'cpp11', 'cpp'],
    cxx: ['cpp20', 'cpp17', 'cpp14', 'cpp11', 'cpp'],
    c: ['c11', 'c99', 'c'],
    py: ['python3', 'pypy3', 'python'],
    java: ['java'],
    pas: ['pascal'],
    go: ['go'],
    rs: ['rust'],
  }
  const candidates = preferredOrder[ext]
  if (!candidates) return null
  for (const candidate of candidates) {
    if (options.some(option => option.value === candidate)) return candidate
  }
  return null
}

export type SubmissionLanguageOption = {
  value: string
  label: string
}

export interface SubmissionCodeDialogProps {
  isOpen: boolean
  onClose: () => void
  title: string
  description?: string
  language: string
  languageOptions: SubmissionLanguageOption[]
  onLanguageChange: (language: string) => void
  code: string
  onCodeChange: (code: string) => void
  draftKey: string
  editorKey?: string | number
  onLocalDraftRestore?: (value: string) => void
  readOnly?: boolean
  showEditor?: boolean
  minHeight?: number
  languageMessage?: ReactNode
  beforeEditor?: ReactNode
  afterEditor?: ReactNode
  submissionHint?: ReactNode
  onSaveDraft?: () => void
  saveDraftLoading?: boolean
  saveDraftDisabled?: boolean
  submitLoading?: boolean
  submitDisabled?: boolean
  submitLabel?: string
  onSubmit: () => void
}

export function SubmissionCodeDialog({
  isOpen,
  onClose,
  title,
  description,
  language,
  languageOptions,
  onLanguageChange,
  code,
  onCodeChange,
  draftKey,
  editorKey,
  onLocalDraftRestore,
  readOnly = false,
  showEditor = true,
  minHeight = 360,
  languageMessage,
  beforeEditor,
  afterEditor,
  submissionHint,
  onSaveDraft,
  saveDraftLoading = false,
  saveDraftDisabled = false,
  submitLoading = false,
  submitDisabled = false,
  submitLabel = '提交评测',
  onSubmit,
}: SubmissionCodeDialogProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [uploadStatus, setUploadStatus] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)

  const handleLanguageSelect = (nextLanguage: string) => {
    savePreferredSubmissionLanguage(nextLanguage)
    onLanguageChange(nextLanguage)
  }

  const handleSourceFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > MAX_SOURCE_UPLOAD_BYTES) {
      setUploadStatus({ kind: 'error', text: '源码文件过大，请选择不超过 256 KB 的文本文件。' })
      return
    }
    try {
      const content = await file.text()
      if (!code.trim()) {
        const inferred = inferLanguageFromFilename(file.name, languageOptions)
        if (inferred && inferred !== language) {
          savePreferredSubmissionLanguage(inferred)
          onLanguageChange(inferred)
        }
      }
      onCodeChange(content)
      setUploadStatus({ kind: 'info', text: `已载入源码文件：${file.name}` })
    } catch {
      setUploadStatus({ kind: 'error', text: '读取本地源码文件失败，请确认文件可读后重试。' })
    }
  }

  return <DetailDialog
    isOpen={isOpen}
    onClose={onClose}
    title={title}
    description={description}
    size="xl"
  >
    <div className={styles.root}>
      {beforeEditor}
      {showEditor && <>
        <div className={styles.toolbar}>
          <label className={styles.languageField}>
            <span>语言</span>
            <Select value={language} disabled={readOnly || !languageOptions.length} onChange={event => handleLanguageSelect(event.target.value)}>
              {!languageOptions.some(option => option.value === language) && language && <option value={language}>当前语言不可用</option>}
              {languageOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          </label>
          {!readOnly && <div className={styles.uploadGroup}>
            <input
              ref={fileInputRef}
              type="file"
              accept={SOURCE_FILE_ACCEPT}
              className={styles.hiddenFileInput}
              onChange={event => void handleSourceFileChange(event)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={<Upload size={14} />}
              onClick={() => fileInputRef.current?.click()}
            >
              上传本地源码
            </Button>
          </div>}
        </div>
        {uploadStatus && <div className={uploadStatus.kind === 'error' ? styles.uploadError : styles.uploadInfo} role={uploadStatus.kind === 'error' ? 'alert' : 'status'}>{uploadStatus.text}</div>}
        {languageMessage && <div className={styles.message}>{languageMessage}</div>}
        {language ? <SubmissionCodeEditor
          key={editorKey}
          value={code}
          onChange={onCodeChange}
          onLocalDraftRestore={onLocalDraftRestore}
          language={language}
          draftKey={draftKey}
          readOnly={readOnly}
          minHeight={minHeight}
        /> : <p className={styles.emptyEditor}>请选择可用语言后编写代码。</p>}
      </>}
      {afterEditor}
      <div className={styles.actions}>
        <span className={styles.hint}>{submissionHint || '提交成功后可在评测详情中查看结果，代码草稿会保留。'}</span>
        <div className={styles.buttons}>
          {onSaveDraft && <Button variant="outline" onClick={onSaveDraft} loading={saveDraftLoading} disabled={saveDraftDisabled || readOnly}>保存草稿</Button>}
          {!readOnly && showEditor && <Button variant="primary" onClick={onSubmit} loading={submitLoading} disabled={submitDisabled || !language || !code.trim()}>{submitLabel}</Button>}
        </div>
      </div>
    </div>
  </DetailDialog>
}
