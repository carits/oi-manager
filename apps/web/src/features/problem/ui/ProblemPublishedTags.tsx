'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { listProblemTags } from '../api/problemTagsApi'
import { tagDimensionLabel, tagRoleLabel } from '../model/problemTagPresentation'
import type { TagAssignment } from './ProblemTagEvaluations'
import styles from './ProblemTagPanel.module.css'
import { ProblemTagProposalForm } from './ProblemTagProposalForm'
import { ProblemDifficultyPanel } from './ProblemDifficultyPanel'

export function ProblemPublishedTags({ problemId }: { problemId: string }) {
  const [rows, setRows] = useState<TagAssignment[] | null>(null)
  const [error, setError] = useState(false)
  const [canPropose, setCanPropose] = useState(false)
  const [mine, setMine] = useState<TagAssignment[]>([])
  const generation = useRef(0)
  const invalidateGeneration = useCallback(() => { generation.current++ }, [])
  const load = useCallback(async () => {
    const request = ++generation.current
    setError(false)
    try {
      const result = await listProblemTags(problemId)
      if (request === generation.current) {
        setRows(result.assignments.filter(row => row.status === 'APPROVED'))
        setCanPropose(result.canPropose === true)
        setMine(result.myProposals || [])
      }
    } catch { if (request === generation.current) setError(true) }
  }, [problemId])
  useEffect(() => { setRows(null); setCanPropose(false); setMine([]); void load(); return invalidateGeneration }, [load, invalidateGeneration])
  return <section className={styles.panel} aria-label="题目标签"><h3>题目标签</h3>
    <ProblemDifficultyPanel key={problemId} problemId={problemId} />
    {error ? <div role="alert"><p className={styles.error}>题目标签暂时无法读取</p><Button variant="ghost" onClick={() => void load()}>重试读取标签</Button></div> : rows === null ? <p role="status" className={styles.muted}>正在读取题目标签…</p> : !rows.length ? <p className={styles.muted}>暂无已审核标签</p> : <div className={styles.list}>{rows.map(row => <div key={row.id} className={styles.row}><strong>{row.Tag?.name || '标签'}</strong><p className={styles.muted}>{tagDimensionLabel(row.Tag?.dimension || '')} · {tagRoleLabel(row.role)}</p></div>)}</div>}
    {canPropose && !error && <><section><h4>我的标签候选</h4>{mine.map(row => <p key={row.id}>{row.Tag?.name || '标签'} · {row.status === 'REJECTED' ? '已拒绝，可修订后重新提交' : '待审核'}</p>)}{!mine.length && <p className={styles.muted}>暂无待处理候选</p>}</section><ProblemTagProposalForm key={problemId} problemId={problemId} assignments={mine} onSubmitted={() => void load()} /></>}
  </section>
}
