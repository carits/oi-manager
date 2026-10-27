'use client'

import type { ReactNode } from 'react'
import { DetailDialog } from '@/components/ui/Dialogs'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/FormControls'
import { SubmissionCodeEditor } from './SubmissionCodeEditor'
import styles from './SubmissionCodeDialog.module.css'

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
  submittingLabel?: string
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
  submittingLabel = '提交中...',
  onSubmit,
}: SubmissionCodeDialogProps) {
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
        <label className={styles.languageField}>
          <span>语言</span>
          <Select value={language} disabled={readOnly || !languageOptions.length} onChange={event => onLanguageChange(event.target.value)}>
            {!languageOptions.some(option => option.value === language) && language && <option value={language}>当前语言不可用</option>}
            {languageOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        </label>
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
          {!readOnly && showEditor && <Button variant="primary" onClick={onSubmit} loading={submitLoading} disabled={submitDisabled || !language || !code.trim()}>{submitLoading ? submittingLabel : submitLabel}</Button>}
        </div>
      </div>
    </div>
  </DetailDialog>
}
