'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { Input, Select } from '@/components/ui/FormControls'
import { ProblemListEditor, ProblemReferenceSelector, type SelectedProblemReference } from '@/features/problem-selection'
import { useToast } from '@/components/ui/Toast'
import { replaceAssignmentProblems } from '@/features/assignment/api/assignmentApi'
import type { Assignment, AssignmentProblem } from '../model/types'
import styles from './Assignment.module.css'

export function ActiveAssignmentProblemEditor({ assignment, onSaved }: { assignment: Assignment; onSaved: (next: Assignment) => void }) {
  const toast = useToast()
  const [draft, setDraft] = useState(assignment.Problems)
  const [blocked, setBlocked] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => setDraft(assignment.Problems), [assignment.id, assignment.statusRevision, assignment.Problems])

  const rows = (items: AssignmentProblem[]) => items.map(item => ({
    id: item.id,
    problemId: item.problemId,
    category: item.category,
    required: item.required,
    maxScore: item.maxScore,
    targetScore: item.targetScore,
    weight: item.weight,
    completionPolicy: item.completionPolicy,
  }))

  const replace = (references: SelectedProblemReference[]) => {
    const existing = new Map(draft.map(item => [String(item.problemId), item]))
    const next = references.flatMap(reference => {
      const current = existing.get(reference.problem.id)
      if (current) return [current]
      if (!reference.problem.stableData) return []
      return [{
        id: `draft-${reference.problem.id}`,
        problemId: Number(reference.problem.id),
        orderIndex: 0,
        category: 'REQUIRED' as const,
        required: true,
        maxScore: 100,
        judgeMaxScore: 100,
        targetScore: 100,
        weight: 100,
        completionPolicy: reference.problem.stableData.mode === 'acm' ? 'AC' as const : 'TARGET_SCORE' as const,
        titleSnapshot: reference.problem.title,
        statementsSnapshot: [],
        Problem: {
          id: Number(reference.problem.id),
          platform: reference.problem.platform,
          problemId: reference.problem.problemId,
          title: reference.problem.title,
          difficulty: reference.problem.difficulty,
          allowedLanguages: null,
        },
      }]
    }).map((item, orderIndex) => ({ ...item, orderIndex }))
    setDraft(next)
    return { acceptedIds: references.map(reference => reference.problem.id) }
  }

  const addReferences = (references: SelectedProblemReference[]) => {
    const existing = new Set(draft.map(item => String(item.problemId)))
    const additions = references.filter(reference => !existing.has(reference.problem.id) && reference.problem.stableData).map((reference, offset) => ({
      id: `draft-${reference.problem.id}-${Date.now()}-${offset}`,
      problemId: Number(reference.problem.id),
      orderIndex: draft.length + offset,
      category: 'REQUIRED' as const,
      required: true,
      maxScore: 100,
      judgeMaxScore: 100,
      targetScore: 100,
      weight: 100,
      completionPolicy: reference.problem.stableData?.mode === 'acm' ? 'AC' as const : 'TARGET_SCORE' as const,
      titleSnapshot: reference.problem.title,
      statementsSnapshot: [],
      Problem: {
        id: Number(reference.problem.id),
        platform: reference.problem.platform,
        problemId: reference.problem.problemId,
        title: reference.problem.title,
        difficulty: reference.problem.difficulty,
        allowedLanguages: null,
      },
    }))
    if (additions.length) setDraft(current => [...current, ...additions])
    return { acceptedIds: additions.map(item => String(item.problemId)), rejected: references.filter(reference => !additions.some(item => String(item.problemId) === reference.problem.id)).map(reference => ({ id: reference.problem.id, message: existing.has(reference.problem.id) ? '该题已在当前作业中' : '该题暂无正式评测数据' })) }
  }

  const save = async () => {
    if (blocked) return toast.warning('请先修正题目输入')
    if (!draft.length) return toast.warning('作业至少需要保留一道题目')
    setSaving(true)
    const result = await replaceAssignmentProblems<Assignment>(String(assignment.id), {
      expectedRevision: assignment.statusRevision,
      problems: rows(draft),
    })
    setSaving(false)
    if (!result.ok) return toast.error(result.error.userMessage)
    toast.success('题目列表已更新，历史提交仍然保留')
    onSaved(result.data)
  }

  return <div className={styles.stack} data-testid="active-assignment-problem-editor">
    <ProblemReferenceSelector
      label="从题库或题单添加"
      existingProblemIds={draft.map(item => String(item.problemId))}
      dataRequirement="stable"
      allowTextEdit={false}
      onAdd={async (references) => addReferences(references)}
    />
    <ProblemListEditor
      references={draft.map(item => ({ problem: {
        id: String(item.Problem.id), platform: item.Problem.platform, problemId: item.Problem.problemId,
        title: item.Problem.title, difficulty: item.Problem.difficulty,
      } }))}
      onReplace={replace}
      dataRequirement="stable"
      aliasLabel={null}
      onBlockingChange={setBlocked}
      renderTrailing={reference => {
        const item = draft.find(problem => String(problem.Problem.id) === reference.problem.id)
        if (!item) return null
        return <div className={styles.problemInlineControls}>
          <Select aria-label={`${item.Problem.title} 类别`} value={item.category} onChange={event => setDraft(current => current.map(row => row.id === item.id ? { ...row, category: event.target.value as AssignmentProblem['category'], required: event.target.value === 'REQUIRED' } : row))}>
            <option value="REQUIRED">必做</option><option value="OPTIONAL">选做</option><option value="CHALLENGE">挑战</option>
          </Select>
          <details className={styles.problemSettings}>
            <summary>设置</summary>
            <div className={styles.problemControls}>
              <FormField label="作业满分"><Input type="number" min={1} max={1000} value={item.maxScore} onChange={event => setDraft(current => current.map(row => row.id === item.id ? { ...row, maxScore: Number(event.target.value), targetScore: Math.min(row.targetScore, Number(event.target.value)) } : row))} /></FormField>
              <FormField label="达标分"><Input type="number" min={0} max={item.maxScore} value={item.targetScore} onChange={event => setDraft(current => current.map(row => row.id === item.id ? { ...row, targetScore: Number(event.target.value) } : row))} /></FormField>
              <FormField label="权重"><Input type="number" min={1} max={10000} value={item.weight} onChange={event => setDraft(current => current.map(row => row.id === item.id ? { ...row, weight: Number(event.target.value) } : row))} /></FormField>
              <FormField label="完成条件"><Select value={item.completionPolicy} onChange={event => setDraft(current => current.map(row => row.id === item.id ? { ...row, completionPolicy: event.target.value as AssignmentProblem['completionPolicy'] } : row))}><option value="AC">必须 AC</option><option value="TARGET_SCORE">达到目标分</option><option value="ATTEMPT">有提交即可</option><option value="MANUAL">教师确认</option></Select></FormField>
            </div>
          </details>
        </div>
      }}
      emptyText="点击“添加一道题目”开始编辑"
    />
    <div className={styles.stack}><Button variant="secondary" loading={saving} disabled={saving || blocked} onClick={() => void save()}>保存题目列表</Button><span className={styles.muted}>删除只移出当前作业，历史提交和评测记录会保留。</span></div>
  </div>
}
