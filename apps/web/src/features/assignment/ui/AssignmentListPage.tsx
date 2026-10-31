'use client'

import { useState } from 'react'
import { toLocalDateTimeInput as localInput, localDateTimeToIso, localDateTimeZoneLabel } from '@/lib/localDateTime'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { ArrowRight, CalendarClock, History, ListChecks, Plus, UserRound, Users } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { AsyncRegion } from '@/components/ui/AsyncRegion'
import { Button } from '@/components/ui/Button'
import { FormDialog } from '@/components/ui/Dialogs'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Tabs } from '@/components/ui/Tabs'
import { useToast } from '@/components/ui/Toast'
import styles from './Assignment.module.css'
import { createAssignmentDraft } from '../api/assignmentApi'
import { type AssignmentListPayload, type AssignmentStatus, assignmentStatusMeta, formatAssignmentTime } from '../model/types'

type Filter = 'active' | 'upcoming' | 'draft' | 'finished' | 'all'


function CreateAssignmentDialog({ open, organizationId, onClose, onCreated }: { open: boolean; organizationId: string; onClose: () => void; onCreated: (assignment: { id: string }) => void }) {
  const toast = useToast()
  const now = new Date()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [publishAt, setPublishAt] = useState('')
  const [openAt, setOpenAt] = useState(localInput(now))
  const [dueAt, setDueAt] = useState(localInput(new Date(now.getTime() + 7 * 24 * 3_600_000)))
  const [closeAt, setCloseAt] = useState(localInput(new Date(now.getTime() + 7 * 24 * 3_600_000)))
  const [latePolicy, setLatePolicy] = useState('DISALLOW')
  const [latePenaltyPercent, setLatePenaltyPercent] = useState(0)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  const scheduleError = (() => {
    const open = new Date(localDateTimeToIso(openAt)).getTime()
    const due = new Date(localDateTimeToIso(dueAt)).getTime()
    const close = new Date(localDateTimeToIso(closeAt)).getTime()
    if (![open, due, close].every(Number.isFinite)) return '请填写有效的时间'
    if (open > due) return '开放时间不能晚于截止时间'
    if (due > close) return '关闭时间不能早于截止时间'
    if (publishAt && new Date(localDateTimeToIso(publishAt)).getTime() > open) return '发布时间不能晚于开放时间'
    return null
  })()

  const submit = async () => {
    if (scheduleError) return toast.error(scheduleError)
    setSaving(true)
    const result = await createAssignmentDraft(organizationId, { organizationId, title, description, publishAt: publishAt ? localDateTimeToIso(publishAt) : null, openAt: localDateTimeToIso(openAt), dueAt: localDateTimeToIso(dueAt), closeAt: localDateTimeToIso(closeAt), latePolicy: latePolicy as 'DISALLOW' | 'ALLOW_MARK_LATE' | 'ALLOW_NO_PENALTY' | 'ALLOW_WITH_PENALTY', latePenaltyPercent: latePolicy === 'ALLOW_WITH_PENALTY' ? latePenaltyPercent : null })
    setSaving(false)
    if (!result.ok) return toast.error(result.error.userMessage)
    toast.success('作业已创建，请继续选择题目和学生')
    onCreated({ id: String(result.data.id) })
  }

  return <FormDialog isOpen={open} onClose={onClose} onSubmit={() => void submit()} title="创建作业" description="先填写作业名称和截止时间，随后选择题目和学生。" submitText="创建并继续" loading={saving} dirty={Boolean(title || description)} submitDisabled={!title.trim() || Boolean(scheduleError)} size="lg">
    <div className={styles.dialogGrid}>
      <div className={styles.full}><FormField label="作业名称" required><Input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} /></FormField></div>
      <FormField label="截止时间" required hint="不允许迟交时，关闭时间会自动跟随截止时间" error={scheduleError && scheduleError.includes('截止') ? scheduleError : undefined}><Input type="datetime-local" value={dueAt} onChange={event => { setDueAt(event.target.value); if (latePolicy === 'DISALLOW') setCloseAt(event.target.value) }} /></FormField>
      <div className={styles.full}><Button variant="secondary" onClick={() => setAdvancedOpen(value => !value)} aria-expanded={advancedOpen}>{advancedOpen ? '收起高级设置' : '展开高级设置'}</Button></div>
      <p className={styles.full}>{localDateTimeZoneLabel()}</p>
      {advancedOpen && <>
      <div className={styles.full}><FormField label="作业说明"><Textarea value={description} onChange={event => setDescription(event.target.value)} rows={3} maxLength={10000} /></FormField></div>
      <FormField label="发布时间" hint="留空表示发布后立即可见"><Input type="datetime-local" value={publishAt} onChange={event => setPublishAt(event.target.value)} /></FormField>
      <FormField label="开放时间" required><Input type="datetime-local" value={openAt} onChange={event => setOpenAt(event.target.value)} /></FormField>
      <FormField label="关闭时间" required hint={latePolicy === 'DISALLOW' ? '不允许迟交，关闭时间自动等于截止时间' : '关闭后不再接收提交'}><Input type="datetime-local" value={closeAt} disabled={latePolicy === 'DISALLOW'} onChange={event => setCloseAt(event.target.value)} /></FormField>
      <FormField label="迟交策略"><Select value={latePolicy} onChange={event => { const next = event.target.value; setLatePolicy(next); if (next === 'DISALLOW') setCloseAt(dueAt) }}><option value="DISALLOW">不允许迟交</option><option value="ALLOW_MARK_LATE">允许并标记迟交</option><option value="ALLOW_NO_PENALTY">允许且不扣分</option><option value="ALLOW_WITH_PENALTY">允许并按比例扣分</option></Select></FormField>
      {latePolicy === 'ALLOW_WITH_PENALTY' && <FormField label="迟交扣分比例" required hint="0～100%"><Input type="number" min={0} max={100} value={latePenaltyPercent} onChange={event => setLatePenaltyPercent(Number(event.target.value))} /></FormField>}
      </>}
    </div>
  </FormDialog>
}

export function AssignmentListPage({ canManage }: { canManage: boolean }) {
  const { organizationId } = useParams<{ organizationId: string }>()
  const { sessionKey } = useAuth()
  const { searchParams, updateQuery } = useUrlQuery()
  const requestedFilter = searchParams.get('statusGroup') as Filter | null
  const filter: Filter = requestedFilter === 'upcoming' || requestedFilter === 'draft' || requestedFilter === 'finished' || requestedFilter === 'all' ? requestedFilter : 'active'
  const page = Math.max(1, Number(searchParams.get('page') || 1) || 1)
  const [creating, setCreating] = useState(false)
  const resource = useResource<AssignmentListPayload>(`/api/assignments?organizationId=${organizationId}&statusGroup=${filter}&page=${page}&pageSize=20`, { sessionKey, isEmpty: () => false, dedupingInterval: 15000 })
  const assignments = resource.data?.items || []
  const visible = canManage || filter !== 'active' ? assignments : assignments.filter(item => item.personalProgress?.isComplete !== true || (item.personalProgress?.activeCorrectionCount || 0) > 0)
  const counts = resource.data?.statusCounts || {}
  const activeCount = (counts.OPEN || 0) + (counts.OVERDUE || 0)
  const upcomingCount = counts.SCHEDULED || 0
  const finishedCount = (counts.CLOSED || 0) + (counts.REVIEWING || 0) + (counts.RELEASED || 0) + (counts.CANCELLED || 0)
  const allCount = Object.values(counts).reduce((sum, count) => sum + (count || 0), 0)
  const base = `/org/${organizationId}/homeworks`
  return <PageFrame>
    <PageHeader title="作业" description={canManage ? '创建、布置作业，查看完成情况并安排订正。' : '查看作业要求、完成题目并跟踪订正反馈。'} actions={canManage ? <Button icon={<Plus size={17} />} onClick={() => setCreating(true)}>创建作业</Button> : undefined} />
    <div className={styles.listFilters}><Tabs label="作业状态" value={filter} onChange={value => updateQuery({ statusGroup: value, page: null })} items={[
      { value: 'active', label: '进行中', count: activeCount },
      { value: 'upcoming', label: '即将开始', count: upcomingCount },
      { value: 'finished', label: '已结束', count: finishedCount },
      ...(canManage ? [{ value: 'draft' as const, label: '草稿', count: counts.DRAFT || 0 }] : []),
    ]} /><Select aria-label="作业范围" value={filter === 'all' ? 'all' : 'grouped'} onChange={event => updateQuery({ statusGroup: event.target.value === 'all' ? 'all' : 'active', page: null })}><option value="grouped">按状态查看</option><option value="all">全部作业（{allCount}）</option></Select></div>
    <AsyncRegion state={resource.state} onRetry={resource.retry} emptyText="当前没有作业" skeletonRows={5}>
      {() => visible.length ? <><div className={styles.list}>{visible.map(item => {
        const status = assignmentStatusMeta[item.status as AssignmentStatus]
        const progress = item.personalProgress
        return <div key={item.id} className={styles.card}>
          <Link href={`${base}/${item.id}`} className={styles.cardMain}>
            <span className={styles.cardTitle}>{item.title}</span>
            <span className={styles.cardMeta}><span><CalendarClock size={15} />{item.status === 'SCHEDULED' ? `开始 ${formatAssignmentTime(item.openAt)}` : `截止 ${formatAssignmentTime(item.dueAt)}`}{item.closeAt !== item.dueAt && ` · 补交至 ${formatAssignmentTime(item.closeAt)}`}</span><span><ListChecks size={15} />{item.problemCount} 题</span>{item.creator && <span><UserRound size={15} />布置人：{item.creator.displayName}</span>}{canManage ? <span><Users size={15} />{item.recipientCount} 人</span> : progress ? <><span><ListChecks size={15} />已完成 {progress.completedRequired}/{progress.requiredCount} 道必做题</span>{(progress.activeCorrectionCount || 0) > 0 && <span><ListChecks size={15} />待订正 {progress.activeCorrectionCount} 项</span>}</> : null}</span>
          </Link>
          <span className={styles.cardEnd}><StatusBadge variant={status.variant}>{status.label}</StatusBadge>{canManage && (item.problemsEditable ?? ['SCHEDULED', 'OPEN', 'OVERDUE', 'CLOSED', 'REVIEWING', 'RELEASED'].includes(item.status)) && <Link className={styles.cardAction} href={`${base}/${item.id}?edit=assignment`}>编辑</Link>}<Link aria-label={`打开作业：${item.title}`} href={`${base}/${item.id}`}><ArrowRight size={17} /></Link></span>
        </div>
      })}</div>{(resource.data?.pagination.totalPages || 0) > 1 && <div className={styles.actions}><Button variant="secondary" disabled={page <= 1} onClick={() => updateQuery({ page: page <= 2 ? null : String(page - 1) })}>上一页</Button><span className={styles.muted}>第 {page} / {resource.data?.pagination.totalPages} 页</span><Button variant="secondary" disabled={page >= (resource.data?.pagination.totalPages || 1)} onClick={() => updateQuery({ page: String(page + 1) })}>下一页</Button></div>}</> : <div className={styles.stack}><p className={styles.muted}>{filter === 'active' ? '当前没有待完成作业。' : filter === 'upcoming' ? '当前没有即将开始的作业。' : '当前筛选下没有作业。'}</p>{!canManage && filter === 'active' && allCount > 0 && <Button variant="secondary" icon={<History size={16} />} onClick={() => updateQuery({ statusGroup: 'finished', page: null })}>查看历史作业</Button>}</div>}
    </AsyncRegion>
    <CreateAssignmentDialog open={creating} organizationId={organizationId} onClose={() => setCreating(false)} onCreated={item => { setCreating(false); window.location.assign(`${base}/${item.id}`) }} />
  </PageFrame>
}
