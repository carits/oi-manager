'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, UserRound, UsersRound, ShieldCheck } from 'lucide-react'
import { OrganizationContracts, type EndpointData } from '@oi-manager/contracts'
import { getOrganizationLearnerDetailByMembership, updateOrganizationStudent } from '../api/organizationAccountApi'
import { useAuth } from '@/features/auth'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Button } from '@/components/ui/Button'
import { LoadError } from '@/components/ui/LoadError'
import { Input, Textarea } from '@/components/ui/FormControls'
import styles from './OrganizationLearnerDetailPage.module.css'

type LearnerDetail = EndpointData<typeof OrganizationContracts.learnerDetail>

const statusLabels: Record<string, string> = { active: '正常', disabled: '已禁用', archived: '已归档' }
const assignmentLabels: Record<string, string> = { primary: '主教练', collaborator: '协作教练' }

function typeLabel(value: string, organizationName: string) {
  if (value === 'school') return '学校'
  if (value === 'training_institution') return '培训机构'
  if (value === 'coach_studio') return '教练工作室'
  return organizationName
}

export default function OrganizationLearnerDetailPage() {
  const { organizationId, segments } = useParams<{ organizationId: string; segments: string[] }>()
  const membershipId = Array.isArray(segments) ? segments[0] : segments
  const { user } = useAuth()
  const terms = getOrganizationTerms(user?.organizationType)
  const [detail, setDetail] = useState<LearnerDetail | null>(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState({ name: '', gender: '', enrollmentYear: '', targetContest: '', tags: '', notes: '' })

  useEffect(() => {
    let active = true
    setError('')
    void getOrganizationLearnerDetailByMembership(organizationId, membershipId)
      .then(value => { if (active) { setDetail(value); setDraft({ name: value.name, gender: value.gender || '', enrollmentYear: value.enrollmentYear ? String(value.enrollmentYear) : '', targetContest: value.targetContest || '', tags: value.tags.join('、'), notes: value.notes || '' }) } })
      .catch(() => { if (active) setError('学员档案暂时无法加载，请刷新后重试') })
    return () => { active = false }
  }, [organizationId, membershipId])

  return (
    <PageFrame>
      <PageHeader
        title={detail ? `${terms.learner}档案：${detail.name}` : `${terms.learner}档案`}
        description="查看成员资料、组织状态和当前教练归属。账号密码与成员状态分开管理。"
        breadcrumbs={[{ label: terms.organization, href: `/org/${organizationId}/overview` }, { label: `${terms.learner}档案` }]}
        actions={<div className={styles.actions}><Link href={`/org/${organizationId}/management?tab=students`}><Button variant="outline" icon={<ArrowLeft size={16} />}>返回学员列表</Button></Link>{detail && <Button variant="secondary" onClick={() => setEditing(value => !value)}>{editing ? '取消编辑' : '编辑资料'}</Button>}</div>}
      />

      {error ? <LoadError message={error} onRetry={() => window.location.reload()} /> : !detail ? <p className={styles.loading} role="status">正在加载档案…</p> : (
        <>
        {editing && <section className={styles.editCard} aria-labelledby="learner-edit"><h2 id="learner-edit">编辑基本资料</h2><div className={styles.formGrid}><label>姓名<Input value={draft.name} onChange={event => setDraft(current => ({ ...current, name: event.target.value }))} /></label><label>性别<Input value={draft.gender} onChange={event => setDraft(current => ({ ...current, gender: event.target.value }))} /></label><label>入学年份<Input inputMode="numeric" value={draft.enrollmentYear} onChange={event => setDraft(current => ({ ...current, enrollmentYear: event.target.value }))} /></label><label>目标方向<Input value={draft.targetContest} onChange={event => setDraft(current => ({ ...current, targetContest: event.target.value }))} /></label><label className={styles.full}>标签<Input value={draft.tags} onChange={event => setDraft(current => ({ ...current, tags: event.target.value }))} placeholder="多个标签用顿号分隔" /></label><label className={styles.full}>备注<Textarea value={draft.notes} onChange={event => setDraft(current => ({ ...current, notes: event.target.value }))} rows={4} /></label></div><div className={styles.editActions}><Button variant="secondary" onClick={() => setEditing(false)}>取消</Button><Button disabled={saving} onClick={async () => { const year = draft.enrollmentYear.trim() ? Number(draft.enrollmentYear) : null; if (!draft.name.trim() || (year !== null && (!Number.isInteger(year) || year < 1900 || year > 2200))) return; setSaving(true); const response = await updateOrganizationStudent(organizationId, String(detail.id), { name: draft.name.trim(), gender: draft.gender.trim() || null, enrollmentYear: year, targetContest: draft.targetContest.trim() || null, tags: draft.tags.split('、').map(item => item.trim()).filter(Boolean), notes: draft.notes.trim() || null, expectedVersion: detail.coachAssignmentVersion }); setSaving(false); if (!response.ok) { setError(response.error.userMessage); return } setEditing(false); const next = await getOrganizationLearnerDetailByMembership(organizationId, membershipId); setDetail(next); setDraft({ name: next.name, gender: next.gender || '', enrollmentYear: next.enrollmentYear ? String(next.enrollmentYear) : '', targetContest: next.targetContest || '', tags: next.tags.join('、'), notes: next.notes || '' }) }}>保存资料</Button></div></section>}
        <div className={styles.grid}>
          <section className={styles.card} aria-labelledby="learner-overview">
            <h2 id="learner-overview"><UserRound size={18} aria-hidden="true" />基本资料</h2>
            <dl className={styles.details}>
              <div><dt>姓名</dt><dd>{detail.name}</dd></div>
              <div><dt>平台账号</dt><dd>{detail.user.username}</dd></div>
              <div><dt>组织类型</dt><dd>{typeLabel(detail.organizationType, terms.organization)}</dd></div>
              <div><dt>性别</dt><dd>{detail.gender || '未填写'}</dd></div>
              <div><dt>入学年份</dt><dd>{detail.enrollmentYear || '未填写'}</dd></div>
              <div><dt>目标方向</dt><dd>{detail.targetContest || '未填写'}</dd></div>
              <div><dt>标签</dt><dd>{detail.tags.length ? detail.tags.join('、') : '未设置'}</dd></div>
              <div><dt>备注</dt><dd>{detail.notes || '未填写'}</dd></div>
            </dl>
          </section>
          <section className={styles.card} aria-labelledby="learner-membership">
            <h2 id="learner-membership"><ShieldCheck size={18} aria-hidden="true" />成员状态</h2>
            <dl className={styles.details}>
              <div><dt>成员状态</dt><dd>{statusLabels[detail.membershipStatus] || '未知'}</dd></div>
              <div><dt>档案状态</dt><dd>{statusLabels[detail.profileStatus] || '未知'}</dd></div>
              <div><dt>成员编号</dt><dd>{detail.membershipId}</dd></div>
              <div><dt>加入时间</dt><dd>以组织成员记录为准</dd></div>
            </dl>
          </section>
          <section className={styles.card} aria-labelledby="learner-coaches">
            <h2 id="learner-coaches"><UsersRound size={18} aria-hidden="true" />教练归属</h2>
            {detail.assignments.length ? <ul className={styles.assignmentList}>{detail.assignments.map(item => <li key={item.id}><span>{item.coach?.name || '未知教练'}</span><span>{assignmentLabels[item.assignmentType] || '协作教练'} · {item.status === 'active' ? '有效' : '已结束'}</span></li>)}</ul> : <p className={styles.muted}>暂未分配教练</p>}
          </section>
          <section className={styles.card} aria-labelledby="learner-activity">
            <h2 id="learner-activity">教学与活动</h2>
            <div className={styles.metricRow}><div><strong>{detail.summary.teamCount}</strong><span>有效团队</span></div><div><strong>{detail.summary.assignmentCount}</strong><span>作业记录</span></div><div><strong>{detail.summary.trainingCount}</strong><span>训练记录</span></div><div><strong>{detail.summary.submissionCount}</strong><span>组织内提交</span></div></div>
          </section>
          <section className={styles.card} aria-labelledby="learner-audit">
            <h2 id="learner-audit">操作记录</h2>
            {detail.summary.auditEvents.length ? <ul className={styles.auditList}>{detail.summary.auditEvents.map(item => <li key={item.id}><span>{item.action}</span><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString('zh-CN')}</time></li>)}</ul> : <p className={styles.muted}>暂无相关操作记录</p>}
          </section>
        </div>
        </>
      )}
    </PageFrame>
  )
}