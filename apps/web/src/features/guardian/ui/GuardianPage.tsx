'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import type { GuardianChildOverview } from '@oi-manager/contracts'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { Input } from '@/components/ui/FormControls'
import { AsyncRegion } from '@/components/ui/AsyncRegion'
import { decideGuardianLink, getGuardianOverview, listGuardianLinks, requestGuardianLink } from '../api/guardianApi'
import { toResourceState } from '@/lib/resource'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import styles from './GuardianPage.module.css'

const date = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'
type GuardianView = 'overview' | 'report' | 'messages'
const views: Array<{ id: GuardianView; label: string }> = [
  { id: 'overview', label: '孩子近况' },
  { id: 'report', label: '学习周报' },
  { id: 'messages', label: '老师消息' },
]

export function GuardianPage() {
  const links = useSWR('guardian-links', () => listGuardianLinks(), { revalidateOnFocus: false })
  const { searchParams, updateQuery } = useUrlQuery()
  const selectedValue = Number(searchParams.get('child'))
  const selectedId = Number.isSafeInteger(selectedValue) && selectedValue > 0 ? selectedValue : null
  const selected = useMemo(() => links.data?.items.find(item => item.id === selectedId) || links.data?.items.find(item => item.status === 'active') || null, [links.data, selectedId])
  const overview = useSWR<GuardianChildOverview>(selected ? ['guardian-overview', selected.id] : null, () => getGuardianOverview(selected!.id), { revalidateOnFocus: false })
  const [organizationId, setOrganizationId] = useState('')
  const [learnerUsername, setLearnerUsername] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const requestedView = searchParams.get('view') as GuardianView | null
  const view: GuardianView = requestedView === 'report' || requestedView === 'messages' ? requestedView : 'overview'
  const revoke = async (id: number) => {
    const result = await decideGuardianLink(id, { status: 'revoked', reason: '家长主动撤销' })
    if (!result.ok) { setMessage(result.error.userMessage); return }
    setMessage('监护关系已撤销。'); updateQuery({ child: null, view: null }); void links.mutate()
  }
  const request = async () => {
    const organization = Number(organizationId)
    if (!Number.isSafeInteger(organization) || organization < 1 || !learnerUsername.trim()) { setMessage('请填写组织编号和学生用户名'); return }
    setSaving(true); setMessage('')
    const result = await requestGuardianLink({ organizationId: organization, learnerUsername: learnerUsername.trim(), verificationMethod: 'guardian_request' })
    setSaving(false)
    if (!result.ok) { setMessage(result.error.userMessage); return }
    setMessage('申请已提交，等待组织负责人确认。'); setOrganizationId(''); setLearnerUsername(''); void links.mutate()
  }
  const linkItems = links.data?.items || []
  const showLinkConfirmHint = Boolean(links.data && (!linkItems.some(item => item.status === 'active') || linkItems.some(item => item.status === 'pending')))
  return <PageFrame className={styles.page}>
    <PageHeader title="家长中心" description="仅展示已确认孩子的学习进度与教师反馈，不包含代码、私聊及排名。" />
    <div className={styles.grid}>
      <section className={styles.panel} aria-labelledby="guardian-links-heading">
        <div className={styles.heading}><div><h2 id="guardian-links-heading">孩子关系</h2>{showLinkConfirmHint && <p>关系由组织负责人确认后才会显示学习数据。</p>}</div><Button variant="secondary" size="sm" onClick={() => void links.mutate()}>刷新</Button></div>
        <AsyncRegion state={toResourceState(links, () => false)} onRetry={() => { void links.mutate() }}>
          {data => data.items.length ? <div className={styles.links}>{data.items.map(link => <article key={link.id} className={styles.linkCard} data-active={selected?.id === link.id}><Button variant="text" fullWidth className={styles.link} onClick={() => updateQuery({ child: String(link.id), view: null })}><strong>{link.learner.displayName}</strong><span>{link.organizationName}</span><em data-status={link.status}>{({ pending: '待确认', active: '已确认', revoked: '已撤销', expired: '已过期' } as Record<string, string>)[link.status]}</em></Button>{(link.status === 'pending' || link.status === 'active') && <Button variant="ghost" size="sm" onClick={() => void revoke(link.id)}>撤销</Button>}</article>)}</div> : <p className={styles.empty}>还没有孩子关系，请在下方提交申请。</p>}
        </AsyncRegion>
        <div className={styles.requestBox}><h3>申请关联孩子</h3><div className={styles.form}><FormField label="组织编号"><Input value={organizationId} inputMode="numeric" onChange={event => setOrganizationId(event.target.value)} placeholder="例如 42" /></FormField><FormField label="学生用户名"><Input value={learnerUsername} onChange={event => setLearnerUsername(event.target.value)} placeholder="输入学生用户名" /></FormField><Button loading={saving} onClick={() => void request()}>提交申请</Button></div>{message && <p className={styles.message} role="status">{message}</p>}</div>
      </section>
      <section className={styles.panel} aria-labelledby="guardian-overview-heading">
        <div className={styles.heading}><div><h2 id="guardian-overview-heading">学习概览</h2>{selected && <p>{selected.learner.displayName} · {selected.organizationName}</p>}</div></div>
        <div className={styles.tabs} role="tablist" aria-label="家长查看范围">{views.map(item => <Button key={item.id} variant="text" size="sm" role="tab" aria-selected={view === item.id} className={view === item.id ? styles.tabActive : styles.tab} onClick={() => updateQuery({ view: item.id === 'overview' ? null : item.id })}>{item.label}</Button>)}</div>
        {selected?.status !== 'active' ? <p className={styles.empty}>只有“已确认”的关系可以查看学习概览。</p> : <AsyncRegion state={toResourceState(overview, () => false)} onRetry={() => { void overview.mutate() }}>
          {data => <div className={styles.overview}>{view === 'overview' && <><div className={styles.stats}><div><strong>{data.assignments.filter(item => !item.isComplete).length}</strong><span>未完成作业</span></div><div><strong>{data.training.activeSessions}</strong><span>进行中训练</span></div><div><strong>{data.training.completedStages}</strong><span>已完成阶段</span></div></div><h3>作业进度</h3>{data.assignments.length ? <ul className={styles.assignmentList}>{data.assignments.map(item => <li key={item.id}><div><strong>{item.title}</strong><span>{item.completedRequired}/{item.requiredCount} 个必做题 · 截止 {date(item.dueAt)}</span></div><b>{item.completionPercent}%</b></li>)}</ul> : <p className={styles.empty}>当前没有可展示的作业。</p>}</>}{view === 'report' && <><h3>本周学习周报</h3>{data.assignments.length === 0 && data.training.activeSessions === 0 && data.training.completedStages === 0 && <div className={styles.reportCallout}>暂无可统计记录，不代表没有学习。</div>}<ul className={styles.reportList}><li>已完成必做要求：{data.assignments.filter(item => item.isComplete).length} 项</li><li>仍需处理：{data.assignments.filter(item => !item.isComplete).length} 项</li><li>进行中训练：{data.training.activeSessions} 场，已完成阶段：{data.training.completedStages} 个</li></ul>{data.assignments.length === 0 && <p className={styles.empty}>本周暂无作业记录。</p>}</>}{view === 'messages' && <><h3>老师消息</h3>{data.recentFeedback.length ? <ul className={styles.feedback}>{data.recentFeedback.map(item => <li key={item.id}><strong>{item.assignmentTitle}</strong><p>{item.content}</p><time>{date(item.createdAt)}</time></li>)}</ul> : <p className={styles.empty}>暂时没有新的教师反馈。</p>}</>}</div>}
        </AsyncRegion>}
      </section>
    </div>
  </PageFrame>
}
