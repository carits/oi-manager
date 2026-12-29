
'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { Section } from '@/components/ui/Section'
import { FormDialog } from '@/components/ui/Dialogs'
import { Button } from '@/components/ui/Button'
import { StudentPicker } from '@/features/organization-account'
import { ProblemListEditor, type SelectedProblemReference } from '@/features/problem-selection'
import { useToast } from '@/components/ui/Toast'
import { localDateTimeToIso, toLocalDateTimeInput as toLocalInput } from '@/lib/localDateTime'
import { updateAssignmentEditor } from '@/features/assignment/api/assignmentApi'
import { assignmentRosterUserIds, type Assignment, type AssignmentProblem } from '../model/types'
import styles from './Assignment.module.css'

interface AssignmentEditorModalProps {
  isOpen: boolean
  assignment: Assignment
  organizationId: string
  onSaved: (assignment: Assignment) => void
  onClose: () => void
  onDirtyChange?: (dirty: boolean) => void
}

export function AssignmentEditorPanel({ isOpen, assignment, organizationId, onSaved, onClose, onDirtyChange }: AssignmentEditorModalProps) {
  const toast = useToast()
  const [saving, setSaving] = useState<'save' | false>(false)
  const saveInFlight = useRef(false)
  const [title, setTitle] = useState(assignment.title)
  const [description, setDescription] = useState(assignment.description || '')
  const [deadlineAt, setDeadlineAt] = useState(toLocalInput(assignment.deadlineAt))
  const [problemIdVisible, setProblemIdVisible] = useState(assignment.problemIdVisible)
  const [solutionReleasePolicy, setSolutionReleasePolicy] = useState(assignment.solutionReleasePolicy)
  const [includeAdminInRanking, setIncludeAdminInRanking] = useState(assignment.includeAdminInRanking)
  const [problemDraft, setProblemDraft] = useState<AssignmentProblem[]>(assignment.Problems)
  const [rosterDraft, setRosterDraft] = useState(() => new Set(assignmentRosterUserIds(assignment.Recipients)))
  const [problemBlocked, setProblemBlocked] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setTitle(assignment.title)
    setDescription(assignment.description || '')
    setDeadlineAt(toLocalInput(assignment.deadlineAt))
    setProblemIdVisible(assignment.problemIdVisible)
    setSolutionReleasePolicy(assignment.solutionReleasePolicy)
    setIncludeAdminInRanking(assignment.includeAdminInRanking)
    setProblemDraft(assignment.Problems)
    setRosterDraft(new Set(assignmentRosterUserIds(assignment.Recipients)))
  }, [assignment, isOpen])

  const references = useMemo<SelectedProblemReference[]>(() => problemDraft.map(item => ({
    problem: { id: String(item.Problem.id), platform: item.Problem.platform, problemId: item.Problem.problemId, title: item.Problem.title, difficulty: item.Problem.difficulty },
    alias: item.alias || undefined,
  })), [problemDraft])

  const problemRows = () => problemDraft.map(item => ({
    id: String(item.id).startsWith('draft-') ? undefined : item.id,
    problemId: item.problemId,
    alias: item.alias || null,
    category: item.category,
    required: item.required,
    maxScore: item.maxScore,
    targetScore: item.targetScore,
    weight: item.weight,
    completionPolicy: item.completionPolicy,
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
    if (rejected.length) toast.error(rejected.map(item => item.message).join('；'))
    return { acceptedIds: next.filter(item => !rejected.some(row => row.id === item.problem.id)).map(item => item.problem.id), rejected }
  }

  const dirty = problemBlocked || title !== assignment.title
    || description !== (assignment.description || '')
    || deadlineAt !== toLocalInput(assignment.deadlineAt)
    || problemIdVisible !== assignment.problemIdVisible
    || solutionReleasePolicy !== assignment.solutionReleasePolicy
    || includeAdminInRanking !== assignment.includeAdminInRanking
    || JSON.stringify([...rosterDraft].sort()) !== JSON.stringify(assignmentRosterUserIds(assignment.Recipients).sort())
    || JSON.stringify(problemRows()) !== JSON.stringify(assignment.Problems.map(item => ({ id: item.id, problemId: item.problemId, alias: item.alias || null, category: item.category, required: item.required, maxScore: item.maxScore, targetScore: item.targetScore, weight: item.weight, completionPolicy: item.completionPolicy })))

  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])

  const save = async (): Promise<Assignment | null> => {
    if (saveInFlight.current) return null
    if (problemBlocked) { toast.error('请先修正题目列表中的无效项'); return null }
    if (!title.trim()) { toast.error('请填写作业名称'); return null }
    saveInFlight.current = true
    setSaving('save')
    try {
      const result = await updateAssignmentEditor<Assignment>(String(assignment.id), {
        expectedRevision: assignment.statusRevision,
        basic: { title, description, problemIdVisible, solutionReleasePolicy, includeAdminInRanking },
        schedule: { deadlineAt: deadlineAt ? localDateTimeToIso(deadlineAt) : null },
        roster: { userIds: [...rosterDraft] },
        problems: problemRows(),
      })
      if (!result.ok || !result.data) {
        toast.error(result.ok ? '保存失败，请刷新后重试' : result.error.code === 'ASSIGNMENT_STALE' ? '作业已被更新，请关闭编辑后刷新再保存' : result.error.userMessage || '保存失败，请重试')
        return null
      }
      onSaved(result.data)
      return result.data
    } finally {
      saveInFlight.current = false
      setSaving(false)
    }
  }

  if (!isOpen) return null

  return <FormDialog
    isOpen={isOpen}
    onClose={onClose}
    onSubmit={() => void save()}
    title="编辑作业"
    size="wide"
    className={styles.assignmentEditorDialog}
    submitText="保存修改"
    loading={Boolean(saving)}
    dirty={dirty}
    submitDisabled={problemBlocked || !title.trim()}
    footer={requestClose => <><Button variant="secondary" onClick={requestClose} disabled={Boolean(saving)}>取消</Button><Button variant="secondary" onClick={() => void save()} loading={saving === 'save'} disabled={problemBlocked || !title.trim()}>保存</Button></>}
  >
    <div className={styles.stack}>
      <Section title="基本信息"><div className={styles.settingsGrid}><FormField label="作业名称" required><Input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} /></FormField><div className={styles.full}><FormField label="说明（选填）"><Textarea rows={3} value={description} onChange={event => setDescription(event.target.value)} maxLength={10000} /></FormField></div></div></Section>
      <Section title="时间安排"><FormField label="截止时间" hint="留空表示不限时；截止后仍可继续提交"><Input type="datetime-local" value={deadlineAt} onChange={event => setDeadlineAt(event.target.value)} /></FormField></Section>
      <Section title="可见性"><div className={styles.settingsGrid}><FormField label="题目来源显示"><Select value={problemIdVisible ? 'always' : 'after'} onChange={event => setProblemIdVisible(event.target.value === 'always')}><option value="always">始终显示</option><option value="after">作业结束后显示</option></Select></FormField><FormField label="题解显示"><Select value={solutionReleasePolicy} onChange={event => setSolutionReleasePolicy(event.target.value as Assignment['solutionReleasePolicy'])}><option value="NEVER">不开放</option><option value="AFTER_DUE">截止后显示</option><option value="AFTER_CLOSE">关闭后显示</option><option value="AFTER_RELEASE">发布后显示</option><option value="ALWAYS">始终显示</option></Select></FormField><label className={styles.field}><span>管理员排名</span><span><Input type="checkbox" checked={includeAdminInRanking} onChange={event => setIncludeAdminInRanking(event.target.checked)} /> 包含管理员</span></label></div></Section>
      <Section title="学生范围"><StudentPicker compact organizationId={organizationId} selectedIds={[...rosterDraft]} onChange={ids => setRosterDraft(new Set(ids))} /></Section>
      <Section title="题目"><ProblemListEditor references={references} onReplace={replaceProblems} dataRequirement="stable" aliasLabel="别名" onBlockingChange={setProblemBlocked} renderRowActions={(_reference, index) => <span className={styles.problemInlineControls}><Select aria-label={`第 ${index + 1} 题完成要求`} value={problemDraft[index]?.required === false ? 'OPTIONAL' : 'REQUIRED'} onChange={event => setProblemDraft(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, required: event.target.value === 'REQUIRED', category: event.target.value === 'REQUIRED' ? 'REQUIRED' : 'OPTIONAL' } : item))}><option value="REQUIRED">必做</option><option value="OPTIONAL">选做</option></Select><Select aria-label={`第 ${index + 1} 题目标`} value={problemDraft[index]?.completionPolicy === 'AC' ? 'AC' : 'SCORE'} onChange={event => setProblemDraft(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, completionPolicy: event.target.value === 'AC' ? 'AC' : 'TARGET_SCORE', targetScore: event.target.value === 'AC' ? item.maxScore : Math.min(item.targetScore || item.maxScore, item.maxScore) } : item))}><option value="AC">AC</option><option value="SCORE">达到分数</option></Select>{problemDraft[index]?.completionPolicy !== 'AC' && <Input aria-label={`第 ${index + 1} 题目标分`} type="number" min={1} max={problemDraft[index]?.maxScore || 100} value={problemDraft[index]?.targetScore || 1} onChange={event => setProblemDraft(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, targetScore: Math.max(1, Math.min(item.maxScore, Number(event.target.value) || 1)) } : item))} />}</span>} /></Section>
    </div>
  </FormDialog>
}

export const AssignmentEditorModal = AssignmentEditorPanel
