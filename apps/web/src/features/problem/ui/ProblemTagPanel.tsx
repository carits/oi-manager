'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Select, Textarea } from '@/components/ui/FormControls'
import { useToast } from '@/components/ui/Toast'
import { listProblemTagDictionary, listProblemTags, proposeProblemTag } from '../api/problemTagsApi'
import styles from './ProblemTagPanel.module.css'

type TagOption = { id: number; code: string; dimension: string; name: string }
type Assignment = { id: number; status: string; role: string; evidence: Record<string, unknown>; Tag?: TagOption }
const dimensions = ['K', 'S', 'T', 'P', 'Q', 'L'] as const

export function ProblemTagPanel({ problemId, active = true }: { problemId: string; active?: boolean }) {
  const toast = useToast()
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [options, setOptions] = useState<TagOption[]>([])
  const [tagId, setTagId] = useState('')
  const [role, setRole] = useState('PRIMARY')
  const [evidence, setEvidence] = useState('{"statement":"\u8bf7\u586b\u5199\u9898\u9762\u6216\u9898\u89e3\u8bc1\u636e"}')
  const [message, setMessage] = useState('')
  const load = useCallback(async () => {
    if (!problemId) return
    try {
      const [current, dictionary] = await Promise.all([listProblemTags(problemId), listProblemTagDictionary()])
      setAssignments(current.assignments as Assignment[])
      setOptions(dictionary.items as TagOption[])
      setMessage('')
    } catch {
      setMessage('\u6807\u7b7e\u6682\u65f6\u65e0\u6cd5\u52a0\u8f7d\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5')
    }
  }, [problemId])
  useEffect(() => { if (active) void load() }, [active, load])
  const submit = async () => {
    if (!tagId) { setMessage('\u8bf7\u9009\u62e9\u6807\u7b7e'); return }
    let parsed: Record<string, unknown>
    try { parsed = JSON.parse(evidence) as Record<string, unknown> } catch { setMessage('\u8bc1\u636e\u5fc5\u987b\u662f JSON \u5bf9\u8c61'); return }
    try {
      await proposeProblemTag(problemId, { tagId: Number(tagId), role: role as 'PRIMARY' | 'SECONDARY' | 'REQUIRED' | 'ALTERNATIVE' | 'OPTIONAL', source: 'MANUAL', evidence: parsed })
      toast.success('\u6807\u7b7e\u5019\u9009\u5df2\u63d0\u4ea4\uff0c\u7b49\u5f85\u5ba1\u6838')
      setMessage('')
      await load()
    } catch { setMessage('\u6807\u7b7e\u5019\u9009\u63d0\u4ea4\u5931\u8d25\uff0c\u8bf7\u68c0\u67e5\u6743\u9650\u548c\u8bc1\u636e') }
  }
  return <section className={styles.panel} aria-label="\u6807\u7b7e\u4e0e\u8bc4\u4ef7">
    <div className={styles.header}><div><h3>\u6807\u7b7e\u4e0e\u8bc4\u4ef7</h3><p>\u6807\u7b7e\u5ba1\u6838\u53ea\u8bb0\u5f55\u8bed\u4e49\u8bc1\u636e\uff0c\u4e0d\u53c2\u4e0e\u96be\u5ea6\u3001\u6392\u540d\u6216\u8bc4\u6d4b\u6210\u7ee9\u3002</p></div><Button variant="ghost" onClick={() => void load()}>\u5237\u65b0</Button></div>
    {message && <p className={styles.error} role="alert">{message}</p>}
    <div className={styles.list}>
      {assignments.map(assignment => <div className={styles.row} key={assignment.id}><strong>{assignment.Tag?.name || '\u6807\u7b7e'}</strong><span>{assignment.Tag?.dimension || '-'} \u00b7 {assignment.status} \u00b7 {assignment.role}</span></div>)}
      {!assignments.length && <p className={styles.muted}>\u6682\u65e0\u5df2\u5ba1\u6838\u6216\u5f85\u5904\u7406\u6807\u7b7e\u3002</p>}
    </div>
    <div className={styles.form}>
      <h4>\u63d0\u4ea4\u6807\u7b7e\u5019\u9009</h4>
      <Select aria-label="\u9009\u62e9\u6807\u7b7e" value={tagId} onChange={event => setTagId(event.target.value)}>
        <option value="">\u9009\u62e9\u6807\u7b7e</option>
        {dimensions.map(dimension => <optgroup key={dimension} label={dimension}>{options.filter(item => item.dimension === dimension).map(item => <option key={item.id} value={item.id}>{item.code} \u00b7 {item.name}</option>)}</optgroup>)}
      </Select>
      <Select aria-label="\u6807\u7b7e\u4f5c\u7528" value={role} onChange={event => setRole(event.target.value)}><option value="PRIMARY">\u4e3b\u8981</option><option value="SECONDARY">\u6b21\u8981</option><option value="REQUIRED">\u5fc5\u9700\u77e5\u8bc6</option><option value="ALTERNATIVE">\u66ff\u4ee3\u89e3\u6cd5</option><option value="OPTIONAL">\u53ef\u9009</option></Select>
      <Textarea aria-label="\u6807\u7b7e\u8bc1\u636e JSON" value={evidence} onChange={event => setEvidence(event.target.value)} rows={4} />
      <Button variant="primary" onClick={() => void submit()}>\u63d0\u4ea4\u5019\u9009</Button>
    </div>
  </section>
}
