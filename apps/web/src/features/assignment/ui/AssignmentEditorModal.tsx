'use client'

import { useEffect, useMemo, useState } from 'react'
import { FormDialog } from '@/components/ui/Dialogs'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { Section } from '@/components/ui/Section'
import { StudentPicker } from '@/features/organization-account'
import { ProblemListEditor, type SelectedProblemReference } from '@/features/problem-selection'
import { useToast } from '@/components/ui/Toast'
import { toLocalDateTimeInput as toLocalInput, localDateTimeToIso, localDateTimeZoneLabel } from '@/lib/localDateTime'
import { updateAssignmentEditor } from '@/features/assignment/api/assignmentApi'
import { assignmentRosterUserIds, type Assignment, type AssignmentProblem } from '../model/types'
import styles from './Assignment.module.css'

interface AssignmentEditorModalProps {
  isOpen: boolean
  assignment: Assignment
  organizationId: string
  onClose: () => void
  onSaved: (assignment: Assignment) => void
}

const editableAfterStart = (status: Assignment['status']) => !['DRAFT', 'SCHEDULED'].includes(status)

export function AssignmentEditorModal({ isOpen, assignment, organizationId, onClose, onSaved }: AssignmentEditorModalProps) {
  const toast = useToast()
  const started = editableAfterStart(assignment.status)
  const [saving, setSaving] = useState(false)
  const [title, setTitle] = useState(assignment.title)
  const [description, setDescription] = useState(assignment.description || '')
  const [learningObjectives, setLearningObjectives] = useState(assignment.learningObjectives || '')
  const [publishAt, setPublishAt] = useState(toLocalInput(assignment.publishAt))
  const [openAt, setOpenAt] = useState(toLocalInput(assignment.openAt))
  const [dueAt, setDueAt] = useState(toLocalInput(assignment.dueAt))
  const [closeAt, setCloseAt] = useState(toLocalInput(assignment.closeAt))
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
  const [problemDraft, setProblemDraft] = useState<AssignmentProblem[]>(assignment.Problems)
  const [rosterDraft, setRosterDraft] = useState(() => new Set(assignmentRosterUserIds(assignment.Recipients)))
  const [problemBlocked, setProblemBlocked] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setTitle(assignment.title); setDescription(assignment.description || ''); setLearningObjectives(assignment.learningObjectives || '')
    setPublishAt(toLocalInput(assignment.publishAt)); setOpenAt(toLocalInput(assignment.openAt)); setDueAt(toLocalInput(assignment.dueAt)); setCloseAt(toLocalInput(assignment.closeAt)); setCorrectionDueAt(toLocalInput(assignment.correctionDueAt))
    setRosterMode(assignment.rosterMode); setGradingPolicy(assignment.gradingPolicy); setBaseScoreMax(assignment.baseScoreMax); setOptionalScoringPolicy(assignment.optionalScoringPolicy); setOptionalBestCount(assignment.optionalBestCount ?? 1); setOptionalBonusMax(assignment.optionalBonusMax); setChallengeScoringPolicy(assignment.challengeScoringPolicy); setChallengeBonusMax(assignment.challengeBonusMax); setLatePolicy(assignment.latePolicy); setLatePenaltyPercent(assignment.latePenaltyPercent ?? 0); setCorrectionPolicy(assignment.correctionPolicy); setSolutionReleasePolicy(assignment.solutionReleasePolicy)
    setProblemDraft(assignment.Problems); setRosterDraft(new Set(assignmentRosterUserIds(assignment.Recipients)))
  }, [assignment, isOpen])

  const references = useMemo<SelectedProblemReference[]>(() => problemDraft.map(item => ({
    problem: { id: String(item.Problem.id), platform: item.Problem.platform, problemId: item.Problem.problemId, title: item.Problem.title, difficulty: item.Problem.difficulty },
    alias: item.alias || undefined,
  })), [problemDraft])

  const problemRows = () => problemDraft.map(item => ({
    id: item.id, problemId: item.problemId, alias: item.alias || null, category: item.category, required: item.required,
    maxScore: item.maxScore, targetScore: item.targetScore, weight: item.weight, completionPolicy: item.completionPolicy,
  }))

  const draftFromReference = (reference: SelectedProblemReference): AssignmentProblem | null => {
    const problem = reference.problem
    if (!problem.stableData) return null
    return {
      id: `draft-${problem.id}`, problemId: Number(problem.id), orderIndex: 0, alias: reference.alias || null,
      category: 'REQUIRED', required: true, maxScore: 100, judgeMaxScore: 100, targetScore: 100, weight: 100,
      completionPolicy: problem.stableData.mode === 'acm' ? 'AC' : 'TARGET_SCORE', titleSnapshot: problem.title, statementsSnapshot: [],
      Problem: { id: Number(problem.id), platform: problem.platform, problemId: problem.problemId, title: problem.title, difficulty: problem.difficulty, allowedLanguages: null },
    }
  }

  const replaceProblems = (next: SelectedProblemReference[]) => {
    const existing = new Map(problemDraft.map(item => [String(item.problemId), item]))
    const rejected: Array<{ id: string; message: string }> = []
    const rows = next.flatMap(reference => {
      const current = existing.get(reference.problem.id)
      if (current) return [{ ...current, alias: reference.alias || null }]
      const created = draftFromReference(reference)
      if (!created) { rejected.push({ id: reference.problem.id, message: `${reference.problem.problemId}：没有可用于作业的评测数据` }); return [] }
      return [created]
    }).map((item, index) => ({ ...item, orderIndex: index }))
    setProblemDraft(rows)
    return rejected.length ? { acceptedIds: [], rejected } : { acceptedIds: next.map(item => item.problem.id) }
  }

  const locked = (label: string) => started ? <p className={styles.muted}>{label}已锁定：作业开始后不能影响已有成绩。</p> : null
  const dirty = JSON.stringify([title, description, learningObjectives, publishAt, openAt, dueAt, closeAt, correctionDueAt, rosterMode, gradingPolicy, baseScoreMax, optionalScoringPolicy, optionalBestCount, optionalBonusMax, challengeScoringPolicy, challengeBonusMax, latePolicy, latePenaltyPercent, correctionPolicy, solutionReleasePolicy, rosterDraft.size, problemRows()]) !== JSON.stringify([assignment.title, assignment.description || '', assignment.learningObjectives || '', toLocalInput(assignment.publishAt), toLocalInput(assignment.openAt), toLocalInput(assignment.dueAt), toLocalInput(assignment.closeAt), toLocalInput(assignment.correctionDueAt), assignment.rosterMode, assignment.gradingPolicy, assignment.baseScoreMax, assignment.optionalScoringPolicy, assignment.optionalBestCount ?? 1, assignment.optionalBonusMax, assignment.challengeScoringPolicy, assignment.challengeBonusMax, assignment.latePolicy, assignment.latePenaltyPercent ?? 0, assignment.correctionPolicy, assignment.solutionReleasePolicy, assignment.Recipients.length, assignment.Problems.map(item => ({ id: item.id, problemId: item.problemId, alias: item.alias || null, category: item.category, required: item.required, maxScore: item.maxScore, targetScore: item.targetScore, weight: item.weight, completionPolicy: item.completionPolicy }))])

  const save = async () => {
    if (problemBlocked) return toast.error('请先修正题目列表中的无效项')
    if (!title.trim()) return toast.error('请填写作业名称')
    if (!openAt || !dueAt || !closeAt || new Date(dueAt) <= new Date(openAt) || new Date(closeAt) < new Date(dueAt)) return toast.error('请检查时间安排')
    setSaving(true)
    const result = await updateAssignmentEditor<Assignment>(String(assignment.id), {
      expectedRevision: assignment.statusRevision,
      basic: { title, description, learningObjectives },
      schedule: { publishAt: publishAt ? localDateTimeToIso(publishAt) : null, openAt: localDateTimeToIso(openAt), dueAt: localDateTimeToIso(dueAt), closeAt: localDateTimeToIso(closeAt), correctionDueAt: correctionDueAt ? localDateTimeToIso(correctionDueAt) : null },
      rules: { rosterMode, gradingPolicy, baseScoreMax, optionalScoringPolicy, optionalBestCount: optionalScoringPolicy === 'BEST_N' ? optionalBestCount : null, optionalBonusMax: optionalScoringPolicy === 'NONE' ? 0 : optionalBonusMax, challengeScoringPolicy, challengeBonusMax: challengeScoringPolicy === 'NONE' ? 0 : challengeBonusMax, latePolicy, latePenaltyPercent: latePolicy === 'ALLOW_WITH_PENALTY' ? latePenaltyPercent : null, correctionPolicy, solutionReleasePolicy },
      roster: started ? undefined : { userIds: [...rosterDraft] },
      problems: problemRows(),
    })
    setSaving(false)
    if (!result.ok) return toast.error(result.error.userMessage)
    if (!result.data) return toast.error('保存失败，请刷新后重试')
    onSaved(result.data); toast.success('作业已保存')
  }

  return <FormDialog isOpen={isOpen} onClose={onClose} onSubmit={() => void save()} title="编辑作业" description={started ? '已开始的作业只允许修改不影响历史成绩的内容。' : '一次保存作业基本信息、时间、规则、名单和题目设置。'} size="xl" submitText="保存修改" loading={saving} dirty={dirty} submitDisabled={problemBlocked}>
    <div className={styles.stack}>
      {started && <div className={styles.readOnlyNotice} role="status"><strong>作业已开始</strong><span>名称、说明、学习目标、题目别名和题目清单仍可调整；评分规则、学生名单和已有题目的完成条件已锁定。</span></div>}
      <Section title="基本信息"><div className={styles.settingsGrid}><FormField label="作业名称" required><Input value={title} onChange={event => setTitle(event.target.value)} /></FormField><div className={styles.full}><FormField label="作业说明"><Textarea rows={3} value={description} onChange={event => setDescription(event.target.value)} /></FormField></div><div className={styles.full}><FormField label="学习目标"><Textarea rows={3} value={learningObjectives} onChange={event => setLearningObjectives(event.target.value)} /></FormField></div></div></Section>
      <Section title="时间安排"><div className={styles.settingsGrid}><p className={styles.full}>{localDateTimeZoneLabel()}</p><FormField label="发布时间"><Input type="datetime-local" value={publishAt} disabled={started} onChange={event => setPublishAt(event.target.value)} /></FormField><FormField label="开放时间"><Input type="datetime-local" value={openAt} disabled={started} onChange={event => setOpenAt(event.target.value)} /></FormField><FormField label="截止时间"><Input type="datetime-local" value={dueAt} min={started ? toLocalInput(assignment.dueAt) : undefined} onChange={event => setDueAt(event.target.value)} /></FormField><FormField label="关闭时间"><Input type="datetime-local" value={closeAt} min={started ? toLocalInput(assignment.closeAt) : undefined} onChange={event => setCloseAt(event.target.value)} /></FormField><FormField label="订正截止时间"><Input type="datetime-local" value={correctionDueAt} min={started && assignment.correctionDueAt ? toLocalInput(assignment.correctionDueAt) : undefined} onChange={event => setCorrectionDueAt(event.target.value)} /></FormField></div>{locked('开放时间和发布时间')}</Section>
      <Section title="作业规则"><div className={styles.settingsGrid}><FormField label="名单模式"><Select value={rosterMode} disabled={started} onChange={event => setRosterMode(event.target.value as Assignment['rosterMode'])}><option value="SNAPSHOT">手动选择学生</option><option value="DYNAMIC">发布时自动选择</option></Select></FormField><FormField label="评分策略"><Select value={gradingPolicy} disabled={started} onChange={event => setGradingPolicy(event.target.value)}><option value="BEST_BEFORE_DUE">截止前最好成绩</option><option value="BEST">全部提交最好成绩</option><option value="LATEST">最后一次成绩</option><option value="FIRST_TARGET_MET">首次达标成绩</option></Select></FormField><FormField label="基础成绩满分"><Input type="number" value={baseScoreMax} disabled={started} onChange={event => setBaseScoreMax(Number(event.target.value))} /></FormField><FormField label="选做题计分"><Select value={optionalScoringPolicy} disabled={started} onChange={event => setOptionalScoringPolicy(event.target.value as Assignment['optionalScoringPolicy'])}><option value="NONE">不计入成绩</option><option value="BONUS">按权重加分</option><option value="BEST_N">取最高 N 题</option></Select></FormField>{optionalScoringPolicy === 'BEST_N' && <FormField label="选做题数量"><Input type="number" value={optionalBestCount} disabled={started} onChange={event => setOptionalBestCount(Number(event.target.value))} /></FormField>}<FormField label="迟交策略"><Select value={latePolicy} disabled={started} onChange={event => setLatePolicy(event.target.value)}><option value="DISALLOW">不允许迟交</option><option value="ALLOW_MARK_LATE">允许并标记迟交</option><option value="ALLOW_NO_PENALTY">允许且不扣分</option><option value="ALLOW_WITH_PENALTY">允许并按比例扣分</option></Select></FormField>{latePolicy === 'ALLOW_WITH_PENALTY' && <FormField label="迟交扣分比例"><Input type="number" value={latePenaltyPercent} disabled={started} onChange={event => setLatePenaltyPercent(Number(event.target.value))} /></FormField>}<FormField label="订正策略"><Select value={correctionPolicy} disabled={started} onChange={event => setCorrectionPolicy(event.target.value)}><option value="NONE">不自动要求订正</option><option value="BELOW_TARGET">未达目标分需订正</option><option value="NON_AC">未 AC 需订正</option><option value="TEACHER_ASSIGNED">仅教师指定</option></Select></FormField><FormField label="题解开放"><Select value={solutionReleasePolicy} disabled={started} onChange={event => setSolutionReleasePolicy(event.target.value)}><option value="NEVER">不开放</option><option value="AFTER_DUE">截止后</option><option value="AFTER_CLOSE">关闭后</option><option value="AFTER_RELEASE">发布成绩后</option></Select></FormField></div>{locked('评分、迟交、订正和题解规则')}</Section>
      <Section title="学生范围" description={started ? '作业开始后不再替换学生名单。' : '名单与作业一起保存。'}>{rosterMode === 'DYNAMIC' ? <p className={styles.muted}>发布时自动选择当前学校或团队中的有效学生。</p> : started ? <p>当前名单共 {rosterDraft.size} 名学生。</p> : <StudentPicker organizationId={organizationId} selectedIds={[...rosterDraft]} onChange={ids => setRosterDraft(new Set(ids))} />}</Section>
      <Section title="题目设置" description="题号按作业顺序显示；别名只属于本作业，不修改题库原题。"><ProblemListEditor references={references} onReplace={replaceProblems} dataRequirement="stable" aliasLabel="别名" onBlockingChange={setProblemBlocked} renderRowActions={(reference) => { const item = problemDraft.find(row => String(row.Problem.id) === reference.problem.id); if (!item) return null; const disabled = started && !String(item.id).startsWith('draft-'); return <div className={styles.problemInlineControls}><Select aria-label={`${item.Problem.title} 类别`} disabled={disabled} value={item.category} onChange={event => setProblemDraft(current => current.map(row => row.id === item.id ? { ...row, category: event.target.value as AssignmentProblem['category'], required: event.target.value === 'REQUIRED' } : row))}><option value="REQUIRED">必做</option><option value="OPTIONAL">选做</option><option value="CHALLENGE">挑战</option></Select><details className={styles.problemSettings}><summary>设置</summary><div className={styles.problemControls}><FormField label="满分"><Input type="number" disabled={disabled} value={item.maxScore} onChange={event => setProblemDraft(current => current.map(row => row.id === item.id ? { ...row, maxScore: Number(event.target.value), targetScore: Math.min(row.targetScore, Number(event.target.value)) } : row))} /></FormField><FormField label="达标分"><Input type="number" disabled={disabled} value={item.targetScore} onChange={event => setProblemDraft(current => current.map(row => row.id === item.id ? { ...row, targetScore: Number(event.target.value) } : row))} /></FormField><FormField label="权重"><Input type="number" disabled={disabled} value={item.weight} onChange={event => setProblemDraft(current => current.map(row => row.id === item.id ? { ...row, weight: Number(event.target.value) } : row))} /></FormField><FormField label="完成条件"><Select disabled={disabled} value={item.completionPolicy} onChange={event => setProblemDraft(current => current.map(row => row.id === item.id ? { ...row, completionPolicy: event.target.value as AssignmentProblem['completionPolicy'] } : row))}><option value="AC">必须 AC</option><option value="TARGET_SCORE">达到目标分</option><option value="ATTEMPT">有提交即可</option><option value="MANUAL">教师确认</option></Select></FormField></div></details></div> }} /></Section>
    </div>
  </FormDialog>
}
