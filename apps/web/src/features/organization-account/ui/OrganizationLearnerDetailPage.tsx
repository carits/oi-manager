'use client'

import { useEffect, useRef, useState } from 'react'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { learnerProfileDraft, learnerProfileErrors } from '../model/learner-profile-draft'
import { learnerAssignmentHref, learnerAssignmentStatus, learnerCoachManagementHref, learnerStageStatus, learnerTrainingHref } from '../model/learner-teaching'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, UserRound, UsersRound, ShieldCheck } from 'lucide-react'
import { OrganizationContracts, type EndpointData } from '@oi-manager/contracts'
import { getOrganizationLearnerDetailByMembership, updateOrganizationStudent } from '../api/organizationAccountApi'
import { MemberTransferPermissionsDialog } from './MemberTransferPermissionsDialog'
import { useAuth } from '@/features/auth'
import { UserIdentityLink } from '@/features/user-profile'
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
  const [permissionScope, setPermissionScope] = useState<string | null>(null)
  const [draft, setDraft] = useState({ name: '', gender: '', enrollmentYear: '', targetContest: '', tags: '', notes: '' })
  const [saveError, setSaveError] = useState('')
  const [fields, setFields] = useState<ReturnType<typeof learnerProfileErrors>>({})
  const [reloadPending, setReloadPending] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const generation = useRef(0)
  const scope = `${organizationId}:${membershipId}`
  const currentScope = useRef(scope)
  currentScope.current = scope
  const navigation = useUnsavedChanges(`learner:${scope}`, editing && (reloadPending || Boolean(detail && JSON.stringify(draft) !== JSON.stringify(learnerProfileDraft(detail)))), JSON.stringify(draft))

  const cancelEdit = () => navigation.requestAction(() => {
    if (detail) setDraft(learnerProfileDraft(detail))
    setFields({}); setSaveError(''); setEditing(false)
  })

  async function refreshSaved() {
    const token = generation.current
    setSaving(true)
    try {
      const next = await getOrganizationLearnerDetailByMembership(organizationId, membershipId)
      if (token !== generation.current || currentScope.current !== scope) return
      setDetail(next); setDraft(learnerProfileDraft(next)); setReloadPending(false); setSaveError(''); setEditing(false)
    } catch {
      if (token === generation.current && currentScope.current === scope) setSaveError('资料已保存，最新资料暂时无法读取，请重试加载。')
    } finally {
      if (token === generation.current && currentScope.current === scope) setSaving(false)
    }
  }

  async function saveProfile() {
    if (!detail || saving || reloadPending) return
    const validation = learnerProfileErrors(draft)
    setFields(validation); setSaveError('')
    if (Object.keys(validation).length) return
    const token = generation.current
    setSaving(true)
    try {
      const response = await updateOrganizationStudent(organizationId, String(detail.id), {
        name: draft.name.trim(), gender: draft.gender.trim() || null,
        enrollmentYear: draft.enrollmentYear.trim() ? Number(draft.enrollmentYear) : null,
        targetContest: draft.targetContest.trim() || null,
        tags: draft.tags.split('、').map(item => item.trim()).filter(Boolean),
        notes: draft.notes.trim() || null, expectedVersion: detail.coachAssignmentVersion,
      })
      if (token !== generation.current || currentScope.current !== scope) return
      if (!response.ok) { setSaveError(response.error.userMessage); return }
      // 写入已成功，读取失败时只能重读，不能以旧版本重复提交。
      setReloadPending(true)
      await refreshSaved()
    } catch {
      if (token === generation.current && currentScope.current === scope) setSaveError('保存未能确认，输入已保留，请重试。')
    } finally {
      if (token === generation.current && currentScope.current === scope) setSaving(false)
    }
  }

  useEffect(() => {
    let active = true
    generation.current += 1
    setError(''); setDetail(null); setEditing(false); setSaving(false); setReloadPending(false); setSaveError(''); setFields({})
    void getOrganizationLearnerDetailByMembership(organizationId, membershipId)
      .then(value => { if (active) { setDetail(value); setDraft(learnerProfileDraft(value)) } })
      .catch(() => { if (active) setError('学员档案暂时无法加载，请重试') })
    return () => { active = false; generation.current += 1 }
  }, [organizationId, membershipId, loadAttempt])

  return (
    <PageFrame>
      <PageHeader
        title={detail ? `${terms.learner}档案：${detail.name}` : `${terms.learner}档案`}
        breadcrumbs={[{ label: terms.organization, href: `/org/${organizationId}/overview` }, { label: `${terms.learner}档案` }]}
        actions={<div className={styles.actions}><Link prefetch={false} href={`/org/${organizationId}/management?tab=students`}><Button variant="outline" icon={<ArrowLeft size={16} />}>返回学员列表</Button></Link>{detail && <Button variant="secondary" disabled={saving || reloadPending} onClick={() => editing ? cancelEdit() : setEditing(true)}>{editing ? '取消编辑' : '编辑资料'}</Button>}</div>}
      />

      {error ? <LoadError message={error} onRetry={() => setLoadAttempt(value => value + 1)} /> : !detail ? <p className={styles.loading} role="status">正在加载档案…</p> : (
        <>
        {editing && <section className={styles.editCard} aria-labelledby="learner-edit">
          <h2 id="learner-edit">编辑基本资料</h2>
          {saveError && <p role="alert">{saveError}</p>}
          <fieldset disabled={saving || reloadPending} className={styles.formGrid}>
            <label>姓名<Input aria-label="姓名" value={draft.name} aria-invalid={Boolean(fields.name)} aria-describedby={fields.name ? 'learner-name-error' : undefined} onChange={event => setDraft(current => ({ ...current, name: event.target.value }))} />{fields.name && <span id="learner-name-error" role="alert">{fields.name}</span>}</label>
            <label>性别<Input value={draft.gender} onChange={event => setDraft(current => ({ ...current, gender: event.target.value }))} /></label>
            <label>入学年份<Input aria-label="入学年份" inputMode="numeric" value={draft.enrollmentYear} aria-invalid={Boolean(fields.enrollmentYear)} aria-describedby={fields.enrollmentYear ? 'learner-year-error' : undefined} onChange={event => setDraft(current => ({ ...current, enrollmentYear: event.target.value }))} />{fields.enrollmentYear && <span id="learner-year-error" role="alert">{fields.enrollmentYear}</span>}</label>
            <label>目标方向<Input value={draft.targetContest} onChange={event => setDraft(current => ({ ...current, targetContest: event.target.value }))} /></label>
            <label className={styles.full}>标签<Input value={draft.tags} onChange={event => setDraft(current => ({ ...current, tags: event.target.value }))} placeholder="多个标签用顿号分隔" /></label>
            <label className={styles.full}>备注<Textarea value={draft.notes} onChange={event => setDraft(current => ({ ...current, notes: event.target.value }))} rows={4} /></label>
          </fieldset>
          <div className={styles.editActions}>
            <Button variant="secondary" disabled={saving || reloadPending} onClick={cancelEdit}>取消</Button>
            {reloadPending ? <Button loading={saving} onClick={() => void refreshSaved()}>重试加载已保存资料</Button> : <Button loading={saving} onClick={() => void saveProfile()}>保存资料</Button>}
          </div>
        </section>}
        <div className={styles.grid}>
          <section className={styles.card} aria-labelledby="learner-overview">
            <h2 id="learner-overview"><UserRound size={18} aria-hidden="true" />基本资料</h2>
            <dl className={styles.details}>
              <div><dt>姓名</dt><dd>{detail.name}</dd></div>
              <div><dt>平台账号</dt><dd><UserIdentityLink id={detail.user.id} userType="student" name={detail.user.username} /></dd></div>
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
              <div><dt>加入时间</dt><dd>{detail.joinedAt ? <time dateTime={detail.joinedAt}>{new Date(detail.joinedAt).toLocaleString('zh-CN')}</time> : '未记录'}</dd></div>
            </dl>
            {detail.membershipStatus === 'active' && ['school_principal','organization_admin'].includes(user?.organizationRole ?? '') && <>
              <Button variant="secondary" onClick={() => setPermissionScope(scope)}>题库转移权限</Button>
              {permissionScope === scope && <MemberTransferPermissionsDialog organizationId={organizationId} membershipId={membershipId} name={detail.name} onClose={() => setPermissionScope(null)} />}
            </>}
          </section>
          <section className={styles.card} aria-labelledby="learner-coaches">
            <h2 id="learner-coaches"><UsersRound size={18} aria-hidden="true" />教练归属</h2>
            {detail.assignments.length ? <ul className={styles.assignmentList}>{detail.assignments.map(item => <li key={item.id}><span>{item.coach?.name || '未知教练'}</span><span>{assignmentLabels[item.assignmentType] || '协作教练'} · {item.status === 'active' ? '有效' : '已结束'}</span></li>)}</ul> : <p className={styles.muted}>暂未分配教练</p>}
            {detail.canManageCoaches && <Link prefetch={false} className={styles.teachingLink} href={learnerCoachManagementHref(organizationId, detail.user.username)}>管理教练归属</Link>}
          </section>
          <section className={styles.card} aria-labelledby="learner-activity">
            <h2 id="learner-activity">教学与活动</h2>
            <h3 className={styles.teachingHeading}>近期作业</h3>
            {detail.summary.assignments.length ? <ul className={styles.teachingList}>{detail.summary.assignments.map(item => <li key={item.id}>
              <Link prefetch={false} href={learnerAssignmentHref(organizationId, item.id)}>{item.title}</Link>
              <span>{learnerAssignmentStatus(item.status, item.learnerStatus)}</span>
              <span>截止：<time dateTime={item.dueAt}>{new Date(item.dueAt).toLocaleString('zh-CN')}</time></span>
            </li>)}</ul> : <p className={styles.muted}>暂无可查看的近期作业</p>}
            <h3 className={styles.teachingHeading}>近期训练</h3>
            {detail.summary.trainings.length ? <ul className={styles.teachingList}>{detail.summary.trainings.map(item => <li key={item.id}>
              <Link prefetch={false} href={learnerTrainingHref(organizationId, item)}>{item.title}</Link>
              <span>{item.stageName} · {learnerStageStatus(item.stageStatus)}</span>
            </li>)}</ul> : <p className={styles.muted}>暂无可查看的近期训练</p>}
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
