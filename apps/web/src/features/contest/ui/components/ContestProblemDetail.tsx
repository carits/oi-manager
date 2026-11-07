'use client'

import { MarkdownRenderer } from '@/components/ui/MarkdownRenderer'
import { BookOpenText, ChevronRight } from 'lucide-react'
import unifiedStyles from './ContestProblemDetail.unified.module.css'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { LoadError } from '@/components/ui/LoadError'
import type { ResourceState } from '@/lib/resource'
import type { ContestInfo, ContestProblem, ProblemDetail } from '../../model/types'
import { contestProblemTitle } from '../problem-label'
import { ContestHackSyncAction } from './ContestHackSyncAction'
import { ContestProblemFiles } from './ContestProblemFiles'
import { ActivityDocument, ActivityProblemReader, activityProblemLabel, type ActivityMetadataItem } from '@/features/activity-content'

const STATEMENT_LANGUAGE_LABELS: Record<string, string> = {
  zh: '中文',
  en: 'English',
}

const statementLanguageLabel = (value?: string | null) => value ? STATEMENT_LANGUAGE_LABELS[value] || '其他语言' : '未标注语言'

function getPdfUrl(fileUrl: string): string | null {
  if (!fileUrl) return null
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || ''
  if (fileUrl.startsWith('/')) return `${apiUrl}${fileUrl}`
  return fileUrl
}

interface ContestProblemDetailProps {
  problems: ContestProblem[]
  selectedProblemId: string | null
  setSelectedProblemId: (id: string) => void
  problemDetail: ProblemDetail | null
  problemDetailState: ResourceState<ProblemDetail>
  retryProblemDetail: () => Promise<void>
  selectedStatementId: string | null
  setSelectedStatementId: (id: string | null) => void
  contest: ContestInfo
  source?: ActivityMetadataItem
  noteContent: string
  setNoteContent: (v: string) => void
  noteSaving: boolean
  noteLastSaved: Date | null
  noteEditMode: 'edit' | 'preview' | 'split'
  setNoteEditMode: (v: 'edit' | 'preview' | 'split') => void
  editModeActive: boolean
  setEditModeActive: (v: boolean) => void
  recordContent: string
  setRecordContent: (v: string) => void
  recordSaving: boolean
  recordLastSaved: Date | null
  recordEditMode: 'edit' | 'preview' | 'split'
  setRecordEditMode: (v: 'edit' | 'preview' | 'split') => void
  trainingStatus: 'upcoming' | 'ongoing' | 'finished'
  onSubmitClick: () => void
  onManageContentClick: () => void
  onConfigureIo: () => void
  onEditStatement: (statement: ProblemDetail['statements'][number]) => void
  scopeKey?: string
  saveNoteNow: () => Promise<void>
  saveRecordNow: () => Promise<void>
}

export function ContestProblemDetail({
  problems,
  selectedProblemId,
  setSelectedProblemId,
  problemDetail,
  problemDetailState,
  retryProblemDetail,
  selectedStatementId,
  setSelectedStatementId,
  contest,
  source,
  noteContent,
  setNoteContent,
  noteSaving,
  noteLastSaved,
  noteEditMode,
  setNoteEditMode,
  editModeActive,
  setEditModeActive,
  recordContent,
  setRecordContent,
  recordSaving,
  recordLastSaved,
  recordEditMode,
  setRecordEditMode,
  trainingStatus,
  onSubmitClick,
  onManageContentClick,
  onConfigureIo,
  onEditStatement,
  scopeKey = '',
  saveNoteNow,
  saveRecordNow,
}: ContestProblemDetailProps) {
  const selectedProblem = problems.find(p => p.id === selectedProblemId)
  const hideProblemIdentity = !contest.isAdmin
    && !contest.problemIdVisible
    && trainingStatus !== 'finished'

  // ========== 编辑器内容渲染 ==========

  const renderEditorContent = () => {
    if (contest.type === 'contest') {
      // 比赛记录编辑器
      return (
        <div className={unifiedStyles.u21}>
          {(recordEditMode === 'edit' || recordEditMode === 'split') && (
            <Textarea
              aria-label="比赛记录"
              value={recordContent}
              onChange={e => setRecordContent(e.target.value)}
              placeholder={hideProblemIdentity ? `在这里记录你的比赛心得...

例如：
## 比赛策略
这场比赛我打算先做熟悉的题目。

## 解题思路
记录关键思路、边界和复盘内容。

## 赛后总结
这次比赛暴露了...` : `在这里记录你的比赛心得...

例如：
## 比赛策略
这场比赛我打算先做...

## 每题思路
A 题：...
B 题：...

## 赛后总结
这次比赛暴露了...`}
              className={`${unifiedStyles.contentEditor} ${recordEditMode === 'split' ? unifiedStyles.splitPane : unifiedStyles.fullPane}`}
              spellCheck={false}
            />
          )}
          {recordEditMode === 'split' && <div className={unifiedStyles.u22} />}
          {(recordEditMode === 'preview' || recordEditMode === 'split') && (
            <div className={`${unifiedStyles.contentPreview} ${recordEditMode === 'split' ? unifiedStyles.splitPane : unifiedStyles.fullPane}`}>
              {recordContent.trim() ? (
                <div className={unifiedStyles.u2}>
                  <MarkdownRenderer content={recordContent} />
                </div>
              ) : (
                <div className={unifiedStyles.u23}>
                  暂无内容，开始编辑...
                </div>
              )}
            </div>
          )}
        </div>
      )
    } else {
      // 训练思路编辑器
      return (
        <div className={unifiedStyles.u21}>
          {(noteEditMode === 'edit' || noteEditMode === 'split') && (
            <Textarea
              aria-label="解题思路"
              value={noteContent}
              onChange={e => setNoteContent(e.target.value)}
              placeholder={`在这里记录你的解题思路...

例如：
## 题目分析
这道题的核心问题是...

## 思路过程
1. 首先考虑暴力解法...
2. 发现可以优化...

## 代码实现
\`\`\`cpp
// 核心代码
\`\`\`

## 复杂度分析
- 时间复杂度：O(n)
- 空间复杂度：O(n)`}
              className={`${unifiedStyles.contentEditor} ${noteEditMode === 'split' ? unifiedStyles.splitPane : unifiedStyles.fullPane}`}
              spellCheck={false}
            />
          )}
          {noteEditMode === 'split' && <div className={unifiedStyles.u22} />}
          {(noteEditMode === 'preview' || noteEditMode === 'split') && (
            <div className={`${unifiedStyles.contentPreview} ${noteEditMode === 'split' ? unifiedStyles.splitPane : unifiedStyles.fullPane}`}>
              {noteContent.trim() ? (
                <div className={unifiedStyles.u2}>
                  <MarkdownRenderer content={noteContent} />
                </div>
              ) : (
                <div className={unifiedStyles.u23}>
                  暂无内容，开始编辑...
                </div>
              )}
            </div>
          )}
        </div>
      )
    }
  }

  // ========== 保存按钮渲染 ==========

  const renderSaveButton = () => {
    const handleSave = contest.type === 'contest' ? saveRecordNow : saveNoteNow
    const isSaving = contest.type === 'contest' ? recordSaving : noteSaving
    return (
      <Button variant="primary" size="sm"
        onClick={handleSave}
        disabled={isSaving}
      >
        {isSaving ? '保存中...' : '保存'}
      </Button>
    )
  }

  // ========== 保存状态渲染 ==========

  const renderSaveStatus = () => {
    if (contest.type === 'contest') {
      return (
        <>
          {recordSaving && <span className={unifiedStyles.u24}>保存中...</span>}
          {recordLastSaved && !recordSaving && <span className={unifiedStyles.u25}>已保存 {recordLastSaved.toLocaleTimeString()}</span>}
          {!recordSaving && !recordLastSaved && <span className={unifiedStyles.u26}>输入后自动保存</span>}
        </>
      )
    } else {
      return (
        <>
          {noteSaving && <span className={unifiedStyles.u24}>保存中...</span>}
          {noteLastSaved && !noteSaving && <span className={unifiedStyles.u25}>已保存 {noteLastSaved.toLocaleTimeString()}</span>}
          {!noteSaving && !noteLastSaved && <span className={unifiedStyles.u26}>输入后自动保存</span>}
        </>
      )
    }
  }

  // ========== 模式切换按钮渲染 ==========

  const renderModeButtons = () => {
    if (contest.type === 'contest') {
      return (
        <>
          <Button variant="ghost" onClick={() => setRecordEditMode('edit')} className={unifiedStyles.modeButton} aria-pressed={recordEditMode === 'edit'}>编辑</Button>
          <Button variant="ghost" onClick={() => setRecordEditMode('preview')} className={unifiedStyles.modeButton} aria-pressed={recordEditMode === 'preview'}>预览</Button>
          <Button variant="ghost" onClick={() => setRecordEditMode('split')} className={unifiedStyles.modeButton} aria-pressed={recordEditMode === 'split'}>分栏</Button>
        </>
      )
    } else {
      return (
        <>
          <Button variant="ghost" onClick={() => setNoteEditMode('edit')} className={unifiedStyles.modeButton} aria-pressed={noteEditMode === 'edit'}>编辑</Button>
          <Button variant="ghost" onClick={() => setNoteEditMode('preview')} className={unifiedStyles.modeButton} aria-pressed={noteEditMode === 'preview'}>预览</Button>
          <Button variant="ghost" onClick={() => setNoteEditMode('split')} className={unifiedStyles.modeButton} aria-pressed={noteEditMode === 'split'}>分栏</Button>
        </>
      )
    }
  }

  // ========== 右侧记录入口 ==========

  const renderRecordAction = () => {
    const canRecord = trainingStatus !== 'upcoming' || contest.isAdmin
    if (!canRecord) return null
    const isContest = contest.type === 'contest'
    const recordLabel = isContest ? '比赛记录' : '写思路'
    const recordValue = isContest ? recordContent : noteContent
    const hasRecord = recordValue.trim().length > 0

    return (
      <section className={unifiedStyles.recordActionCard} aria-label={recordLabel}>
        <div className={unifiedStyles.recordActionHeader}>
          <div className={unifiedStyles.recordActionTitle}>
            <span className={unifiedStyles.recordActionIcon} aria-hidden="true">
              <BookOpenText size={17} />
            </span>
            <span>
              <strong>{recordLabel}</strong>
              <small>记录本题思路与赛后复盘</small>
            </span>
          </div>
          <span className={`${unifiedStyles.recordActionStatus} ${hasRecord ? unifiedStyles.recordActionStatusSaved : ''}`}>
            {hasRecord ? '已记录' : '未记录'}
          </span>
        </div>
        <Button
          variant="outline"
          fullWidth
          onClick={() => setEditModeActive(true)}
          className={unifiedStyles.recordActionButton}
        >
          <span>{hasRecord ? '继续记录' : '开始记录'}</span>
          <ChevronRight size={16} aria-hidden="true" />
        </Button>
      </section>
    )
  }

  // ========== 底部操作按钮 ==========

  const renderActionButtons = () => (
    <div className={unifiedStyles.u27}>
      {contest.isAdmin && contest.format === 'oi' && trainingStatus === 'upcoming' && problemDetail?.submissionIo && (
        <Button variant="outline" onClick={onConfigureIo}>输入输出设置</Button>
      )}
      <Button variant="primary" fullWidth
        onClick={onSubmitClick}
        disabled={trainingStatus !== 'ongoing'}
      >
        ▶ 提交代码
      </Button>
      {selectedProblem && contest.isAdmin && (
        <ContestHackSyncAction contestId={String(contest.id)} contestProblemId={selectedProblem.id} />
      )}
      {selectedProblem && contest.isAdmin && (
        <Button variant="ghost"
          onClick={onManageContentClick}
          className={unifiedStyles.u28}
        >
          题解选择
        </Button>
      )}
      {trainingStatus === 'upcoming' && (
        <div className={unifiedStyles.u29}>
          {contest.type === 'contest' ? '比赛未开始' : '训练未开始'}
        </div>
      )}

    </div>
  )

  // ========== 两种布局 ==========

  const receivedStatements = problemDetail?.statements || []
  const statements = receivedStatements.filter(item => item.type === undefined || item.type === 'statement')
  const preferredStatement = selectedStatementId
    || statements.find(item => item.format === 'markdown' && item.language === 'zh')?.id
    || statements.find(item => item.format === 'markdown')?.id

  const reader = <ActivityProblemReader
    problems={problems.map(problem => ({
      id: problem.id,
      orderIndex: problem.orderIndex ?? 0,
      alias: problem.alias,
      title: problem.problemTitle || contestProblemTitle(problem),
    }))}
    selectedId={selectedProblemId}
    onSelect={id => setSelectedProblemId(String(id))}
    title={problemDetail?.alias || problemDetail?.problemTitle || (selectedProblem ? contestProblemTitle(selectedProblem) : '')}
    source={hideProblemIdentity || problemDetail?.problemSourceHidden || problemDetail?.problemIdentityHidden ? undefined : source}
    metadata={[
      ...(problemDetail?.points != null ? [{ label: '分值', value: problemDetail.points }] : []),
      { label: '时间限制', value: problemDetail?.timeLimit == null ? '未设置' : `${problemDetail.timeLimit} ms` },
      { label: '空间限制', value: problemDetail?.memoryLimit == null ? '未设置' : `${problemDetail.memoryLimit} MB` },
      ...(contest.format === 'oi' && problemDetail?.submissionIo ? [
        { label: '输入', value: problemDetail.submissionIo.inputFilename || '标准输入（stdin）' },
        { label: '输出', value: problemDetail.submissionIo.outputFilename || '标准输出（stdout）' },
      ] : []),
    ]}
    statements={statements.length ? statements.map(item => ({
      id: item.id,
      label: item.name || statementLanguageLabel(item.language),
      detail: `${item.authorUsername || '系统'} · ${item.isDefault ? '默认 · ' : ''}${statementLanguageLabel(item.language)}`,
      format: item.format === 'pdf' ? 'pdf' : 'markdown',
      content: item.content,
      fileUrl: item.fileUrl ? getPdfUrl(item.fileUrl) : null,
    })) : receivedStatements.length === 0 && problemDetail?.description ? [{
      id: 'description',
      label: '题面',
      format: 'markdown',
      content: problemDetail.description,
    }] : []}
    selectedStatementId={preferredStatement}
    onSelectStatement={id => {
      setSelectedStatementId(String(id))
      if (selectedProblemId) localStorage.setItem(`contest-stmt-pref-${contest.id}-${selectedProblemId}`, String(id))
    }}
    contentState={problemDetailState.state === 'pending'
      ? <SkeletonRegion rows={8} label="题面正在准备" />
      : problemDetailState.state === 'error' && !problemDetail
        ? <LoadError message={problemDetailState.error.userMessage} onRetry={retryProblemDetail} />
        : undefined}
    documentActions={contest.isAdmin ? statement => {
      const original = statements.find(item => item.id === statement.id)
      return original ? <Button size="sm" variant="ghost" onClick={() => onEditStatement(original)}>编辑题面</Button> : null
    } : undefined}
    actions={<div className={unifiedStyles.actionsPanel}>
      {renderRecordAction()}
      <section className={unifiedStyles.submitActionCard} aria-label="提交与管理">
        <div className={unifiedStyles.actionSectionLabel}>提交与管理</div>
        {renderActionButtons()}
      </section>
      {selectedProblemId && (trainingStatus !== 'upcoming' || contest.isAdmin) && <ContestProblemFiles
        contestId={String(contest.id)} problemId={selectedProblemId} scopeKey={scopeKey}
      />}
    </div>}
  />

  const recordRawStatement = statements.find(item => item.id === preferredStatement) || statements[0]
  const recordStatement = recordRawStatement
    ? {
        id: recordRawStatement.id,
        label: recordRawStatement.name || statementLanguageLabel(recordRawStatement.language),
        detail: recordRawStatement.authorUsername || '系统',
        format: recordRawStatement.format === 'pdf' ? 'pdf' as const : 'markdown' as const,
        content: recordRawStatement.content,
        fileUrl: recordRawStatement.fileUrl ? getPdfUrl(recordRawStatement.fileUrl) : null,
      }
    : receivedStatements.length === 0 && problemDetail?.description
      ? { id: 'description', label: '题面', format: 'markdown' as const, content: problemDetail.description }
      : null
  const recordProblemTitle = hideProblemIdentity
    ? '当前题目'
    : (problemDetail?.alias || problemDetail?.problemTitle || (selectedProblem ? contestProblemTitle(selectedProblem) : '当前题目'))
  const recordProblemLabel = selectedProblem ? activityProblemLabel(selectedProblem.orderIndex ?? 0) : ''

  const recordProblemContext = (
    <section className={unifiedStyles.recordQuestionPane} aria-label="当前题目">
      <div className={unifiedStyles.recordQuestionHeader}>
        <div>
          <span className={unifiedStyles.recordQuestionEyebrow}>正在记录</span>
          <h2>{recordProblemLabel ? recordProblemLabel + ' · ' + recordProblemTitle : recordProblemTitle}</h2>
          {source && <span className={unifiedStyles.recordQuestionSource}>{source.value}</span>}
        </div>
        <span className={unifiedStyles.recordQuestionHint}>边看题面边记录</span>
      </div>
      <nav className={unifiedStyles.recordQuestionNav} aria-label="切换题目">
        {problems.map(problem => (
          <Button
            key={problem.id}
            size="sm"
            variant="ghost"
            aria-pressed={problem.id === selectedProblemId}
            className={unifiedStyles.recordQuestionNavButton}
            onClick={() => setSelectedProblemId(String(problem.id))}
          >
            {activityProblemLabel(problem.orderIndex ?? 0)}
          </Button>
        ))}
      </nav>
      <div className={unifiedStyles.recordQuestionMeta}>
        {problemDetail?.points != null && <span>分值 {problemDetail.points}</span>}
        <span>时间 {problemDetail?.timeLimit == null ? '未设置' : String(problemDetail.timeLimit) + ' ms'}</span>
        <span>空间 {problemDetail?.memoryLimit == null ? '未设置' : String(problemDetail.memoryLimit) + ' MB'}</span>
      </div>
      <div className={unifiedStyles.recordQuestionDocument}>
        {recordStatement
          ? <ActivityDocument document={recordStatement} />
          : <div className={unifiedStyles.recordQuestionEmpty}>题面暂时不可用</div>}
      </div>
    </section>
  )

  if (editModeActive) {
    const recordLabel = contest.type === 'contest' ? '比赛记录' : '写思路'
    const recordDescription = contest.type === 'contest'
      ? '记录本场比赛的解题过程、策略和赛后复盘。'
      : '记录这道题的分析、思路、实现和复杂度。'

    return (
      <>
        <Modal
          isOpen
          onClose={() => setEditModeActive(false)}
          title={recordLabel}
          description={recordDescription}
          size="wide"
          closeOnOverlay={false}
          className={unifiedStyles.recordModal}
          footer={
            <div className={unifiedStyles.recordModalFooter}>
              <div className={unifiedStyles.recordModalStatus}>{renderSaveStatus()}</div>
              <div className={unifiedStyles.recordModalActions}>
                <Button variant="secondary" onClick={() => setEditModeActive(false)}>关闭</Button>
                {renderSaveButton()}
              </div>
            </div>
          }
        >
          <div className={unifiedStyles.recordWorkbench}>
            {recordProblemContext}
            <div className={unifiedStyles.recordEditorShell}>
              <div className={unifiedStyles.recordEditorToolbar}>
              <div className={unifiedStyles.recordEditorContext}>
                <span className={unifiedStyles.recordActionIcon} aria-hidden="true">
                  <BookOpenText size={18} />
                </span>
                <span>
                  <strong>{recordLabel}</strong>
                  <small>{recordDescription}</small>
                </span>
              </div>
              <div className={unifiedStyles.recordEditorModes} aria-label="编辑模式">
                {renderModeButtons()}
              </div>
            </div>
              <div className={unifiedStyles.recordEditorBody}>
                {renderEditorContent()}
              </div>
            </div>
          </div>
        </Modal>
      </>
    )
  }

  return reader
}
