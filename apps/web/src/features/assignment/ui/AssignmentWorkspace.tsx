'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { toLocalDateTimeInput as toLocalInput, localDateTimeToIso, localDateTimeZoneLabel } from '@/lib/localDateTime'
import { isAssignmentRequirementSatisfied } from '@oi-manager/contracts'
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { ArrowLeft, CheckCircle2, MoreHorizontal, UserRound } from 'lucide-react'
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
import { ActivityContentTabs, ActivityMaterialsPanel, ActivitySolutionPanel, activityProblemLabel, type ActivityContentTab, type ActivitySolution } from '@/features/activity-content'
import { UserAvatar } from '@/components/user/UserAvatar'
import { assignmentProgressLabel, assignmentProgressNotes } from '../model/progressPresentation'
import { ProblemListEditor, type SelectedProblemReference } from '@/features/problem-selection'
import { Pagination } from '@/components/ui/Pagination'
import { Section } from '@/components/ui/Section'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Tabs } from '@/components/ui/Tabs'
import { useToast } from '@/components/ui/Toast'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell, TableCaption } from '@/components/ui/TablePrimitives'
import { getLanguageLabel } from '@/lib/judge-constants'
import { useAssignmentLanguages } from '../model/useAssignmentLanguages'
import { useAssignmentActivity } from '../model/useAssignmentActivity'
import styles from './Assignment.module.css'
import { assignmentProblemTitle, type Assignment, type AssignmentProblem, assignmentStatusMeta, assignmentRosterUserIds, assignmentSubmissionAccess, formatAssignmentTime } from '../model/types'
import { useNavigationGuard, useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { StudentPicker } from '@/features/organization-account'
import { replaceAssignmentProblems, replaceAssignmentRoster, setAssignmentManualCompletion, updateAssignmentDraft, validateAssignmentDraft } from '@/features/assignment/api/assignmentApi'
import { AssignmentRemediationActions } from './AssignmentRemediationActions'
import { AssignmentProblemCatalog } from './AssignmentProblemCatalog'
import { ActiveAssignmentProblemEditor } from './ActiveAssignmentProblemEditor'
import { AssignmentProblemWorkspace } from './AssignmentProblemWorkspace'
import { AssignmentSubmissionPanel } from './AssignmentSubmissionPanel'
import { AssignmentEditorModal } from './AssignmentEditorModal'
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
  TIMELINE_INVALID: '请检查开放、截止和关闭时间。',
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


function DraftEditor({ assignment, onChange, published = false }: { assignment: Assignment; onChange: (value: Assignment) => void; published?: boolean }) {
  const { organizationId } = useParams<{ organizationId: string }>()
  const toast = useToast()
  const [saving, setSaving] = useState<string | null>(null)
  const [title, setTitle] = useState(assignment.title)
  const [description, setDescription] = useState(assignment.description || '')
  const [learningObjectives, setLearningObjectives] = useState(assignment.learningObjectives || '')
  const [publishAt, setPublishAt] = useState(toLocalInput(assignment.publishAt))
  const [openAt, setOpenAt] = useState(toLocalInput(assignment.openAt))
  const [dueAt, setDueAt] = useState(toLocalInput(assignment.dueAt))
  const [closeAt, setCloseAt] = useState(toLocalInput(assignment.latePolicy === 'DISALLOW' ? assignment.dueAt : assignment.closeAt))
  const [correctionDueAt, setCorrectionDueAt] = useState(toLocalInput(assignment.correctionDueAt))
  const [rosterMode, setRosterMode] = useState(assignment.rosterMode)
  const [gradingPolicy, setGradingPolicy] = useState(assignment.gradingPolicy)
  const [baseScoreMax, setBaseScoreMax] = useState(assignment.baseScoreMax)
  const [optionalScoringPolicy, setOptionalScoringPolicy] = useState(assignment.optionalScoringPolicy)
  const [optionalBestCount, setOptionalBestCount] = useState(assignment.optionalBestCount ?? 1)
  const [optionalBonusMax, setOptionalBonusMax] = useState(assignment.optionalBonusMax)
  const [challengeScoringPolicy, setChallengeScoringPolicy] = useState(assignment.challengeScoringPolicy)
  const [challengeBonusMax, setChallengeBonusMax] = useState(assignment.challengeBonusMax)
  const [latePolicy, setLatePolicy] = useState(assignment.latePolicy)
  const [latePenaltyPercent, setLatePenaltyPercent] = useState(assignment.latePenaltyPercent ?? 0)
  const [correctionPolicy, setCorrectionPolicy] = useState(assignment.correctionPolicy)
  const [solutionReleasePolicy, setSolutionReleasePolicy] = useState(assignment.solutionReleasePolicy)
  const [problemDraft, setProblemDraft] = useState(assignment.Problems)
  const [problemEditorBlocked, setProblemEditorBlocked] = useState(false)
  const [rosterDraft, setRosterDraft] = useState(() => new Set(assignmentRosterUserIds(assignment.Recipients)))
  const [validation, setValidation] = useState<ValidationResult | null>(null)
  const [confirmPublish, setConfirmPublish] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  useEffect(() => {
    setProblemDraft(assignment.Problems)
    setRosterDraft(new Set(assignmentRosterUserIds(assignment.Recipients)))
  // Reset local drafts only when navigating to another assignment. Step saves
  // update the corresponding draft explicitly so unrelated saves cannot erase it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignment.id])

  const mutate = async (endpoint: string, method: 'PATCH' | 'PUT' | 'POST', body: unknown, key: string) => {
    setSaving(key)
    try {
      const result = endpoint.endsWith('/problems')
        ? await replaceAssignmentProblems<Assignment>(String(assignment.id), body)
        : endpoint.endsWith('/roster')
          ? await replaceAssignmentRoster<Assignment>(String(assignment.id), body)
          : await updateAssignmentDraft<Assignment>(String(assignment.id), body)
      if (!result.ok) { toast.error(result.error.userMessage); return null }
      setValidation(null)
      onChange(result.data)
      toast.success('当前区域已保存')
      return result.data
    } finally {
      setSaving(null)
    }
  }

  const basicPayload = () => ({
    expectedRevision: assignment.statusRevision, title, description, learningObjectives,
    publishAt: publishAt ? localDateTimeToIso(publishAt) : null, openAt: localDateTimeToIso(openAt), dueAt: localDateTimeToIso(dueAt), closeAt: localDateTimeToIso(latePolicy === 'DISALLOW' ? dueAt : closeAt),
    correctionDueAt: correctionDueAt ? localDateTimeToIso(correctionDueAt) : null, rosterMode, gradingPolicy, latePolicy,
    baseScoreMax, optionalScoringPolicy, optionalBestCount: optionalScoringPolicy === 'BEST_N' ? optionalBestCount : null,
    optionalBonusMax: optionalScoringPolicy === 'NONE' ? 0 : optionalBonusMax,
    challengeScoringPolicy, challengeBonusMax: challengeScoringPolicy === 'NONE' ? 0 : challengeBonusMax,
    latePenaltyPercent: latePolicy === 'ALLOW_WITH_PENALTY' ? latePenaltyPercent : null,
    correctionPolicy, solutionReleasePolicy,
  })
  const problemRows = (items: AssignmentProblem[]) => items.map(item => ({ id: item.id, problemId: item.problemId, alias: item.alias || null, category: item.category, required: item.required, maxScore: item.maxScore, targetScore: item.targetScore, weight: item.weight, completionPolicy: item.completionPolicy }))
  const saveBasics = () => mutate(`/api/assignments/${assignment.id}`, 'PATCH', basicPayload(), 'basic')
  const saveProblems = async () => {
    const saved = await mutate(`/api/assignments/${assignment.id}/problems`, 'PUT', { expectedRevision: assignment.statusRevision, problems: problemRows(problemDraft) }, 'problems')
    if (saved) setProblemDraft(saved.Problems)
    return saved
  }
  const saveRoster = async () => {
    const saved = await mutate(`/api/assignments/${assignment.id}/roster`, 'PUT', { expectedRevision: assignment.statusRevision, userIds: [...rosterDraft] }, 'roster')
    if (saved) setRosterDraft(new Set(assignmentRosterUserIds(saved.Recipients)))
    return saved
  }

  const saveAllDraft = async () => {
    if (!hasUnsavedChanges || saving) return true
    setSaving('all')
    try {
      let revision = assignment.statusRevision
      let latest = assignment
      let changed = false
      const reportFailure = (message: string) => {
        if (changed) {
          onChange(latest)
          setValidation(null)
          toast.warning(`部分草稿已保存：${message} 其余修改仍保留在当前页面。`)
        } else toast.error(message)
        return false
      }
      if (basicsDirty) {
        const result = await updateAssignmentDraft<Assignment>(String(assignment.id), { ...basicPayload(), expectedRevision: revision })
        if (!result.ok) return reportFailure(result.error.userMessage)
        changed = true
        latest = result.data; revision = result.data.statusRevision
      }
      if (problemsDirty) {
        const result = await replaceAssignmentProblems<Assignment>(String(assignment.id), { expectedRevision: revision, problems: problemRows(problemDraft) })
        if (!result.ok) return reportFailure(result.error.userMessage)
        changed = true; latest = result.data; revision = result.data.statusRevision
      }
      if (rosterDirty) {
        const result = await replaceAssignmentRoster<Assignment>(String(assignment.id), { expectedRevision: revision, userIds: [...rosterDraft] })
        if (!result.ok) return reportFailure(result.error.userMessage)
        changed = true; latest = result.data; revision = result.data.statusRevision
      }
      onChange(latest)
      setProblemDraft(latest.Problems)
      setRosterDraft(new Set(assignmentRosterUserIds(latest.Recipients)))
      setValidation(null)
      toast.success('草稿已保存')
      return true
    } finally {
      setSaving(null)
    }
  }

  const basicsDirty = title !== assignment.title
    || description !== (assignment.description || '')
    || learningObjectives !== (assignment.learningObjectives || '')
    || publishAt !== toLocalInput(assignment.publishAt)
    || openAt !== toLocalInput(assignment.openAt)
    || dueAt !== toLocalInput(assignment.dueAt)
    || closeAt !== toLocalInput(assignment.latePolicy === 'DISALLOW' ? assignment.dueAt : assignment.closeAt)
    || correctionDueAt !== toLocalInput(assignment.correctionDueAt)
    || rosterMode !== assignment.rosterMode
    || gradingPolicy !== assignment.gradingPolicy
    || baseScoreMax !== assignment.baseScoreMax
    || optionalScoringPolicy !== assignment.optionalScoringPolicy
    || (optionalScoringPolicy === 'BEST_N' ? optionalBestCount : null) !== (assignment.optionalBestCount ?? null)
    || (optionalScoringPolicy === 'NONE' ? 0 : optionalBonusMax) !== assignment.optionalBonusMax
    || challengeScoringPolicy !== assignment.challengeScoringPolicy
    || (challengeScoringPolicy === 'NONE' ? 0 : challengeBonusMax) !== assignment.challengeBonusMax
    || latePolicy !== assignment.latePolicy
    || (latePolicy === 'ALLOW_WITH_PENALTY' ? latePenaltyPercent : null) !== (assignment.latePenaltyPercent ?? null)
    || correctionPolicy !== assignment.correctionPolicy
    || solutionReleasePolicy !== assignment.solutionReleasePolicy
  const problemsDirty = JSON.stringify(problemRows(problemDraft)) !== JSON.stringify(problemRows(assignment.Problems))
  const savedRoster = new Set(assignmentRosterUserIds(assignment.Recipients))
  const rosterDirty = rosterMode === 'SNAPSHOT' && (rosterDraft.size !== savedRoster.size || [...rosterDraft].some(userId => !savedRoster.has(userId)))
  const hasUnsavedChanges = basicsDirty || problemsDirty || rosterDirty
  const unsavedRevision = JSON.stringify([basicPayload(), problemRows(problemDraft), [...rosterDraft].sort()])
  useUnsavedChanges(`assignment-draft:${assignment.id}`, hasUnsavedChanges, unsavedRevision)

  const validateBasics = () => {
    if (!title.trim()) return '请填写作业名称'
    const effectiveCloseAt = latePolicy === 'DISALLOW' ? dueAt : closeAt
    if (!openAt || !dueAt || !effectiveCloseAt) return '请填写开放、截止和关闭时间'
    if (new Date(dueAt) <= new Date(openAt)) return '截止时间必须晚于开放时间'
    if (new Date(effectiveCloseAt) < new Date(dueAt)) return '关闭时间不能早于截止时间'
    if (publishAt && new Date(publishAt) > new Date(openAt)) return '发布时间不能晚于开放时间'
    return null
  }
  const validateProblems = () => {
    if (problemEditorBlocked) return '仍有题目需要修正'
    if (!problemDraft.length) return '请至少选择一道题目'
    if (problemDraft.some(problem => problem.maxScore <= 0 || problem.targetScore < 0 || problem.targetScore > problem.maxScore || problem.weight <= 0)) return '请修正题目的满分、达标分和权重'
    return null
  }
  const validateRoster = () => rosterMode === 'SNAPSHOT' && rosterDraft.size === 0 ? '请至少选择一名学生' : null

  const saveBasicsChecked = async () => {
    const issue = validateBasics()
    if (issue) return toast.warning(issue)
    await saveBasics()
  }
  const saveProblemsChecked = async () => {
    const issue = validateProblems()
    if (issue) return toast.warning(issue)
    await saveProblems()
  }
  const saveRosterChecked = async () => {
    const issue = validateRoster()
    if (issue) return toast.warning(issue)
    await saveRoster()
  }

  const draftProblemFromReference = (reference: SelectedProblemReference): AssignmentProblem | null => {
    const { problem } = reference
    if (!problem.stableData) return null
    return {
      id: `draft-${problem.id}`, problemId: Number(problem.id), orderIndex: 0,
      category: 'REQUIRED', required: true, maxScore: 100, judgeMaxScore: 100, targetScore: 100, weight: 100,
      completionPolicy: problem.stableData.mode === 'acm' ? 'AC' : 'TARGET_SCORE',
      titleSnapshot: problem.title, statementsSnapshot: [],
      Problem: { id: Number(problem.id), platform: problem.platform, problemId: problem.problemId, title: problem.title, difficulty: problem.difficulty, allowedLanguages: null },
    }
  }

  const replaceProblems = (references: SelectedProblemReference[]) => {
    const currentByCanonicalId = new Map(problemDraft.map(item => [String(item.problemId), item]))
    const rejected: Array<{ id: string; message: string }> = []
    const next = references.flatMap(reference => {
      const existing = currentByCanonicalId.get(reference.problem.id)
      if (existing) return [existing]
      const draft = draftProblemFromReference(reference)
      if (!draft) {
        rejected.push({ id: reference.problem.id, message: `${reference.problem.problemId}：没有可用于作业的评测数据` })
        return []
      }
      return [draft]
    }).map((item, orderIndex) => ({ ...item, orderIndex }))
    if (rejected.length) return { acceptedIds: [], rejected }
    setProblemDraft(next)
    return { acceptedIds: references.map(reference => reference.problem.id) }
  }

  const runValidation = async () => {
    if (!(await saveAllDraft())) return
    setSaving('validate')
    try {
      const result = await validateAssignmentDraft<ValidationResult>(String(assignment.id))
      if (!result.success || !result.data) return toast.error('发布检查失败，请重试')
      setValidation(result.data)
      result.data.valid ? toast.success('发布检查通过') : toast.warning('请按下方提示修复后再发布')
    } finally {
      setSaving(null)
    }
  }

  const publish = async () => {
    if (hasUnsavedChanges) return toast.warning('有尚未保存的修改，不能发布。')
    if (!validation?.valid) return toast.warning('请先运行发布检查并修正所有问题。')
    setSaving('publish')
    const result = await apiClient.post<Assignment>(`/api/assignments/${assignment.id}/publish`, { expectedRevision: assignment.statusRevision })
    setSaving(null)
    setConfirmPublish(false)
    if (!result.success || !result.data) return toast.error('发布失败，请刷新后重试')
    onChange(result.data)
    toast.success('作业已发布，题目和学生名单已经固定')
  }

  return <div className={styles.stack}>
    {!published && <div className={styles.draftNotice}><span>当前为草稿。修改会暂存，发布前将自动保存并重新检查。</span><Button variant="secondary" size="sm" loading={saving === 'all'} disabled={!hasUnsavedChanges || Boolean(saving)} onClick={() => void saveAllDraft()}>保存草稿</Button></div>}

    {!published && <>
    <Section
      title="基本信息"
      description="名称、时间和评分规则可以直接配置，不需要按步骤逐页填写。"
      actions={<Button variant="secondary" loading={saving === 'basic'} disabled={!basicsDirty || Boolean(saving)} onClick={() => void saveBasicsChecked()}>保存基本信息</Button>}
    >
      <div className={styles.settingsGrid}>
        <p className={styles.full}>{localDateTimeZoneLabel()}</p>
        <FormField label="作业名称" required><Input value={title} onChange={event => setTitle(event.target.value)} /></FormField>
        <FormField label="截止时间" required><Input type="datetime-local" value={dueAt} onChange={event => { setDueAt(event.target.value); if (latePolicy === 'DISALLOW') setCloseAt(event.target.value) }} /></FormField>
        <div className={styles.full}><FormField label="作业说明"><Textarea rows={3} value={description} onChange={event => setDescription(event.target.value)} /></FormField></div>
        <div className={styles.full}><Button variant="secondary" onClick={() => setAdvancedOpen(value => !value)} aria-expanded={advancedOpen}>{advancedOpen ? '收起高级设置' : '展开高级设置'}</Button></div>
        {advancedOpen && <>
          <FormField label="发布时间" hint="留空表示发布后立即可见；不能晚于开放时间"><Input type="datetime-local" value={publishAt} onChange={event => setPublishAt(event.target.value)} /></FormField>
          <FormField label="开放时间" required><Input type="datetime-local" value={openAt} onChange={event => setOpenAt(event.target.value)} /></FormField>
          <FormField label="关闭时间" required hint={latePolicy === 'DISALLOW' ? '不允许迟交，关闭时间自动等于截止时间' : '关闭后不再接收提交'}><Input type="datetime-local" value={closeAt} disabled={latePolicy === 'DISALLOW'} onChange={event => setCloseAt(event.target.value)} /></FormField>
          <FormField label="订正截止时间" hint="留空表示不单独限制"><Input type="datetime-local" value={correctionDueAt} onChange={event => setCorrectionDueAt(event.target.value)} /></FormField>
          <FormField label="学生名单"><Select value={rosterMode} onChange={event => setRosterMode(event.target.value as Assignment['rosterMode'])}><option value="SNAPSHOT">手动选择学生</option><option value="DYNAMIC">发布时选择学校或团队中的学生</option></Select></FormField>
          <FormField label="评分策略"><Select value={gradingPolicy} onChange={event => setGradingPolicy(event.target.value)}><option value="BEST_BEFORE_DUE">截止前最好成绩</option><option value="BEST">全部提交最好成绩</option><option value="LATEST">最后一次成绩</option><option value="FIRST_TARGET_MET">首次达标成绩</option></Select></FormField>
          <FormField label="基础成绩满分" hint="必做题按权重归一化到该分值"><Input type="number" min={1} max={1000} value={baseScoreMax} onChange={event => setBaseScoreMax(Number(event.target.value))} /></FormField>
          <FormField label="选做题计分"><Select value={optionalScoringPolicy} onChange={event => setOptionalScoringPolicy(event.target.value as Assignment['optionalScoringPolicy'])}><option value="NONE">不计入成绩</option><option value="BONUS">全部按权重计加分</option><option value="BEST_N">取完成度最高的 N 题</option></Select></FormField>
          {optionalScoringPolicy === 'BEST_N' && <FormField label="选做题计分数量" required><Input type="number" min={1} max={1000} value={optionalBestCount} onChange={event => setOptionalBestCount(Number(event.target.value))} /></FormField>}
          {optionalScoringPolicy !== 'NONE' && <FormField label="选做题加分上限" required><Input type="number" min={1} max={1000} value={optionalBonusMax} onChange={event => setOptionalBonusMax(Number(event.target.value))} /></FormField>}
          <FormField label="挑战题计分"><Select value={challengeScoringPolicy} onChange={event => setChallengeScoringPolicy(event.target.value as Assignment['challengeScoringPolicy'])}><option value="NONE">不计入成绩</option><option value="EXTRA_CREDIT">按权重计额外加分</option></Select></FormField>
          {challengeScoringPolicy === 'EXTRA_CREDIT' && <FormField label="挑战题加分上限" required><Input type="number" min={1} max={1000} value={challengeBonusMax} onChange={event => setChallengeBonusMax(Number(event.target.value))} /></FormField>}
          <FormField label="迟交策略"><Select value={latePolicy} onChange={event => { const next = event.target.value; setLatePolicy(next); if (next === 'DISALLOW') setCloseAt(dueAt) }}><option value="DISALLOW">不允许迟交</option><option value="ALLOW_MARK_LATE">允许并标记迟交</option><option value="ALLOW_NO_PENALTY">允许且不扣分</option><option value="ALLOW_WITH_PENALTY">允许并按比例扣分</option></Select></FormField>
          {latePolicy === 'ALLOW_WITH_PENALTY' && <FormField label="迟交扣分比例" required hint="0～100%"><Input type="number" min={0} max={100} value={latePenaltyPercent} onChange={event => setLatePenaltyPercent(Number(event.target.value))} /></FormField>}
          <FormField label="订正策略"><Select value={correctionPolicy} onChange={event => setCorrectionPolicy(event.target.value)}><option value="NONE">不自动要求订正</option><option value="BELOW_TARGET">未达目标分需订正</option><option value="NON_AC">未 AC 需订正</option><option value="TEACHER_ASSIGNED">仅教师指定</option></Select></FormField>
          <FormField label="题解开放"><Select value={solutionReleasePolicy} onChange={event => setSolutionReleasePolicy(event.target.value)}><option value="NEVER">不开放</option><option value="AFTER_DUE">截止后</option><option value="AFTER_CLOSE">关闭后</option><option value="AFTER_RELEASE">发布成绩后</option></Select></FormField>
          <div className={styles.full}><FormField label="学习目标"><Textarea rows={3} value={learningObjectives} onChange={event => setLearningObjectives(event.target.value)} /></FormField></div>
        </>}
      </div>
    </Section>

    </>}

    <Section
      title={published ? "编辑题目" : "选择题目"}
      description={published ? "作业已发布；可以添加、删除或调整题目，历史提交和成绩记录会保留。新增题目必须已发布且具备正式评测数据。" : "只能添加已发布且具备正式评测数据的题目；未发布或数据未就绪的题目会显示具体原因。"}
      actions={<Button variant="secondary" loading={saving === 'problems'} disabled={!problemsDirty || Boolean(saving)} onClick={() => void saveProblemsChecked()}>保存题目</Button>}
    >
      <div className={styles.stack}>
        <ProblemListEditor
          references={problemDraft.map(item => ({
            problem: {
              id: String(item.Problem.id),
              platform: item.Problem.platform,
              problemId: item.Problem.problemId,
              title: item.Problem.title,
              difficulty: item.Problem.difficulty,
            },
          }))}
          onReplace={replaceProblems}
          dataRequirement="stable"
          aliasLabel="别名"
          onBlockingChange={setProblemEditorBlocked}
          renderRowActions={(reference) => {
            const item = problemDraft.find(problem => String(problem.Problem.id) === reference.problem.id)
            if (!item) return null
            return <div className={styles.problemInlineControls}>
              <Select aria-label={`${item.Problem.title} 类别`} value={item.category} onChange={event => setProblemDraft(current => current.map(row => row.id === item.id ? { ...row, category: event.target.value as AssignmentProblem['category'], required: event.target.value === 'REQUIRED' } : row))}><option value="REQUIRED">必做</option><option value="OPTIONAL">选做</option><option value="CHALLENGE">挑战</option></Select>
              <details className={styles.problemSettings}>
                <summary>设置</summary>
                <div className={styles.problemControls}>
                  <FormField label="作业满分" hint={`本题评测满分 ${item.judgeMaxScore || 100}`}><Input aria-label={`${item.Problem.title} 满分`} type="number" min={1} max={1000} value={item.maxScore} onChange={event => setProblemDraft(current => current.map(row => row.id === item.id ? { ...row, maxScore: Number(event.target.value), targetScore: Math.min(row.targetScore, Number(event.target.value)) } : row))} /></FormField>
                  <FormField label="达标分"><Input aria-label={`${item.Problem.title} 目标分`} type="number" min={0} max={item.maxScore} value={item.targetScore} onChange={event => setProblemDraft(current => current.map(row => row.id === item.id ? { ...row, targetScore: Number(event.target.value) } : row))} /></FormField>
                  <FormField label="权重"><Input aria-label={`${item.Problem.title} 权重`} type="number" min={1} max={10000} value={item.weight} onChange={event => setProblemDraft(current => current.map(row => row.id === item.id ? { ...row, weight: Number(event.target.value) } : row))} /></FormField>
                  <FormField label="完成条件"><Select aria-label={`${item.Problem.title} 完成条件`} value={item.completionPolicy} onChange={event => setProblemDraft(current => current.map(row => row.id === item.id ? { ...row, completionPolicy: event.target.value as AssignmentProblem['completionPolicy'] } : row))}><option value="AC">必须 AC</option><option value="TARGET_SCORE">达到目标分</option><option value="ATTEMPT">有提交即可</option><option value="MANUAL">教师确认</option></Select></FormField>
                </div>
              </details>
            </div>
          }}
        />
      </div>
    </Section>

    {!published && <>
    <Section
      title="学生名单"
      description={rosterMode === 'DYNAMIC' ? '发布时自动选择当前学校或团队中的有效学生。' : `已选 ${rosterDraft.size} 人；发布后名单保持不变，之后的成员变化不会改写本次作业。`}
      actions={rosterMode === 'SNAPSHOT' ? <Button variant="secondary" loading={saving === 'roster'} disabled={!rosterDirty || Boolean(saving) || basicsDirty} onClick={() => void saveRosterChecked()}>保存学生名单</Button> : undefined}
    >
      {basicsDirty && rosterMode === 'SNAPSHOT' && <p className={styles.muted}>学生名单模式已修改时，请先保存基本信息。</p>}
      {rosterMode === 'DYNAMIC' ? <p className={styles.muted}>无需在草稿中逐个勾选；发布时会固定当时符合范围的学生。</p> : <StudentPicker organizationId={organizationId} selectedIds={[...rosterDraft]} onChange={ids => setRosterDraft(new Set(ids))} />}
    </Section>

    <Section
      title="发布检查"
      description="所有区域保存后，检查题目、时间和学生名单是否完整。"
      actions={<><Button variant="secondary" loading={saving === 'validate' || saving === 'all'} onClick={() => void runValidation()}>保存并检查</Button><Button icon={<CheckCircle2 size={16} />} disabled={!validation?.valid || Boolean(saving)} onClick={() => setConfirmPublish(true)}>发布作业</Button></>}
    >
      {!validation ? <p className={styles.muted}>尚未运行发布检查。</p> : validation.valid ? <p>所有检查均已通过，可以发布。</p> : <ul className={styles.validationList}>{validation.issues.map(issue => <li key={`${issue.path}:${issue.code}`}>{assignmentValidationMessage(issue)}</li>)}</ul>}
    </Section>

    <ConfirmDialog isOpen={confirmPublish} onClose={() => setConfirmPublish(false)} onConfirm={() => void publish()} loading={saving === 'publish'} title="发布并冻结作业？" message={`发布后将固定 ${problemDraft.length} 道题和${rosterMode === 'DYNAMIC' ? '发布时生成的学生名单' : ` ${rosterDraft.size} 名学生`}，不能再修改结构。请确认各配置区域均已保存。`} confirmText="确认发布" />
    </>}
  </div>
}

const correctionLabel: Record<string, string> = { NONE: '无需订正', NEEDS_CORRECTION: '待订正', CORRECTING: '订正中', CORRECTED: '已订正', WAIVED: '已免除', EXPIRED: '已过期' }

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
      setLanguage(choices.data.defaultLanguage || '')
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
  const latestGrade = workspace.gradeSnapshots[0]
  const now = Date.now()
  const pendingCorrections = workspace.corrections.filter(item => ['NEEDS_CORRECTION', 'CORRECTING'].includes(item.status) && (!item.dueAt || new Date(item.dueAt).getTime() >= now))
  const correctionProblemIds = new Set(pendingCorrections.map(item => item.assignmentProblemId))
  const recipient = assignment.Recipients.find(item => String(item.userId) === String(user?.userId))
  const { normal: normalSubmissionOpen, correction: correctionSubmissionOpen } = assignmentSubmissionAccess(assignment, recipient, now)
  // 完成常规作业后仅开放当前题目的有效订正，不重新开放整份作业。
  const canSubmitProblem = (assignmentProblemId: number | string) => normalSubmissionOpen || (correctionSubmissionOpen && correctionProblemIds.has(Number(assignmentProblemId)))
  const requiredProblems = assignment.Problems.filter(item => item.category === 'REQUIRED')
  const incompleteRequired = requiredProblems.filter(item => !isAssignmentRequirementSatisfied(progressByProblem.get(String(item.id))?.learningStatus))
  const completedRequiredCount = requiredProblems.filter(item => progressByProblem.get(String(item.id))?.learningStatus === 'COMPLETED').length
  const exemptRequiredCount = requiredProblems.filter(item => progressByProblem.get(String(item.id))?.learningStatus === 'EXEMPT').length
  const nextProblem = problemById.get(String(pendingCorrections[0]?.assignmentProblemId || '')) || incompleteRequired[0]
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
    {(pendingCorrections.length > 0 || (nextProblem && canSubmitProblem(nextProblem.id))) && <Section title="待完成" actions={nextProblem && canSubmitProblem(nextProblem.id) ? <Button onClick={() => openSubmit(nextProblem)}>继续完成</Button> : undefined}>
      <div className={styles.nextAction}><strong>{pendingCorrections.length ? `先完成 ${pendingCorrections.length} 项订正` : incompleteRequired.length ? `继续完成 ${incompleteRequired[0].Problem.problemId} · ${assignmentProblemTitle(incompleteRequired[0])}` : '必做要求已满足'}</strong><span>必做完成 {completedRequiredCount}/{requiredProblems.length} · 免做 {exemptRequiredCount} · 待订正 {pendingCorrections.length}</span></div>
    </Section>}
    {latestGrade && <Section title="已发布成绩" description={`发布于 ${formatAssignmentTime(latestGrade.createdAt)}`}><div className={styles.gradeSummary}><strong>{latestGrade.totalScore}</strong><span>/ {latestGrade.maxScore} 分</span></div></Section>}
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
    {activeTab === 'problemList' && <Section title="题目列表" description="点击题目标题进入题面；题面、提交和进度都在同一作业工作台中。">
      <AssignmentProblemCatalog
        problems={assignment.Problems}
        onOpen={openProblem}
        renderMeta={item => {
          const progress = progressByProblem.get(String(item.id))
          return progress && assignmentProgressLabel(progress)
            ? <span>{assignmentProgressLabel(progress)}{assignmentProgressNotes(progress) ? ` · ${assignmentProgressNotes(progress)}` : ''}</span>
            : null
        }}
      />
    </Section>}
    {activeTab === 'problems' && <AssignmentProblemWorkspace
      problems={assignment.Problems}
      selectedProblemId={selectedProblem?.id || null}
      progressByProblem={progressByProblem}
      onSelect={openProblem}
      onSubmit={openSubmit}
      onOpenSubmissions={problem => navigate('submissions', problem.id)}
      canSubmit={problem => canSubmitProblem(problem.id)}
      submitLabel={problem => correctionProblemIds.has(Number(problem.id)) && !normalSubmissionOpen ? '提交订正' : '提交代码'}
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
    {(workspace.corrections.length > 0 || workspace.feedback.length > 0) && <Section title="订正与教师反馈" description="只显示与你本人有关的批改事实。"><div className={styles.reviewFeed}>
      {workspace.corrections.map(item => <div className={styles.reviewItem} key={item.id}><strong>订正 · {problemById.get(String(item.assignmentProblemId))?.Problem.problemId || '题目'}</strong><span>{correctionLabel[item.status] || '订正状态待确认'}{item.requiredScore !== null && item.requiredScore !== undefined ? ` · 要求达到 ${item.requiredScore} 分` : ''}{item.dueAt ? ` · 截止 ${formatAssignmentTime(item.dueAt)}` : ''}</span>{item.reason && <p>{item.reason}</p>}</div>)}
      {workspace.feedback.map(item => <div className={styles.reviewItem} key={item.id}><strong>教师反馈{item.assignmentProblemId ? ` · ${problemById.get(String(item.assignmentProblemId))?.Problem.problemId || '题目'}` : ''}</strong><span>{formatAssignmentTime(item.createdAt)}</span><p>{item.content}</p></div>)}
    </div></Section>}
    {selectedForSubmit && <SubmissionCodeDialog
      isOpen
      onClose={() => setSelectedForSubmit(null)}
      title={`${selectedForSubmit.Problem.problemId} · ${assignmentProblemTitle(selectedForSubmit)}`}
      description="题面在发布时固定；提交成功后会自动打开评测详情。"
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
      afterEditor={!selectedCanSubmit ? <p className={styles.readOnlyNotice}>当前作业不接收这道题的新提交，你仍可查看发布时固定的题面。</p> : <div className={styles.submissionDivider}><strong>{correctionProblemIds.has(Number(selectedForSubmit.id)) && !normalSubmissionOpen ? '提交订正' : '提交代码'}</strong><span>提交成功后源码草稿会保留，可继续修改。</span></div>}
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
  const [reviewKind, setReviewKind] = useState<'feedback' | 'correction' | 'adjustment'>('feedback')
  type ManagerView = 'progress' | ActivityContentTab
  const validManagerTabs: readonly ActivityContentTab[] = ['problemList', 'problems', 'submissions', 'solutions', 'attachments']
  const requestedView = searchParams.get('tab') as ManagerView | null
  const view: ManagerView = requestedView === 'progress' || (requestedView !== null && validManagerTabs.includes(requestedView))
    ? requestedView
    : initialEditProblems ? 'problemList' : 'progress'
  const participation = (searchParams.get('participation') as 'submitted' | 'unsubmitted' | 'all' | null) || 'all'
  const [batchMode, setBatchMode] = useState(false)
  const [reviewEditorOpen, setReviewEditorOpen] = useState(false)
  const [submissionId, setSubmissionId] = useState<number | null>(null)
  const [problemEditorOpen, setProblemEditorOpen] = useState(initialEditProblems)
  const solutionsResource = useResource<{ visible: boolean; solutions: ActivitySolution[] }>(
    view === 'solutions' ? `/api/assignments/${assignment.id}/solutions` : null,
    { sessionKey, isEmpty: () => false },
  )
  useEffect(() => {
    if (initialEditProblems) {
      setView('problemList')
      setProblemEditorOpen(true)
    }
  }, [initialEditProblems])
  const readOnly = ['CANCELLED'].includes(assignment.status)
  const [reviewProblemId, setReviewProblemId] = useState('')
  const [reviewContent, setReviewContent] = useState('')
  useUnsavedChanges(`assignment-feedback:${assignment.id}`, Boolean(reviewing && reviewContent.trim()), reviewContent)
  const [correctionRequiredScore, setCorrectionRequiredScore] = useState(0)
  const [delta, setDelta] = useState(0)
  const [savingReview, setSavingReview] = useState(false)
  const [manualReason, setManualReason] = useState('')
  const [manualOpen, setManualOpen] = useState(false)
  const [manualSaving, setManualSaving] = useState(false)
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
  const submitReview = async () => {
    if (!reviewing || readOnly) return
    setSavingReview(true)
    const endpoint = reviewKind === 'feedback' ? 'feedback' : reviewKind === 'correction' ? 'corrections' : 'score-adjustments'
    const body = reviewKind === 'feedback'
      ? { recipientId: reviewing.id, assignmentProblemId: reviewProblemId || null, content: reviewContent, visibility: 'RECIPIENT' }
      : reviewKind === 'correction'
        ? { recipientId: reviewing.id, assignmentProblemId: reviewProblemId, reason: reviewContent, requiredScore: correctionRequiredScore }
        : { recipientId: reviewing.id, assignmentProblemId: reviewProblemId || null, delta, reason: reviewContent }
    const result = await apiClient.mutate(`/api/assignments/${assignment.id}/${endpoint}`, 'POST', body)
    setSavingReview(false)
    if (!result.ok) return toast.error(result.error.userMessage)
    toast.success(reviewKind === 'feedback' ? '反馈已保存' : reviewKind === 'correction' ? '订正任务已布置' : '调分流水已追加')
    setReviewing(null); setReviewContent(''); setReviewProblemId(''); setCorrectionRequiredScore(0); setDelta(0); onRefresh()
    void matrix.retry()
  }
  const openCell = (recipient: ProgressRecipient, cell: ProgressItem) => {
    setReviewing(recipient)
    setReviewingCell(cell)
    setReviewEditorOpen(false)
    setReviewProblemId(String(cell.assignmentProblemId))
    setCorrectionRequiredScore(assignment.Problems.find(problem => Number(problem.id) === cell.assignmentProblemId)?.targetScore || 0)
  }
  const closeCell = () => { setReviewing(null); setReviewingCell(null); setReviewEditorOpen(false); setReviewContent(''); setManualReason('') }
  const saveManual = async () => {
    if (!reviewingCell?.id || readOnly) return
    setManualSaving(true)
    const result = await setAssignmentManualCompletion(assignment.id, reviewingCell.id, {
      completed: !reviewingCell.manualCompletedAt,
      reason: manualReason,
      expectedVersion: reviewingCell.manualCompletionVersion || 0,
    })
    setManualSaving(false)
    if (!result.ok) return toast.error(result.error.userMessage)
    toast.success(reviewingCell.manualCompletedAt ? '已撤销人工完成' : '已确认完成')
    setManualOpen(false); setManualReason(''); setReviewingCell(result.data); onRefresh(); void matrix.retry()
  }
  const stateOptions = [
    ['', '全部状态'], ['BELOW_TARGET', '低于目标'], ['LATE', '迟交'],
    ['NEEDS_CORRECTION', '待订正'], ['CORRECTED', '已订正'], ['MANUAL_PENDING', '待人工确认'], ['COMPLETED', '已完成'],
  ]
  const statusText = (cell: ProgressItem, _problem: AssignmentProblem) => assignmentProgressLabel(cell)
  const matrixProblems = problemFilter
    ? assignment.Problems.filter(problem => String(problem.id) === problemFilter)
    : assignment.Problems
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
    <Section title="完成情况" actions={!readOnly && displayed?.recipients.length ? <Button variant="secondary" aria-pressed={batchMode} onClick={() => { setBatchMode(value => !value); select([]) }}>{batchMode ? '退出批量操作' : '批量操作'}</Button> : undefined}>
      <div className={styles.progressFilters}>
        <Tabs label="提交情况" value={participation} onChange={value => setProgressQuery({ participation: value })} items={[
          { value: 'submitted', label: '已提交', count: displayed?.participationCounts.submitted },
          { value: 'unsubmitted', label: '未提交', count: displayed?.participationCounts.unsubmitted },
          { value: 'all', label: '全部', count: displayed?.participationCounts.total },
        ]} />
        <div className={styles.matrixToolbar}><Input aria-label="搜索学生" placeholder="姓名或用户名" value={query} onChange={event => setProgressQuery({ q: event.target.value })} /><Select aria-label="筛选题目" value={problemFilter} onChange={event => setProgressQuery({ problemId: event.target.value })}><option value="">全部题目</option>{assignment.Problems.map((problem, index) => <option key={problem.id} value={problem.id}>{activityProblemLabel(index)} - {assignmentProblemTitle(problem)}</option>)}</Select><Select aria-label="筛选进度状态" value={stateFilter} onChange={event => setProgressQuery({ state: event.target.value })}>{stateOptions.map(([value, label]) => <option key={value} value={value}>{label}{value && displayed?.statusCounts?.[value] !== undefined ? `（${displayed.statusCounts[value]}）` : ''}</option>)}</Select></div>
      </div>
      <AsyncRegion state={matrix.state} onRetry={() => void matrix.retry()}>{() => <>
      {batchMode && !readOnly && selectedIds.length > 0 && <AssignmentRemediationActions key={selectionKey} assignment={assignment} recipientIds={selectedIds} disabled={matrixUnavailable} onComplete={() => { select([]); onRefresh(); void matrix.retry() }} />}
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
          <TableCell className={styles.scoreSummary}>{recipient.progress.some(cell => cell.finalScore != null || cell.bestScore != null) || recipient.adjustment !== 0 ? <strong>{recipient.score} 分</strong> : null}<small>{recipient.completedProblems}/{assignment.Problems.length} 完成</small>{recipient.lateProblems > 0 && <small>{recipient.lateProblems} 迟交</small>}{recipient.correctionProblems > 0 && <small>{recipient.correctionProblems} 待订正</small>}</TableCell>
        </TableRow>)}</TableBody>
      </TableRoot></div> : <div className={styles.emptyProgress}><p>{participation === 'submitted' && !query && !problemFilter && !stateFilter ? '暂无学生提交' : '当前筛选下没有学生'}</p>{participation === 'submitted' && <Button variant="secondary" onClick={() => setProgressQuery({ participation: 'unsubmitted', state: null, problemId: null, q: null })}>查看未提交学生</Button>}</div>}
      {displayed?.pagination && <Pagination currentPage={displayed.pagination.page} totalPages={displayed.pagination.totalPages} total={displayed.pagination.total} pageSize={displayed.pagination.pageSize} onPageChange={nextPage => updateQuery({ page: String(nextPage) })} showQuickJumper={false} />}
      </>}</AsyncRegion>
    </Section>
    </div>
    {view === 'problemList' && <Section title="题目列表" description={problemsEditable ? '可以添加、删除或调整题目；历史提交和评测记录会保留。' : '作业已取消，题目清单为只读。'}>
      {problemEditorOpen && problemsEditable
        ? <ActiveAssignmentProblemEditor assignment={assignment} onSaved={() => { setProblemEditorOpen(false); onExitEdit?.(); onRefresh() }} />
        : <AssignmentProblemCatalog problems={assignment.Problems} onOpen={openProblem} />}
    </Section>}
    {view === 'problems' && <Section title="题目" description="题面按作业发布时的版本展示；切换题目不会离开作业。">
      <AssignmentProblemWorkspace
        problems={assignment.Problems}
        selectedProblemId={problemPreview?.id || assignment.Problems[0]?.id || null}
        progressByProblem={new Map()}
        onSelect={openProblem}
        onSubmit={() => undefined}
        onOpenSubmissions={problem => setView('submissions', problem.id)}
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
    <FormDialog isOpen={Boolean(reviewing && reviewingCell)} onClose={closeCell} dirty={Boolean(reviewContent.trim())} loading={savingReview} title={reviewing && reviewingCell ? `${reviewing.user.displayName} · ${activityProblemLabel(assignment.Problems.findIndex(problem => problem.id === reviewingCell.assignmentProblemId))}` : '完成详情'} size="lg" footer={requestClose => <><Button variant="secondary" onClick={requestClose}>关闭</Button>{!readOnly && <Button onClick={() => setReviewEditorOpen(value => !value)}>{reviewEditorOpen ? '收起反馈' : '反馈与订正'}</Button>}</>}>
      {reviewingCell && <div className={styles.submissionLinks}>{[...new Set([reviewingCell.latestSubmissionId, reviewingCell.bestSubmissionId].filter((id): id is number => id != null))].map(id => <Button key={id} variant="secondary" onClick={() => requestAction(() => { closeCell(); setSubmissionId(id) })}>查看提交 #{id}</Button>)}</div>}
      {reviewingCell && <div className={styles.cellDetail}><div><span>主状态</span><strong>{statusText(reviewingCell, assignment.Problems.find(problem => problem.id === reviewingCell.assignmentProblemId)!)}</strong></div><div><span>提交次数</span><strong>{reviewingCell.attemptCount || 0}</strong></div><div><span>最好成绩</span><strong>{reviewingCell.bestScore ?? '—'}</strong></div><div><span>最终成绩</span><strong>{reviewingCell.finalScore ?? '—'}</strong></div><div><span>时间状态</span><strong>{reviewingCell.timelinessStatus === 'LATE' ? '迟交' : '按时'}</strong></div><div><span>订正状态</span><strong>{correctionLabel[reviewingCell.correctionStatus] || '订正状态待确认'}</strong></div></div>}
      {!readOnly && reviewingCell && assignment.Problems.find(problem => problem.id === reviewingCell.assignmentProblemId)?.completionPolicy === 'MANUAL' && <div className={styles.manualAction}>{reviewingCell.attemptCount ? <Button variant={reviewingCell.manualCompletedAt ? 'danger' : 'primary'} onClick={() => setManualOpen(true)}>{reviewingCell.manualCompletedAt ? '撤销确认' : '确认完成'}</Button> : <span className={styles.muted}>等待学生首次提交后，才可人工确认完成。</span>}{reviewingCell.manualCompletedAt && <span>由 {reviewingCell.manualCompletedBy?.username || '教师'} 确认{reviewingCell.manualCompletionReason ? `：${reviewingCell.manualCompletionReason}` : ''}</span>}</div>}
      {!readOnly && reviewEditorOpen && <div className={styles.reviewActions}><Tabs label="反馈操作" value={reviewKind === 'adjustment' ? 'feedback' : reviewKind} onChange={setReviewKind} items={[{ value: 'feedback', label: '反馈' }, { value: 'correction', label: '布置订正' }]} /><details className={styles.secondaryAction}><summary>人工调分</summary><Button variant="secondary" onClick={() => setReviewKind('adjustment')}>填写调分原因</Button></details><FormField label={reviewKind === 'feedback' ? '反馈内容' : '原因'} required><Textarea rows={4} value={reviewContent} onChange={event => setReviewContent(event.target.value)} /></FormField>{reviewKind === 'correction' && <FormField label="订正达标分"><Input type="number" min={0} max={assignment.Problems.find(problem => Number(problem.id) === Number(reviewProblemId))?.maxScore || 0} value={correctionRequiredScore} onChange={event => setCorrectionRequiredScore(Number(event.target.value))} /></FormField>}{reviewKind === 'adjustment' && <FormField label="调分值"><Input type="number" min={-1000} max={1000} value={delta} onChange={event => setDelta(Number(event.target.value))} /></FormField>}<Button loading={savingReview} disabled={!reviewContent.trim() || (reviewKind === 'adjustment' && delta === 0)} onClick={() => void submitReview()}>保存{reviewKind === 'adjustment' ? '调分' : reviewKind === 'correction' ? '订正' : '反馈'}</Button></div>}
    </FormDialog>
    <FormDialog isOpen={manualOpen} onClose={() => setManualOpen(false)} onSubmit={() => void saveManual()} title={reviewingCell?.manualCompletedAt ? '撤销人工完成确认' : '确认学生已完成'} description="请填写原因。系统会保留本次操作记录；若他人刚刚修改过，页面会提示重新加载。" submitText={reviewingCell?.manualCompletedAt ? '确认撤销' : '确认完成'} danger={Boolean(reviewingCell?.manualCompletedAt)} loading={manualSaving} dirty={Boolean(manualReason)} submitDisabled={!manualReason.trim()}>
      <FormField label="操作原因" required><Textarea rows={4} value={manualReason} onChange={event => setManualReason(event.target.value)} /></FormField>
    </FormDialog>
    <FormDialog isOpen={Boolean(reviewing && !reviewingCell)} onClose={() => setReviewing(null)} onSubmit={() => void submitReview()} title={reviewing ? `批改 · ${reviewing.user.displayName}` : '批改'} description="反馈、订正和调分都会保留操作记录。" submitText="确认保存" loading={savingReview} dirty={Boolean(reviewContent || delta)} submitDisabled={!reviewContent.trim() || (reviewKind === 'correction' && !reviewProblemId) || (reviewKind === 'adjustment' && delta === 0)} size="md">
      <div className={styles.stack}><Tabs label="批改动作" value={reviewKind} onChange={value => setReviewKind(value)} items={[{ value: 'feedback', label: '反馈' }, { value: 'correction', label: '布置订正' }, { value: 'adjustment', label: '人工调分' }]} /><FormField label={reviewKind === 'correction' ? '题目' : '关联题目（可选）'} required={reviewKind === 'correction'}><Select value={reviewProblemId} onChange={event => { const value = event.target.value; setReviewProblemId(value); if (reviewKind === 'correction') setCorrectionRequiredScore(assignment.Problems.find(problem => Number(problem.id) === Number(value))?.targetScore || 0) }}><option value="">{reviewKind === 'correction' ? '请选择题目' : '整份作业'}</option>{assignment.Problems.map(problem => <option value={problem.id} key={problem.id}>{problem.Problem.problemId} · {assignmentProblemTitle(problem)}</option>)}</Select></FormField>{reviewKind === 'correction' && reviewProblemId && <FormField label="订正达标分" required hint="只有订正提交达到该分数，任务才会标记为已订正"><Input type="number" min={0} max={assignment.Problems.find(problem => Number(problem.id) === Number(reviewProblemId))?.maxScore || 0} value={correctionRequiredScore} onChange={event => setCorrectionRequiredScore(Number(event.target.value))} /></FormField>}{reviewKind === 'adjustment' && <FormField label="调分值" required hint="负数表示扣分，冲正由独立流水完成"><Input type="number" min={-1000} max={1000} value={delta} onChange={event => setDelta(Number(event.target.value))} /></FormField>}<FormField label={reviewKind === 'feedback' ? '反馈内容' : '原因'} required><Textarea rows={5} value={reviewContent} onChange={event => setReviewContent(event.target.value)} /></FormField></div>
    </FormDialog>
  </div>
}

export function AssignmentWorkspace() {
  const params = useParams<{ organizationId: string; assignmentId?: string; segments?: string[] }>()
  const id = params.assignmentId || params.segments?.[0] || ''
  const searchParams = useSearchParams()
  const router = useRouter()
  const initialEditProblems = searchParams.get('edit') === 'problems' || searchParams.get('edit') === 'assignment'
  const { sessionKey } = useAuth()
  const resource = useResource<AssignmentWorkspacePayload>(id ? `/api/assignments/${id}/workspace` : null, { sessionKey, isEmpty: () => false })
  const [local, setLocal] = useState<Assignment | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [statusAction, setStatusAction] = useState<'close' | 'release' | null>(null)
  const [statusSaving, setStatusSaving] = useState(false)
  const [editOpen, setEditOpen] = useState(initialEditProblems)
  const toast = useToast()
  const { requestNavigation } = useNavigationGuard()
  useEffect(() => { if (resource.data) setLocal(resource.data.assignment) }, [resource.data])
  const assignment = local || resource.data?.assignment
  const canManage = resource.data?.canManage ?? false
  const activity = useAssignmentActivity(
    assignment && !['DRAFT', 'CANCELLED'].includes(assignment.status) ? String(assignment.id) : null,
    sessionKey, canManage, () => { void resource.retry() },
  )
  const activityMessage = {
    checking: '正在查询评测进度', judging: '评测中，结果将自动更新到作业',
    projecting: '评测已结束，正在记入作业进度', settled: '评测进度已同步',
    retrying: '暂时无法同步评测进度，正在重试', paused: '自动同步已暂停，可继续查询',
    unavailable: '当前无法查询评测进度，请刷新确认访问权限',
  }[activity.state]
  const status = assignment ? assignmentStatusMeta[assignment.status] : null
  const changeStatus = async () => {
    if (!assignment || !statusAction || statusSaving) return
    setStatusSaving(true)
    const result = await apiClient.post<Assignment>(`/api/assignments/${assignment.id}/${statusAction}`, { expectedRevision: assignment.statusRevision })
    setStatusSaving(false)
    if (!result.success || !result.data) return toast.error('状态更新失败，请刷新后重试')
    setLocal(result.data); setStatusAction(null)
    toast.success(statusAction === 'close' ? '作业已结束' : '成绩已公布')
  }
  const canClose = Boolean(canManage && assignment && ['OPEN', 'OVERDUE'].includes(assignment.status))
  const canRelease = Boolean(canManage && assignment && ['CLOSED', 'REVIEWING'].includes(assignment.status))
  const canCancel = Boolean(canManage && assignment && ['DRAFT', 'SCHEDULED', 'OPEN', 'OVERDUE'].includes(assignment.status))
  // Older workspace payloads may omit the derived flag even though the server
  // allows published problem-list edits. Keep the UI aligned with the same
  // status policy used by ManagerWorkspace until the payload is refreshed.
  const canEditAssignment = Boolean(canManage && assignment && assignment.status !== 'CANCELLED')
  const cancel = async () => {
    if (!assignment) return
    setCancelling(true)
    const result = await apiClient.post<Assignment>(`/api/assignments/${assignment.id}/cancel`, { expectedRevision: assignment.statusRevision })
    setCancelling(false)
    setConfirmCancel(false)
    if (!result.success || !result.data) return toast.error('取消作业失败，请重试')
    setLocal(result.data)
    toast.success('作业已取消')
  }
  return <PageFrame>
    <PageHeader title={assignment?.title || '作业'} description={assignment?.description || undefined} actions={<><Button variant="secondary" icon={<ArrowLeft size={16} />} onClick={() => requestNavigation(`/org/${params.organizationId}/homeworks`)}>返回列表</Button>{canEditAssignment && <Button onClick={() => setEditOpen(true)}>编辑</Button>}{(canCancel || canClose || canRelease) && <details className={styles.moreMenu}><summary aria-label="更多操作" title="更多操作"><MoreHorizontal size={18} /></summary><div>{canClose && <Button variant="ghost" onClick={() => setStatusAction('close')}>提前结束</Button>}{canRelease && <Button variant="ghost" onClick={() => setStatusAction('release')}>公布成绩</Button>}{canCancel && <Button variant="ghost" onClick={() => setConfirmCancel(true)}>取消作业</Button>}</div></details>}</>} />
    <AsyncRegion state={resource.state} onRetry={resource.retry} emptyText="作业不存在" skeletonRows={6}>
      {() => assignment && <div className={styles.stack}>
        <div className={styles.assignmentMeta}>{status && <StatusBadge variant={status.variant}>{status.label}</StatusBadge>}{assignment.creator && <span><UserRound size={15} />布置人：{assignment.creator.displayName}</span>}{assignment.status === 'SCHEDULED' && <span>开放 {formatAssignmentTime(assignment.openAt)}</span>}<span>截止 {formatAssignmentTime(assignment.dueAt)}</span>{assignment.closeAt !== assignment.dueAt && <span>停止接收 {formatAssignmentTime(assignment.closeAt)}</span>}<span>{assignment.problemCount} 道题</span><span>{assignment.recipientCount} 人</span>{assignment.status === 'RELEASED' && <span>成绩已公布</span>}</div>
        {!['DRAFT', 'CANCELLED'].includes(assignment.status) && !['checking', 'settled'].includes(activity.state) && <div role="status" aria-live="polite">
          <span>{activityMessage}</span>{['paused', 'retrying', 'unavailable'].includes(activity.state) && <Button variant="secondary" onClick={activity.resume}>重新同步</Button>}
        </div>}
        {canManage ? <ManagerWorkspace assignment={assignment} onRefresh={() => void resource.retry()} activityVersion={activity.version} initialEditProblems={false} /> : resource.data ? <StudentWorkspace assignment={assignment} workspace={resource.data} onSubmitted={() => { activity.resume(); void resource.retry() }} /> : null}
      </div>}
    </AsyncRegion>
    {canManage && assignment && assignment.status !== 'CANCELLED' && <AssignmentEditorModal isOpen={editOpen} assignment={assignment} organizationId={String(params.organizationId)} onClose={() => setEditOpen(false)} onSaved={next => { setLocal(next); setEditOpen(false); void resource.retry() }} />}
    <ConfirmDialog isOpen={confirmCancel} onClose={() => setConfirmCancel(false)} onConfirm={() => void cancel()} loading={cancelling} danger title="取消这份作业？" message="取消后将立即停止提交，已选题目、学生名单和历史成绩仍会保留。此状态不可撤销。" confirmText="确认取消" />
    <ConfirmDialog isOpen={Boolean(statusAction)} onClose={() => setStatusAction(null)} onConfirm={() => void changeStatus()} loading={statusSaving} danger={statusAction === 'close'} title={statusAction === 'close' ? '提前结束作业？' : '公布本次成绩？'} message={statusAction === 'close' ? '结束后不再接收常规提交。已有成绩与记录保留，订正继续遵循原有规则。' : '将保存并公布本次成绩，学生将不能继续提交订正。'} confirmText={statusAction === 'close' ? '确认结束' : '确认公布'} />
  </PageFrame>
}
