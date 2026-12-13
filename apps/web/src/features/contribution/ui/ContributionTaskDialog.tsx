'use client'

import { useEffect, useState } from 'react'
import type { ContributionTaskDetail } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { DetailDialog } from '@/components/ui/Dialogs'
import { ApiError } from '@/lib/apiClient'
import { getLanguageLabel } from '@/lib/judge-constants'
import { getMyContributionTask } from '../api/contributionApi'
import { contributionTaskStatus, contributionDataStatus, contributionTaskOngoing, contributionTaskReference, failureStageLabels, recognitionStatusLabels, rewardStatusLabels, taskStatusCounts, technicalStatusLabels } from './contribution-task-display'
import styles from './ContributionPage.module.css'

type TaskSelection = { id: string; kind: ContributionTaskDetail['task']['kind'] }

export function ContributionTaskDialog({ selected, onClose }: { selected: TaskSelection | null; onClose: () => void }) {
  const [detail, setDetail] = useState<ContributionTaskDetail | null>(null)
  const [error, setError] = useState(''), [loading, setLoading] = useState(false), [reload, setReload] = useState(0)
  const id = selected?.id, kind = selected?.kind
  useEffect(() => {
    setDetail(null); setError(''); setLoading(Boolean(id))
    if (!id || !kind) return
    let live = true, failures = 0, polls = 0, timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      try {
        const next = await getMyContributionTask(kind, id)
        if (!live) return
        setDetail(next); setLoading(false); setError(''); failures = 0
        if (contributionTaskOngoing(next.task)) {
          if (++polls < 120) timer = setTimeout(refresh, 5000)
          else setError('进度自动更新已暂停，点击「刷新状态」可继续查看。')
        }
      } catch (cause) {
        if (!live) return
        setLoading(false); setError('任务详情加载失败，请稍后重试。')
        if (!(cause instanceof ApiError && [401, 403, 404].includes(cause.status)) && ++failures <= 3) timer = setTimeout(refresh, failures * 5000)
      }
    }
    void refresh()
    return () => { live = false; clearTimeout(timer) }
  }, [id, kind, reload])

  // 切换任务的这一帧不能先展示上一任务的内容。
  const current = detail && detail.task.id === id && detail.task.kind === kind ? detail : null
  return <DetailDialog isOpen={Boolean(selected)} onClose={onClose} title={current ? `贡献任务 ${contributionTaskReference(current.task)}` : '贡献任务详情'}>
    {loading && <p>正在读取本任务…</p>}
    {error && <p role="alert">{error}</p>}
    <Button variant="outline" disabled={loading} onClick={() => setReload(value => value + 1)}>刷新状态</Button>
    {current && <>
      <p>{new Date(current.task.createdAt).toLocaleString('zh-CN')} · 贡献归属：{current.task.organizationName || '个人'}</p>
      <section className={styles.taskPreview} aria-label="本人提交内容">
        {current.inputData !== null && <details><summary>提交的输入（预览）</summary><pre>{current.inputData}</pre></details>}
        {current.generatorSource !== null && <details><summary>提交的生成程序 · {getLanguageLabel(current.generatorLanguage)}</summary><pre>{current.generatorSource}</pre></details>}
        {current.hackSource !== null && <details><summary>提交的反例程序 · {getLanguageLabel(current.hackLanguage)}</summary><pre>{current.hackSource}</pre></details>}
        {current.programSource != null && <details><summary>本人提交的程序 · {getLanguageLabel(current.programLanguage)}</summary><pre>{current.programSource}</pre></details>}
        {current.cases.map((item, index) => <details key={index}><summary>{item.name} · {technicalStatusLabels[item.status] || '状态待确认'}</summary>{item.input !== null && <><h4>生成输入（预览）</h4><pre>{item.input}</pre></>}{item.output !== null && <><h4>生成答案（预览）</h4><pre>{item.output}</pre></>}</details>)}
      </section>
      <h3>技术检查</h3>
      {current.task.checks.length ? current.task.checks.map((check, index) => <p key={index}>{check.name}：{technicalStatusLabels[check.status] || '状态待确认'}{check.failureStage ? ` · ${failureStageLabels[check.failureStage] || '需核对输入与评测程序'}` : ''}</p>) : <p>{technicalStatusLabels[current.task.technicalStatus] || '状态待确认'}</p>}
      <h3>{current.task.program ? '程序审核与启用' : '数据采用'}</h3><p>{current.task.program ? contributionTaskStatus(current.task) : contributionDataStatus(current.task.data)}</p>{current.task.program?.everActivated && !current.task.program.currentlyActive && <p>曾经启用，当前未使用</p>}
      <h3>贡献认可</h3>
      <p>
        {current.task.recognition.length
          ? current.task.recognition
              .map(item => `${recognitionStatusLabels[item.status] || '状态待确认'}${typeof item.score === 'number' ? `（+${item.score} 贡献值）` : ''}`)
              .join('；')
          : '待数据正式采用至正式评测集后自动结算'}
      </p>
      {current.task.rewards.length > 0 && (
        <>
          <h3>历史账本奖励</h3>
          {current.task.rewards.map((reward, index) => (
            <p key={index}>
              {rewardStatusLabels[reward.status] || '状态待确认'}
              {reward.amount !== null ? ` · ${reward.amount} Carits币` : ''}
            </p>
          ))}
        </>
      )}
    </>}
  </DetailDialog>
}