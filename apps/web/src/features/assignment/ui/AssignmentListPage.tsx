'use client'

import { useState } from 'react'
import { localDateTimeToIso, localDateTimeZoneLabel } from '@/lib/localDateTime'
import { useParams } from 'next/navigation'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { CalendarClock, History, Plus, UserRound } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { AsyncRegion } from '@/components/ui/AsyncRegion'
import { Button } from '@/components/ui/Button'
import { FormDialog } from '@/components/ui/Dialogs'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Section } from '@/components/ui/Section'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useToast } from '@/components/ui/Toast'
import styles from './Assignment.module.css'
import activityStyles from '@/components/activity/ActivityListCard.module.css'
import { ActivityListCard } from '@/components/activity/ActivityListCard'
import { createAssignment } from '../api/assignmentApi'
import { createClientUUID } from '@/lib/uuid'
import { StudentPicker } from '@/features/organization-account'
import { ProblemListEditor, type SelectedProblemReference } from '@/features/problem-selection'
import { type AssignmentListPayload, type AssignmentStatus, assignmentStatusMeta, formatAssignmentTime } from '../model/types'

type Filter = 'active' | 'upcoming' | 'finished' | 'all'


function CreateAssignmentDialog({ open, organizationId, onClose, onCreated }: { open: boolean; organizationId: string; onClose: () => void; onCreated: (assignment: { id: string }) => void }) {
  const toast = useToast()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [dueAt, setDueAt] = useState('')
  const [problemIdVisible, setProblemIdVisible] = useState(true)
  const [solutionReleasePolicy, setSolutionReleasePolicy] = useState<'NEVER' | 'AFTER_DUE' | 'AFTER_CLOSE' | 'AFTER_RELEASE' | 'ALWAYS'>('NEVER')
  const [includeAdminInRanking, setIncludeAdminInRanking] = useState(false)
  const [roster, setRoster] = useState<string[]>([])
  const [references, setReferences] = useState<SelectedProblemReference[]>([])
  const [problemConfig, setProblemConfig] = useState<Record<string, { required: boolean; goalType: 'AC' | 'SCORE'; targetScore: number }>>({})
  const [problemBlocked, setProblemBlocked] = useState(false)
  const [saving, setSaving] = useState(false)

  const scheduleError = dueAt && !Number.isFinite(new Date(localDateTimeToIso(dueAt)).getTime()) ? '请填写有效的截止时间' : null
  const defaultConfig = (reference: SelectedProblemReference) => ({
    required: true,
    goalType: reference.problem.stableData?.mode === 'acm' ? 'AC' as const : 'SCORE' as const,
    targetScore: 100,
  })
  const replaceProblems = (next: SelectedProblemReference[]) => {
    setReferences(next)
    setProblemConfig(current => Object.fromEntries(next.map(reference => {
      const key = String(reference.problem.id)
      return [key, current[key] || defaultConfig(reference)]
    })))
  }
  const rows = references.map(reference => {
    const config = problemConfig[String(reference.problem.id)] || defaultConfig(reference)
    return {
      problemId: Number(reference.problem.id),
      alias: reference.alias || null,
      required: config.required,
      goal: config.goalType === 'AC' ? { type: 'AC' as const } : { type: 'SCORE' as const, value: config.targetScore },
    }
  })

  const submit = async () => {
    if (scheduleError) return toast.error(scheduleError)
    if (!title.trim()) return toast.error('请填写作业名称')
    if (!roster.length) return toast.error('请至少选择一名学生')
    if (!references.length) return toast.error('请至少选择一道题目')
    if (problemBlocked) return toast.error('请先修正题目列表中的无效项')
    setSaving(true)
    const result = await createAssignment(organizationId, {
      workflowVersion: 'PRACTICE_V1', intent: 'publish', requestKey: createClientUUID(), organizationId,
      title, description, deadlineAt: dueAt ? localDateTimeToIso(dueAt) : null,
      problemIdVisible, solutionReleasePolicy, includeAdminInRanking,
      recipientMembershipIds: roster.map(Number), problems: rows,
    })
    setSaving(false)
    if (!result.ok) return toast.error(result.error.userMessage)
    toast.success('作业已发布')
    onCreated({ id: String(result.data.id) })
  }

  return <FormDialog isOpen={open} onClose={onClose} onSubmit={() => void submit()} title="布置作业" description="一次选择题目和学生，保存后立即发布。" submitText="发布作业" loading={saving} dirty={Boolean(title || description || dueAt || roster.length || references.length)} submitDisabled={!title.trim() || !roster.length || !references.length || Boolean(scheduleError) || problemBlocked} size="wide">
    <div className={styles.stack}>
      <Section title="基本信息"><div className={styles.dialogGrid}><div className={styles.full}><FormField label="作业名称" required><Input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} /></FormField></div><div className={styles.full}><FormField label="截止时间" hint="留空表示不限时；截止后仍可继续提交" error={scheduleError || undefined}><Input type="datetime-local" value={dueAt} onChange={event => setDueAt(event.target.value)} /></FormField></div><div className={styles.full}><FormField label="说明（选填）"><Textarea value={description} onChange={event => setDescription(event.target.value)} rows={3} maxLength={10000} /></FormField></div><p className={styles.full}>{localDateTimeZoneLabel()}</p></div></Section>
      <Section title="可见性"><div className={styles.dialogGrid}><FormField label="题目来源显示"><Select value={problemIdVisible ? 'always' : 'after'} onChange={event => setProblemIdVisible(event.target.value === 'always')}><option value="always">始终显示</option><option value="after">作业结束后显示</option></Select></FormField><FormField label="题解显示"><Select value={solutionReleasePolicy} onChange={event => setSolutionReleasePolicy(event.target.value as typeof solutionReleasePolicy)}><option value="NEVER">不开放</option><option value="AFTER_DUE">截止后显示</option><option value="AFTER_CLOSE">关闭后显示</option><option value="AFTER_RELEASE">发布后显示</option><option value="ALWAYS">始终显示</option></Select></FormField><label className={styles.field}><span>管理员排名</span><span><Input type="checkbox" checked={includeAdminInRanking} onChange={event => setIncludeAdminInRanking(event.target.checked)} /> 包含管理员</span></label></div></Section>
      <Section title="学生范围"><StudentPicker compact organizationId={organizationId} selectedIds={roster} onChange={setRoster} /></Section>
      <Section title="题目"><ProblemListEditor references={references} onReplace={replaceProblems} dataRequirement="stable" aliasLabel="别名" onBlockingChange={setProblemBlocked} renderRowActions={(_reference, index) => {
        const reference = references[index]
        const config = reference ? (problemConfig[String(reference.problem.id)] || defaultConfig(reference)) : defaultConfig(_reference)
        return <span className={styles.problemInlineControls}><Select aria-label={'第 ' + (index + 1) + ' 题完成要求'} value={config.required ? 'REQUIRED' : 'OPTIONAL'} onChange={event => reference && setProblemConfig(current => ({ ...current, [String(reference.problem.id)]: { ...config, required: event.target.value === 'REQUIRED' } }))}><option value="REQUIRED">必做</option><option value="OPTIONAL">选做</option></Select><Select aria-label={'第 ' + (index + 1) + ' 题目标'} value={config.goalType} onChange={event => reference && setProblemConfig(current => ({ ...current, [String(reference.problem.id)]: { ...config, goalType: event.target.value === 'AC' ? 'AC' : 'SCORE' } }))}><option value="AC">AC</option><option value="SCORE">达到分数</option></Select>{config.goalType === 'SCORE' && <Input aria-label={'第 ' + (index + 1) + ' 题目标分'} type="number" min={1} max={1000} value={config.targetScore} onChange={event => reference && setProblemConfig(current => ({ ...current, [String(reference.problem.id)]: { ...config, targetScore: Math.max(1, Number(event.target.value) || 1) } }))} />}</span>
      }} /></Section>
    </div>
  </FormDialog>
}

export function AssignmentListPage({ canManage }: { canManage: boolean }) {
  const { organizationId } = useParams<{ organizationId: string }>()
  const { sessionKey } = useAuth()
  const { searchParams, updateQuery } = useUrlQuery()
  const requestedFilter = searchParams.get('statusGroup') as Filter | null
  const filter: Filter = requestedFilter === 'upcoming' || requestedFilter === 'finished' || requestedFilter === 'all' ? requestedFilter : 'active'
  const page = Math.max(1, Number(searchParams.get('page') || 1) || 1)
  const [creating, setCreating] = useState(false)
  const resource = useResource<AssignmentListPayload>(`/api/assignments?organizationId=${organizationId}&statusGroup=${filter}&page=${page}&pageSize=20`, { sessionKey, isEmpty: () => false, dedupingInterval: 15000 })
  const assignments = resource.data?.items || []
  const visible = canManage || filter !== 'active' ? assignments : assignments.filter(item => item.personalProgress?.isComplete !== true)
  const counts = resource.data?.statusCounts || {}
  const activeCount = (counts.OPEN || 0) + (counts.OVERDUE || 0)
  const upcomingCount = counts.SCHEDULED || 0
  const finishedCount = (counts.CLOSED || 0) + (counts.REVIEWING || 0) + (counts.RELEASED || 0) + (counts.CANCELLED || 0)
  const allCount = Object.values(counts).reduce((sum, count) => sum + (count || 0), 0)
  const base = `/org/${organizationId}/homeworks`
  return <PageFrame>
    <PageHeader title="作业" description={canManage ? '创建、布置作业并查看完成情况。' : '查看作业要求、完成题目并跟踪提交结果。'} actions={canManage ? <Button icon={<Plus size={17} />} onClick={() => setCreating(true)}>创建作业</Button> : undefined} />
    <div className={styles.listFilters}><Select aria-label="作业状态" value={filter} onChange={event => updateQuery({ statusGroup: event.target.value, page: null })}>
      <option value="active">进行中（{activeCount}）</option>
      <option value="upcoming">即将开始（{upcomingCount}）</option>
      <option value="finished">已结束（{finishedCount}）</option>
      <option value="all">全部作业（{allCount}）</option>
    </Select></div>
    <AsyncRegion state={resource.state} onRetry={resource.retry} emptyText="当前没有作业" skeletonRows={5}>
      {() => visible.length ? <><div className={activityStyles.list}>{visible.map(item => {
        const status = assignmentStatusMeta[item.status as AssignmentStatus]
        const progress = item.personalProgress
        const deadline = item.status === 'SCHEDULED'
          ? '开始 ' + formatAssignmentTime(item.openAt)
          : item.deadlineAt
            ? '截止 ' + formatAssignmentTime(item.deadlineAt)
            : '不限时'
        const stats = canManage
          ? [{ value: item.problemCount, label: '题目' }, { value: item.recipientCount, label: '参与人数' }]
          : progress
            ? [{ value: progress.completedRequired + '/' + progress.requiredCount, label: '已完成' }, { value: progress.completionPercent + '%', label: '完成度' }]
            : [{ value: item.problemCount, label: '题目' }]
        return <ActivityListCard
          key={item.id}
          href={base + '/' + item.id}
          ariaLabel={'打开作业：' + item.title}
          title={item.title}
          status={<StatusBadge variant={status.variant}>{status.label}</StatusBadge>}
          meta={[
            <><CalendarClock size={15} />{deadline}{item.workflowVersion !== 'PRACTICE_V1' && item.closeAt !== item.dueAt && ' · 补交至 ' + formatAssignmentTime(item.closeAt)}</>,
            ...(item.creator ? [<><UserRound size={15} />布置人：{item.creator.displayName}</>] : []),
          ]}
          stats={stats}
        />
      })}</div>{(resource.data?.pagination.totalPages || 0) > 1 && <div className={styles.actions}><Button variant="secondary" disabled={page <= 1} onClick={() => updateQuery({ page: page <= 2 ? null : String(page - 1) })}>上一页</Button><span className={styles.muted}>第 {page} / {resource.data?.pagination.totalPages} 页</span><Button variant="secondary" disabled={page >= (resource.data?.pagination.totalPages || 1)} onClick={() => updateQuery({ page: String(page + 1) })}>下一页</Button></div>}</> : <div className={styles.stack}><p className={styles.muted}>{filter === 'active' ? '当前没有待完成作业。' : filter === 'upcoming' ? '当前没有即将开始的作业。' : '当前筛选下没有作业。'}</p>{!canManage && filter === 'active' && allCount > 0 && <Button variant="secondary" icon={<History size={16} />} onClick={() => updateQuery({ statusGroup: 'finished', page: null })}>查看历史作业</Button>}</div>}
    </AsyncRegion>
    <CreateAssignmentDialog open={creating} organizationId={organizationId} onClose={() => setCreating(false)} onCreated={item => { setCreating(false); window.location.assign(`${base}/${item.id}?edit=assignment`) }} />
  </PageFrame>
}
