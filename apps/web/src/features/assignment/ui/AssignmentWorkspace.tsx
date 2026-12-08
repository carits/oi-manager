'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { toLocalDateTimeInput as toLocalInput, localDateTimeToIso, localDateTimeZoneLabel } from '@/lib/localDateTime'
import { isAssignmentRequirementSatisfied } from '@oi-manager/contracts'
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { ArrowLeft, CheckCircle2, UserRound } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import apiClient from '@/lib/apiClient'
import { AsyncRegion } from '@/components/ui/AsyncRegion'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog, FormDialog } from '@/components/ui/Dialogs'
import { Checkbox, Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { SubmissionCodeDialog, SubmissionDetailModal } from '@/features/submission'
import { ActivityContentTabs, ActivityMaterialsPanel, ActivitySolutionPanel, ActivityProblemStatus, formatActivityAverageScore, formatActivityScore, activityProblemLabel, type ActivityContentTab, type ActivitySolution } from '@/features/activity-content'
import { UserAvatar } from '@/components/user/UserAvatar'
import { assignmentLearningStatusLabel, assignmentProgressLabel, assignmentProgressNotes, assignmentProblemScore, assignmentProblemVerdict } from '../model/progressPresentation'
import { ProblemListEditor, type SelectedProblemReference } from '@/features/problem-selection'
import { Pagination } from '@/components/ui/Pagination'
import { Section } from '@/components/ui/Section'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Tabs } from '@/components/ui/Tabs'
import { useToast } from '@/components/ui/Toast'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell, TableCaption } from '@/components/ui/TablePrimitives'
import { getLanguageLabel } from '@/lib/judge-constants'
import { readPreferredSubmissionLanguage } from '@/features/problem/api/useSubmissionLanguageChoices'
import { useAssignmentLanguages } from '../model/useAssignmentLanguages'
import { useAssignmentActivity } from '../model/useAssignmentActivity'
import styles from './Assignment.module.css'
import { assignmentProblemTitle, type Assignment, type AssignmentProblem, assignmentStatusMeta, assignmentRosterUserIds, assignmentSubmissionAccess, formatAssignmentTime } from '../model/types'
import { useNavigationGuard } from '@/components/navigation/UnsavedChangesProvider'
import { StudentPicker } from '@/features/organization-account'
import { cancelAssignment, replaceAssignmentProblems, replaceAssignmentRoster, updateAssignmentDraft, validateAssignmentDraft } from '@/features/assignment/api/assignmentApi'
import { AssignmentProblemCatalog } from './AssignmentProblemCatalog'
import { ActiveAssignmentProblemEditor } from './ActiveAssignmentProblemEditor'
import { AssignmentProblemWorkspace } from './AssignmentProblemWorkspace'
import { AssignmentSubmissionPanel } from './AssignmentSubmissionPanel'
import { AssignmentEditorPanel } from './AssignmentEditorModal'
import type {
  AssignmentProgressCell as ContractProgressCell,
  AssignmentProgressData as ContractProgressData,
  AssignmentProgressRecipient as ContractProgressRecipient,
} from '@oi-manager/contracts'

interface ValidationIssue { path: string; code: string; message: string; problemId?: number; problemIndex?: number }
interface ValidationResult { valid: boolean; issues: ValidationIssue[] }

const ASSIGNMENT_VALIDATION_MESSAGES: Record<string, string> = {
  PROBLEMS_REQUIRED: '请至少添加一道题目。',
  REQUIRED_PROBLEM_REQUIRED: '请至少设置一道必做题。',
  OPTIONAL_PROBLEM_REQUIRED: '已启用选做题计分，请至少设置一道选做题。',
  OPTIONAL_BEST_COUNT_INVALID: '最佳选做题数量不能超过现有选做题数量。',
  CHALLENGE_PROBLEM_REQUIRED: '已启用挑战题加分，请至少设置一道挑战题。',
  RECIPIENTS_REQUIRED: '请至少选择一名学生。',
  ASSIGNMENT_PROBLEM_NOT_READY: '该题暂不可用于发布，请先补齐可用评测数据。',
  ASSIGNMENT_READINESS_STALE: '该题的正式评测数据已变化，请重新保存题目后再检查。',
}

function assignmentValidationMessage(issue: ValidationIssue) {
  const message = ASSIGNMENT_VALIDATION_MESSAGES[issue.code] || issue.message || '请检查该区域并重新运行发布检查。'
  const scope = issue.problemIndex != null ? `第 ${issue.problemIndex + 1} 道题`
    : issue.path.startsWith('roster') ? '学生名单'
      : issue.path.startsWith('timeline') || issue.code === 'TIMELINE_INVALID' ? '时间设置'
        : issue.path.startsWith('problems') ? '题目设置'
          : '基本信息'
  return `${scope}：${message}`
}
type ProgressItem = ContractProgressCell
type ProgressRecipient = ContractProgressRecipient
type ProgressPayload = ContractProgressData
interface AssignmentCorrectionItem { id: string; assignmentProblemId: number; status: string; reason?: string | null; requiredScore?: number | null; dueAt?: string | null; createdAt: string }
interface AssignmentFeedbackItem { id: string; assignmentProblemId?: number | null; content: string; createdAt: string }
interface AssignmentGradeSnapshotItem { id: string; type: string; revision: number; totalScore: number; maxScore: number; createdAt: string }
interface AssignmentWorkspacePayload {
  canManage: boolean
  assignment: Assignment
  progress: ProgressItem[]
  managerProgress: ProgressPayload | null
  corrections: AssignmentCorrectionItem[]
  feedback: AssignmentFeedbackItem[]
  gradeSnapshots: AssignmentGradeSnapshotItem[]
}


function StudentWorkspace({ assignment, workspace, onSubmitted }: { assignment: Assignment; workspace: AssignmentWorkspacePayload; onSubmitted: () => void }) {
  const { user, sessionKey } = useAuth()
  const toast = useToast()
  const router = useRouter()
  const searchParams = useSearchParams()
  const pathname = usePathname()
  const requestedTab = searchParams.get('tab')
  const requestedProblem = searchParams.get('problem')
  const tabs = ['problemList', 'problems', 'submissions', 'solutions', 'attachments'] as const
  type StudentTab = typeof tabs[number]
  const activeTab: StudentTab = tabs.includes(requestedTab as StudentTab) ? requestedTab as StudentTab : 'problemList'
  const selectedProblem = assignment.Problems.find(item => String(item.id) === requestedProblem) || assignment.Problems[0] || null
  const [selectedForSubmit, setSelectedForSubmit] = useState<AssignmentProblem | null>(null)
  const [language, setLanguage] = useState('')
  const [code, setCode] = useState('')
  const [sending, setSending] = useState(false)
  const [submissionDetailId, setSubmissionDetailId] = useState<number | null>(null)
  const solutionsResource = useResource<{ visible: boolean; solutions: ActivitySolution[] }>(
    activeTab === 'solutions' ? `/api/assignments/${assignment.id}/solutions` : null,
    { sessionKey, isEmpty: () => false },
  )
  const choices = useAssignmentLanguages(String(assignment.id), selectedForSubmit ? String(selectedForSubmit.id) : null, sessionKey)
  const availableLanguages = choices.data?.languages || []
  useEffect(() => {
    if (choices.data && (!language || !code) && !choices.data.languages.includes(language)) {
      const preferred = readPreferredSubmissionLanguage()
      const next = preferred && choices.data.languages.includes(preferred) ? preferred : (choices.data.defaultLanguage || '')
      setLanguage(next)
    }
  }, [choices.data, language, code])
  const languageMessage = choices.loading ? '正在查询当前可用语言'
    : choices.error ? '语言选项加载失败，请重试'
    : choices.data?.reason === 'configuration_invalid' ? '该题语言配置无效，请联系题目维护者'
    : choices.data?.reason === 'no_common_language' ? '题目允许语言与当前评测节点没有交集，请联系教师'
    : choices.data?.reason === 'judge_unavailable' ? '评测节点暂不可用，请稍后重试'
    : language && !availableLanguages.includes(language) ? '当前语言已不可用，请更换语言；源码草稿仍保留' : null
  const submit = async () => {
    if (!selectedForSubmit || !availableLanguages.includes(language)) return
    setSending(true)
    const result = await apiClient.mutate<{ id: number }>(`/api/assignments/${assignment.id}/submit`, 'POST', { assignmentProblemId: selectedForSubmit.id, language, code })
    setSending(false)
    if (!result.ok) return toast.error(result.error.userMessage)
    setSubmissionDetailId(result.data.id)
    toast.success('提交成功，评测详情已打开')
    onSubmitted()
  }
  const progressByProblem = new Map(workspace.progress.map(item => [String(item.assignmentProblemId), item]))
  const problemById = new Map(assignment.Problems.map(item => [String(item.id), item]))
  const now = Date.now()
  const recipient = assignment.Recipients.find(item => String(item.userId) === String(user?.userId))
  const { normal: normalSubmissionOpen } = assignmentSubmissionAccess(assignment, recipient, now)
  const canSubmitProblem = (_assignmentProblemId: number | string) => normalSubmissionOpen
  const requiredProblems = assignment.Problems.filter(item => item.category === 'REQUIRED')
  const incompleteRequired = requiredProblems.filter(item => !isAssignmentRequirementSatisfied(progressByProblem.get(String(item.id))?.learningStatus))
  const completedRequiredCount = requiredProblems.filter(item => progressByProblem.get(String(item.id))?.learningStatus === 'COMPLETED').length
  const exemptRequiredCount = requiredProblems.filter(item => progressByProblem.get(String(item.id))?.learningStatus === 'EXEMPT').length
  const nextProblem = incompleteRequired[0]
  const selectedCanSubmit = selectedForSubmit ? canSubmitProblem(selectedForSubmit.id) : false
  const navigate = (tab: ActivityContentTab, problemId?: number | string) => {
    const next = new URLSearchParams(searchParams.toString())
    next.set('tab', tab)
    if (problemId == null) next.delete('problem')
    else next.set('problem', String(problemId))
    router.push(`${pathname}?${next.toString()}`, { scroll: false })
  }
  const openProblem = (problem: AssignmentProblem) => navigate('problems', problem.id)
  const openSubmit = (problem: AssignmentProblem) => {
    navigate('problems', problem.id)
    setSelectedForSubmit(problem)
  }
  return <>
    {(nextProblem && canSubmitProblem(nextProblem.id)) && <Section title="待完成" actions={<Button onClick={() => openSubmit(nextProblem)}>继续完成</Button>}>
      <div className={styles.nextAction}><strong>{incompleteRequired.length ? `继续完成 ${incompleteRequired[0].Problem.problemId} · ${assignmentProblemTitle(incompleteRequired[0])}` : '必做要求已满足'}</strong><span>必做完成 {completedRequiredCount}/{requiredProblems.length} · 免做 {exemptRequiredCount}</span></div>
    </Section>}

    <div className={styles.assignmentActivityTabs}>
      <ActivityContentTabs
        label="作业内容"
        value={activeTab}
        onChange={value => navigate(value as StudentTab)}
        rankingVisible={false}
        problemListVisible
        materialsLabel="作业资料"
      />
    </div>
    {activeTab === 'problemList' && <AssignmentProblemCatalog
      problems={assignment.Problems}
      onOpen={openProblem}
      renderStatus={item => {
        const progress = progressByProblem.get(String(item.id))
        const verdict = assignmentProblemVerdict(progress)
        return verdict ? <ActivityProblemStatus verdict={verdict} /> : null
      }}
      renderScore={item => {
        const progress = progressByProblem.get(String(item.id))
        const score = assignmentProblemScore(progress)
        return score == null ? null : <span>{formatActivityScore(score, item.maxScore)}</span>
      }}
      renderMeta={item => {
        const progress = progressByProblem.get(String(item.id))
        const learning = assignmentLearningStatusLabel(progress)
        const notes = progress ? assignmentProgressNotes(progress) : ''
        const category = item.category === 'REQUIRED' ? '必做' : item.category === 'OPTIONAL' ? '选做' : '挑战'
        return <span>{category}{learning ? ` · ${learning}` : ''}{notes ? ` · ${notes}` : ''}</span>
      }}
    />}
    {activeTab === 'problems' && <AssignmentProblemWorkspace
      problems={assignment.Problems}
      selectedProblemId={selectedProblem?.id || null}
      progressByProblem={progressByProblem}
      onSelect={openProblem}
      onSubmit={openSubmit}
      canSubmit={problem => canSubmitProblem(problem.id)}
      submitLabel={() => '提交代码'}
    />}
    {activeTab === 'submissions' && <AssignmentSubmissionPanel
      assignmentId={String(assignment.id)}
      problems={assignment.Problems}
      onOpen={id => setSubmissionDetailId(id)}
      onOpenProblem={id => navigate('problems', id)}
    />}
    {activeTab === 'solutions' && <AsyncRegion state={solutionsResource.state} onRetry={solutionsResource.retry}>
      {(data) => <ActivitySolutionPanel
        solutions={data.solutions}
        unavailableMessage={!data.visible ? '题解暂未开放' : undefined}
        emptyMessage="暂无题解"
      />}
    </AsyncRegion>}
    {activeTab === 'attachments' && <ActivityMaterialsPanel
      kind="assignment"
      id={assignment.id}
      scopeKey={`${sessionKey}:assignment:${assignment.id}`}
      refreshKey={String(assignment.statusRevision)}
    />}
    {workspace.feedback.length > 0 && <Section title="教师反馈" description="只显示与你本人有关的反馈。"><div className={styles.reviewFeed}>
      {workspace.feedback.map(item => <div className={styles.reviewItem} key={item.id}><strong>教师反馈{item.assignmentProblemId ? ` · ${problemById.get(String(item.assignmentProblemId))?.Problem.problemId || '题目'}` : ''}</strong><span>{formatAssignmentTime(item.createdAt)}</span><p>{item.content}</p></div>)}
    </div></Section>}
    {selectedForSubmit && <SubmissionCodeDialog
      isOpen
      onClose={() => setSelectedForSubmit(null)}
      title={`${selectedForSubmit.Problem.problemId} · ${assignmentProblemTitle(selectedForSubmit)}`}
      description="题面在发布时固定；提交成功后会自动打开评测详情。"
      submissionHint="提交后会自动打开评测详情；源码草稿会保留在本机。"
      submitLabel="提交评测"
      language={language}
      languageOptions={availableLanguages.map(value => ({ value, label: getLanguageLabel(value) }))}
      onLanguageChange={(value: string) => { if (!code || window.confirm('切换后会保存当前语言草稿，并加载目标语言自己的草稿。是否切换？')) setLanguage(value) }}
      code={code}
      onCodeChange={setCode}
      draftKey={`${user?.userId || 'account'}:assignment:${assignment.id}:${selectedForSubmit.id}`}
      showEditor={selectedCanSubmit}
      readOnly={!selectedCanSubmit}
      languageMessage={languageMessage && !choices.loading ? <><span>{languageMessage}</span><Button variant="secondary" onClick={choices.retry}>重新查询语言</Button></> : undefined}
      beforeEditor={undefined}
      afterEditor={!selectedCanSubmit ? <p className={styles.readOnlyNotice}>当前作业不接收这道题的新提交，你仍可查看发布时固定的题面。</p> : <div className={styles.submissionDivider}><strong>{'提交代码'}</strong><span>提交成功后源码草稿会保留，可继续修改。</span></div>}
      submitLoading={sending}
      submitDisabled={choices.loading || !availableLanguages.includes(language)}
      onSubmit={() => void submit()}
    />}
    <SubmissionDetailModal
      isOpen={submissionDetailId !== null}
      onClose={() => setSubmissionDetailId(null)}
      submissionId={submissionDetailId}
      activity={{ kind: 'assignment', id: String(assignment.id) }}
      viewRole="student"
      onSubmissionUpdated={onSubmitted}
    />
  </>
}

function ManagerWorkspace({ assignment, onRefresh, onExitEdit, activityVersion, initialEditProblems = false }: { assignment: Assignment; onRefresh: () => void; onExitEdit?: () => void; activityVersion: string; initialEditProblems?: boolean }) {
  const { sessionKey } = useAuth()
  const toast = useToast()
  const { requestAction } = useNavigationGuard()
  const { searchParams, updateQuery } = useUrlQuery()
  const problemsEditable = assignment.problemsEditable ?? ['SCHEDULED', 'OPEN', 'OVERDUE', 'CLOSED', 'REVIEWING', 'RELEASED'].includes(assignment.status)
  const [reviewing, setReviewing] = useState<ProgressRecipient | null>(null)
  const [reviewingCell, setReviewingCell] = useState<ProgressItem | null>(null)
  type ManagerView = 'progress' | ActivityContentTab
  const validManagerTabs: readonly ActivityContentTab[] = ['problemList', 'problems', 'submissions', 'solutions', 'attachments']
  const requestedView = searchParams.get('tab') as ManagerView | null
  const view: ManagerView = requestedView === 'progress' || (requestedView !== null && validManagerTabs.includes(requestedView))
    ? requestedView
    : initialEditProblems ? 'problemList' : 'progress'
  const participation = (searchParams.get('participation') as 'submitted' | 'unsubmitted' | 'all' | null) || 'all'
  const [batchMode, setBatchMode] = useState(false)
  const [submissionId, setSubmissionId] = useState<number | null>(null)
  const [problemEditorOpen, setProblemEditorOpen] = useState(initialEditProblems)
  const solutionsResource = useResource<{ visible: boolean; solutions: ActivitySolution[] }>(
    view === 'solutions' ? `/api/assignments/${assignment.id}/solutions` : null,
    { sessionKey, isEmpty: () => false },
  )
  const readOnly = ['CANCELLED'].includes(assignment.status)
  const query = searchParams.get('q') || ''
  const stateFilter = searchParams.get('state') || ''
  const problemFilter = searchParams.get('problemId') || ''
  const page = Math.max(1, Number(searchParams.get('page') || 1) || 1)
  const problemPreview = useMemo(() => {
    const requestedProblem = searchParams.get('problem')
    return assignment.Problems.find(problem => String(problem.id) === requestedProblem) || null
  }, [assignment.Problems, searchParams])
  const setView = (nextView: ManagerView, problemId?: string | number) => {
    updateQuery({ tab: nextView, problem: nextView === 'problems' ? String(problemId ?? searchParams.get('problem') ?? '') : null })
  }
  const openProblem = (problem: AssignmentProblem) => setView('problems', problem.id)
  const setProgressQuery = (patch: Record<string, string | null>) => updateQuery({ ...patch, page: '1' })
  const matrixUrl = `/api/assignments/${assignment.id}/progress?page=${page}&pageSize=40&participation=${participation}&q=${encodeURIComponent(query)}&problemId=${encodeURIComponent(problemFilter)}&state=${encodeURIComponent(stateFilter)}`
  const matrix = useResource<ProgressPayload>(matrixUrl, { sessionKey, isEmpty: () => false, keepPreviousData: false })
  const matrixRefresh = useRef(matrix.retry)
  matrixRefresh.current = matrix.retry
  useEffect(() => { if (activityVersion) void matrixRefresh.current() }, [activityVersion])
  const displayed = matrix.data
  const selectionKey = `${assignment.id}:${assignment.statusRevision}:${matrixUrl}`
  const [selection, setSelection] = useState<{ key: string; ids: number[] }>({ key: '', ids: [] })
  useEffect(() => { setSelection({ key: selectionKey, ids: [] }) }, [selectionKey])
  const selectedIds = selection.key === selectionKey ? selection.ids : []
  const matrixUnavailable = matrix.isLoading || matrix.isValidating || Boolean(matrix.error)
  const select = (ids: number[]) => setSelection({ key: selectionKey, ids })
  const openCell = (recipient: ProgressRecipient, cell: ProgressItem) => {
    setReviewing(recipient)
    setReviewingCell(cell)
  }
  const closeCell = () => { setReviewing(null); setReviewingCell(null) }
  const stateOptions = [
    ['', '全部状态'], ['BELOW_TARGET', '低于目标'], ['LATE', '迟交'], ['COMPLETED', '已完成'],
  ]
  const statusText = (cell: ProgressItem, _problem: AssignmentProblem) => assignmentProgressLabel(cell)
  const matrixProblems = problemFilter
    ? assignment.Problems.filter(problem => String(problem.id) === problemFilter)
    : assignment.Problems
  const problemStats = new Map((displayed?.problemStats || []).map(item => [String(item.assignmentProblemId), item]))
  return <div className={styles.stack}>
    <ActivityContentTabs
      label="作业内容"
      value={view}
      onChange={value => setView(value as ManagerView)}
      extraItems={[{ value: 'progress', label: '完成情况' }]}
      rankingVisible={false}
      problemListVisible
      materialsLabel="作业资料"
    />
    <div hidden={view !== 'progress'}>
    <Section title="完成情况">
      <div className={styles.progressFilters}>
        <Tabs label="提交情况" value={participation} onChange={value => setProgressQuery({ participation: value })} items={[
          { value: 'submitted', label: '已提交', count: displayed?.participationCounts.submitted },
          { value: 'unsubmitted', label: '未提交', count: displayed?.participationCounts.unsubmitted },
          { value: 'all', label: '全部', count: displayed?.participationCounts.total },
        ]} />
        <div className={styles.matrixToolbar}><Input aria-label="搜索学生" placeholder="姓名或用户名" value={query} onChange={event => setProgressQuery({ q: event.target.value })} /><Select aria-label="筛选题目" value={problemFilter} onChange={event => setProgressQuery({ problemId: event.target.value })}><option value="">全部题目</option>{assignment.Problems.map((problem, index) => <option key={problem.id} value={problem.id}>{activityProblemLabel(index)} - {assignmentProblemTitle(problem)}</option>)}</Select><Select aria-label="筛选进度状态" value={stateFilter} onChange={event => setProgressQuery({ state: event.target.value })}>{stateOptions.map(([value, label]) => <option key={value} value={value}>{label}{value && displayed?.statusCounts?.[value] !== undefined ? `（${displayed.statusCounts[value]}）` : ''}</option>)}</Select></div>
      </div>
      <AsyncRegion state={matrix.state} onRetry={() => void matrix.retry()}>{() => <>
            {displayed?.recipients.length ? <div className={styles.matrixScroll} tabIndex={0} role="region" aria-label="学生完成情况表格"><TableRoot className={styles.progressMatrix}>
        <TableCaption className={styles.srOnly}>学生完成情况</TableCaption>
        <TableHead><TableRow>
          {batchMode && !readOnly && <TableHeaderCell className={styles.selectionColumn} scope="col"><Input type="checkbox" aria-label="选择本页学生" checked={displayed.recipients.every(row => selectedIds.includes(row.id))} disabled={matrixUnavailable} onChange={event => select(event.target.checked ? displayed.recipients.map(row => row.id) : [])} /></TableHeaderCell>}
          <TableHeaderCell scope="col" className={styles.matrixSticky}>学生</TableHeaderCell>
          {matrixProblems.map(problem => <TableHeaderCell scope="col" key={problem.id}><Button variant="ghost" size="sm" className={styles.problemHeading} onClick={() => openProblem(problem)} title={`${assignmentProblemTitle(problem)}；目标 ${problem.targetScore} / ${problem.maxScore} 分`}>{activityProblemLabel(assignment.Problems.indexOf(problem))}</Button></TableHeaderCell>)}
          <TableHeaderCell scope="col">汇总</TableHeaderCell>
        </TableRow></TableHead>
        <TableBody>{displayed.recipients.map(recipient => <TableRow key={recipient.id}>
          {batchMode && !readOnly && <TableCell className={styles.selectionColumn}><Input type="checkbox" aria-label={`选择 ${recipient.user.displayName}`} checked={selectedIds.includes(recipient.id)} disabled={matrixUnavailable} onChange={event => select(event.target.checked ? [...selectedIds, recipient.id] : selectedIds.filter(id => id !== recipient.id))} /></TableCell>}
          <TableHeaderCell scope="row" className={styles.matrixSticky}><div className={styles.studentIdentity}><UserAvatar avatar={recipient.user.avatar} username={recipient.user.username} name={recipient.user.displayName} size="sm" decorative /><div><strong>{recipient.user.displayName}</strong><small>@{recipient.user.username}</small></div></div></TableHeaderCell>
          {matrixProblems.map(problem => {
            const cell = (recipient.cells || recipient.progress).find(item => item.assignmentProblemId === Number(problem.id))
            const label = cell ? assignmentProgressLabel(cell) : ''
            const notes = cell ? assignmentProgressNotes(cell) : ''
            return <TableCell key={problem.id}>{cell && label && <Button variant="ghost" fullWidth className={styles.matrixCell} onClick={() => openCell(recipient, cell)} aria-label={`${recipient.user.displayName} ${activityProblemLabel(assignment.Problems.indexOf(problem))} ${label}`}><strong>{cell.learningStatus === 'COMPLETED' && <CheckCircle2 size={14} aria-label="已完成" />}{label}</strong>{notes && <span>{notes}</span>}</Button>}</TableCell>
          })}
          <TableCell className={styles.scoreSummary}>{recipient.progress.some(cell => cell.finalScore != null || cell.bestScore != null) ? <strong>{recipient.score} 分</strong> : null}<small>{recipient.completedProblems}/{assignment.Problems.length} 完成</small>{recipient.lateProblems > 0 && <small>{recipient.lateProblems} 迟交</small>}</TableCell>
        </TableRow>)}</TableBody>
      </TableRoot></div> : <div className={styles.emptyProgress}><p>{participation === 'submitted' && !query && !problemFilter && !stateFilter ? '暂无学生提交' : '当前筛选下没有学生'}</p>{participation === 'submitted' && <Button variant="secondary" onClick={() => setProgressQuery({ participation: 'unsubmitted', state: null, problemId: null, q: null })}>查看未提交学生</Button>}</div>}
      {displayed?.pagination && <Pagination currentPage={displayed.pagination.page} totalPages={displayed.pagination.totalPages} total={displayed.pagination.total} pageSize={displayed.pagination.pageSize} onPageChange={nextPage => updateQuery({ page: String(nextPage) })} showQuickJumper={false} />}
      </>}</AsyncRegion>
    </Section>
    </div>
    {view === 'problemList' && (problemEditorOpen && problemsEditable
      ? <ActiveAssignmentProblemEditor assignment={assignment} onSaved={() => { setProblemEditorOpen(false); onExitEdit?.(); onRefresh() }} />
      : <AssignmentProblemCatalog
        problems={assignment.Problems}
        onOpen={openProblem}
        statusHeading="通过"
        resultHeading="统计"
        renderStatus={problem => {
          const stats = problemStats.get(String(problem.id))
          return stats ? <span>AC {stats.acceptedCount} / {stats.participantCount}</span> : null
        }}
        renderScore={problem => {
          const stats = problemStats.get(String(problem.id))
          return stats ? <span>平均 {formatActivityAverageScore(stats.averageScore)}</span> : null
        }}
        renderMeta={problem => {
          const stats = problemStats.get(String(problem.id))
          const category = problem.category === 'REQUIRED' ? '必做' : problem.category === 'OPTIONAL' ? '选做' : '挑战'
          return <span>{category}{stats?.correctionCount ? ` · 待订正 ${stats.correctionCount} 人` : ''}</span>
        }}
      />)}
    {view === 'problems' && <Section title="题目" description="题面按作业发布时的版本展示；切换题目不会离开作业。">
      <AssignmentProblemWorkspace
        problems={assignment.Problems}
        selectedProblemId={problemPreview?.id || assignment.Problems[0]?.id || null}
        progressByProblem={new Map()}
        onSelect={openProblem}
        onSubmit={() => undefined}
        canSubmit={() => false}
        submitLabel={() => '提交代码'}
      />
    </Section>}
    {view === 'submissions' && <AssignmentSubmissionPanel
      assignmentId={String(assignment.id)}
      problems={assignment.Problems}
      onOpen={id => setSubmissionId(id)}
      onOpenProblem={id => { const problem = assignment.Problems.find(item => Number(item.id) === id); if (problem) openProblem(problem) }}
    />}
    {view === 'solutions' && <AsyncRegion state={solutionsResource.state} onRetry={solutionsResource.retry}>
      {(data) => <ActivitySolutionPanel solutions={data.solutions} unavailableMessage={!data.visible ? '题解暂未开放' : undefined} emptyMessage="暂无题解" />}
    </AsyncRegion>}
    {view === 'attachments' && <ActivityMaterialsPanel
      kind="assignment"
      id={assignment.id}
      scopeKey={`manager:assignment:${assignment.id}`}
      refreshKey={String(assignment.statusRevision)}
    />}
    <SubmissionDetailModal isOpen={submissionId !== null} onClose={() => setSubmissionId(null)} submissionId={submissionId} activity={{ kind: 'assignment', id: String(assignment.id) }} viewRole="teacher" />
    <FormDialog isOpen={Boolean(reviewingCell)} onClose={closeCell} title={reviewing && reviewingCell ? `${reviewing.user.displayName} · 题目详情` : '题目详情'} size="lg" footer={requestClose => <Button variant="secondary" onClick={requestClose}>关闭</Button>}>
      {reviewingCell && <div className={styles.cellDetail}>
        <div><span>主状态</span><strong>{statusText(reviewingCell, assignment.Problems.find(problem => problem.id === reviewingCell.assignmentProblemId)!)}</strong></div>
        <div><span>提交次数</span><strong>{reviewingCell.attemptCount || 0}</strong></div>
        <div><span>最好成绩</span><strong>{reviewingCell.bestScore ?? '—'}</strong></div>
        <div><span>最终成绩</span><strong>{reviewingCell.finalScore ?? '—'}</strong></div>
        <div><span>时间状态</span><strong>{reviewingCell.timelinessStatus === 'LATE' ? '迟交' : '按时'}</strong></div>
        <div className={styles.submissionLinks}>{[...new Set([reviewingCell.latestSubmissionId, reviewingCell.bestSubmissionId].filter((id): id is number => id != null))].map(id => <Button key={id} variant="secondary" onClick={() => requestAction(() => { closeCell(); setSubmissionId(id) })}>查看提交 #{id}</Button>)}</div>
      </div>}
    </FormDialog>
  </div>
}

export function AssignmentWorkspace() {
  const params = useParams<{ organizationId: string; assignmentId?: string; segments?: string[] }>()
  const id = params.assignmentId || params.segments?.[0] || ''
  const searchParams = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()
  const initialEditProblems = searchParams.get('edit') === 'problems' || searchParams.get('edit') === 'assignment'
  const { sessionKey } = useAuth()
  const resource = useResource<AssignmentWorkspacePayload>(id ? `/api/assignments/${id}/workspace` : null, { sessionKey, isEmpty: () => false })
  const [local, setLocal] = useState<Assignment | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [editOpen, setEditOpen] = useState(initialEditProblems)
  const [editorDirty, setEditorDirty] = useState(false)
  const toast = useToast()
  const { requestNavigation } = useNavigationGuard()
  useEffect(() => {
    if (resource.data && (!editOpen || !editorDirty)) setLocal(resource.data.assignment)
  }, [resource.data, editOpen, editorDirty])
  const assignment = local || resource.data?.assignment
  const canManage = resource.data?.canManage ?? false
  const activity = useAssignmentActivity(
    assignment && assignment.status !== 'CANCELLED' ? String(assignment.id) : null,
    sessionKey, canManage, () => { void resource.retry() },
  )
  const status = assignment ? assignmentStatusMeta[assignment.status] : null
  const canCancel = Boolean(canManage && assignment && ['SCHEDULED', 'OPEN', 'OVERDUE'].includes(assignment.status))
  // Older workspace payloads may omit the derived flag even though the server
  // allows published problem-list edits. Keep the UI aligned with the same
  // status policy used by ManagerWorkspace until the payload is refreshed.
  const canEditAssignment = Boolean(canManage && assignment && assignment.status !== 'CANCELLED')
  const cancel = async () => {
    if (!assignment) return
    setCancelling(true)
    const result = await cancelAssignment<Assignment>(String(assignment.id), assignment.statusRevision)
    setCancelling(false)
    setConfirmCancel(false)
    if (!result.success || !result.data) return toast.error('取消作业失败，请重试')
    setLocal(result.data)
    toast.success('作业已取消')
  }
  const toggleEditor = () => {
    const updateEditQuery = (open: boolean) => {
      const next = new URLSearchParams(searchParams.toString())
      if (open) next.set('edit', 'assignment')
      else next.delete('edit')
      router.replace(`${pathname}${next.size ? `?${next.toString()}` : ''}`, { scroll: false })
    }
    if (!editOpen) {
      updateEditQuery(true)
      return setEditOpen(true)
    }
    if (editorDirty && typeof window !== 'undefined' && !window.confirm('编辑内容尚未保存，确定取消编辑吗？')) return
    setEditorDirty(false)
    updateEditQuery(false)
    setEditOpen(false)
  }
  return <PageFrame>
    <PageHeader title={assignment?.title || '作业'} description={assignment?.description || undefined} actions={<><Button variant="secondary" icon={<ArrowLeft size={16} />} onClick={() => requestNavigation(`/org/${params.organizationId}/homeworks`)}>返回列表</Button>{canEditAssignment && <Button variant={editOpen ? 'secondary' : 'primary'} onClick={toggleEditor}>{editOpen ? '取消编辑' : '编辑'}</Button>}{canCancel && <Button variant="secondary" onClick={() => setConfirmCancel(true)}>取消作业</Button>}</>} />
    <AsyncRegion state={resource.state} onRetry={resource.retry} emptyText="作业不存在" skeletonRows={6}>
      {() => assignment && <div className={styles.stack}>
        <div className={styles.assignmentMeta}>{status && <StatusBadge variant={status.variant}>{status.label}</StatusBadge>}{assignment.creator && <span><UserRound size={15} />布置人：{assignment.creator.displayName}</span>}{assignment.status === 'SCHEDULED' && <span>开放 {formatAssignmentTime(assignment.openAt)}</span>}<span>{assignment.deadlineAt ? `截止 ${formatAssignmentTime(assignment.deadlineAt)}` : '不限时'}</span><span>{assignment.problemCount} 道题</span><span>{assignment.recipientCount} 人</span>{assignment.status === 'RELEASED' && <span>成绩已公布</span>}</div>
        {canManage && editOpen && <AssignmentEditorPanel isOpen assignment={assignment} organizationId={String(params.organizationId)} onClose={() => { setEditorDirty(false); const nextQuery = new URLSearchParams(searchParams.toString()); nextQuery.delete('edit'); router.replace(`${pathname}${nextQuery.size ? `?${nextQuery.toString()}` : ''}`, { scroll: false }); setEditOpen(false) }} onDirtyChange={setEditorDirty} onSaved={next => { setLocal(next); setEditorDirty(false); setEditOpen(false); const nextQuery = new URLSearchParams(searchParams.toString()); nextQuery.delete('edit'); router.replace(`${pathname}${nextQuery.size ? `?${nextQuery.toString()}` : ''}`, { scroll: false }); void resource.retry() }} />}
        {canManage && !editOpen ? <ManagerWorkspace assignment={assignment} onRefresh={() => void resource.retry()} activityVersion={activity.version} initialEditProblems={false} /> : !canManage && resource.data ? <StudentWorkspace assignment={assignment} workspace={resource.data} onSubmitted={() => { activity.resume(); void resource.retry() }} /> : null}
      </div>}
    </AsyncRegion>
    {canManage && assignment && assignment.status !== 'CANCELLED' && <AssignmentEditorPanel isOpen={editOpen} assignment={assignment} organizationId={String(params.organizationId)} onClose={() => setEditOpen(false)} onSaved={next => { setLocal(next); setEditOpen(false); void resource.retry() }} />}
    <ConfirmDialog isOpen={confirmCancel} onClose={() => setConfirmCancel(false)} onConfirm={() => void cancel()} loading={cancelling} danger title="取消这份作业？" message="取消后将立即停止提交，已选题目、学生名单和历史成绩仍会保留。此状态不可撤销。" confirmText="确认取消" />
  </PageFrame>
}
