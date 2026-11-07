'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { ProblemListEditor, type SelectedProblemReference } from '@/features/problem-selection'
import { useToast } from '@/components/ui/Toast'
import { replaceAssignmentProblems } from '@/features/assignment/api/assignmentApi'
import type { Assignment, AssignmentProblem } from '../model/types'
import styles from './Assignment.module.css'

export function ActiveAssignmentProblemEditor({ assignment, onSaved }: { assignment: Assignment; onSaved: (next: Assignment) => void }) {
  const toast = useToast()
  const normalizeProblem = (item: AssignmentProblem): AssignmentProblem => ({ ...item, category: 'REQUIRED', required: true })
  const [draft, setDraft] = useState(() => assignment.Problems.map(normalizeProblem))
  const [blocked, setBlocked] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => setDraft(assignment.Problems.map(normalizeProblem)), [assignment.id, assignment.statusRevision, assignment.Problems])

  const rows = (items: AssignmentProblem[]) => items.map(item => ({
    id: item.id,
    problemId: item.problemId,
    category: 'REQUIRED',
    required: true,
    maxScore: item.maxScore,
    targetScore: item.targetScore,
    weight: item.weight,
    completionPolicy: item.completionPolicy,
  }))

  const replace = (references: SelectedProblemReference[]) => {
    const existing = new Map(draft.map(item => [String(item.problemId), item]))
    const next = references.flatMap(reference => {
      const current = existing.get(reference.problem.id)
      if (current) return [normalizeProblem(current)]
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
    <ProblemListEditor
      references={draft.map(item => ({ problem: {
        id: String(item.Problem.id), platform: item.Problem.platform, problemId: item.Problem.problemId,
        title: item.Problem.title, difficulty: item.Problem.difficulty,
      } }))}
      onReplace={replace}
      showBatchEdit={false}
      dataRequirement="stable"
      aliasLabel={null}
      onBlockingChange={setBlocked}
      emptyText="点击“添加一道题目”开始编辑"
    />
    <div className={styles.stack}><Button variant="secondary" loading={saving} disabled={saving || blocked} onClick={() => void save()}>保存题目列表</Button><span className={styles.muted}>删除只移出当前作业，历史提交和评测记录会保留。</span></div>
  </div>
}
