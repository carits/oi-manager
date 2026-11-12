'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  createOrganizationInvitation,
  decideOrganizationJoinApplication,
  getOrganizationCampus,
  getOrganizationInvitations,
  getOrganizationJoinApplications,
  getOrganizationTeacherOptions,
  revokeOrganizationInvitation,
  updateOrganizationJoinPolicy,
  type OrganizationInvitation as Invitation,
  type OrganizationJoinApplication as Application,
  type OrganizationTeacherOption as Teacher,
} from '@/features/organization-account'
import { Button } from '@/components/ui/Button'
import { DataTable, type DataTableColumn } from '@/components/ui/DataTable'
import { FormDialog } from '@/components/ui/Dialogs'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { Toolbar } from '@/components/ui/Toolbar'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/features/auth'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import styles from './OrganizationJoinManagement.module.css'
import { membershipStatusLabel } from '@/lib/humanPresentation'
import { publicErrorMessage } from '@/lib/humanErrors'
import { RegistrationInvitationManagement } from './RegistrationInvitationManagement'

export function JoinApplicationsManagement({ organizationId, isPrincipal, initialApplicationId, onOpenSettings }: { organizationId: string; isPrincipal: boolean; initialApplicationId?: string | null; onOpenSettings?: () => void }) {
  const toast = useToast()
  const { user } = useAuth()
  const terms = getOrganizationTerms(user?.organizationType)
  const [items, setItems] = useState<Application[]>([]), [loading, setLoading] = useState(true), [selected, setSelected] = useState<Application | null>(null)
  const [applicationPage, setApplicationPage] = useState(1), [applicationTotal, setApplicationTotal] = useState(0)
  const [applicationStatus, setApplicationStatus] = useState<'pending' | 'approved' | 'rejected' | 'cancelled' | 'all'>('pending')
  const applicationPageSize = 20
  const [listError, setListError] = useState(''), [policyError, setPolicyError] = useState(''), [teacherError, setTeacherError] = useState('')
  const [teachers, setTeachers] = useState<Teacher[]>([]), [saving, setSaving] = useState(false)
  const [joinPolicy, setJoinPolicy] = useState<string | null>(null)
  const [form, setForm] = useState({ relationType: '', name: '', enrollmentYear: '', title: '', headTeacherMembershipId: '', decisionMessage: '', internalReviewNote: '' })
  const selectApplication = (item: Application) => {
    const profile = item.profileData || {}
    setSelected(item)
    setForm({ relationType: item.requestedRelationType, name: item.realName, enrollmentYear: String(profile.enrollmentYear || ''), title: String(profile.title || ''), headTeacherMembershipId: '', decisionMessage: '', internalReviewNote: '' })
  }
  const load = useCallback(async (page = 1) => {
    setLoading(true)
    setListError('')
    try {
      const response = await getOrganizationJoinApplications(organizationId, { status: applicationStatus, page, pageSize: applicationPageSize })
      setItems(response.items)
      setApplicationPage(response.page)
      setApplicationTotal(response.total)
      const linkedApplication = initialApplicationId && !selected ? response.items.find(item => String(item.id) === initialApplicationId) : undefined
      if (linkedApplication) selectApplication(linkedApplication)
    } catch (error) {
      const message = errorMessage(error, '申请列表加载失败')
      setListError(message); toast.error(message)
    } finally { setLoading(false) }
  }, [applicationStatus, initialApplicationId, organizationId, selected, toast])
  const loadPolicy = useCallback(async () => {
    setPolicyError('')
    try { setJoinPolicy((await getOrganizationCampus(organizationId)).joinPolicy) }
    catch (error) { setJoinPolicy(null); setPolicyError(errorMessage(error, '加入设置加载失败')) }
  }, [organizationId])
  const loadTeachers = useCallback(async () => {
    setTeacherError('')
    try { setTeachers((await getOrganizationTeacherOptions(organizationId)).data.map(item => ({ membershipId: String(item.membershipId), name: item.name }))) }
    catch (error) { const message = errorMessage(error, terms.coach + '列表加载失败'); setTeacherError(message); toast.error(message) }
  }, [organizationId, terms.coach, toast])
  useEffect(() => { void load(); void loadPolicy(); if (isPrincipal) void loadTeachers() }, [isPrincipal, load, loadPolicy, loadTeachers])
  const open = (item: Application) => selectApplication(item)
  const quickApprove = async (item: Application) => {
    if (item.status !== 'pending' || item.requestedRole !== 'student' || saving) return
    setSaving(true)
    try {
      await decideOrganizationJoinApplication(organizationId, String(item.id), 'approve', {
        relationType: item.requestedRelationType,
        headTeacherMembershipId: null,
        profile: item.requestedRole === 'student'
          ? { name: item.realName, enrollmentYear: Number(item.profileData?.enrollmentYear) || null }
          : { name: item.realName, title: String(item.profileData?.title || '') },
        decisionMessage: '',
        internalReviewNote: '',
      })
      toast.success('已一键通过申请')
      await load(applicationPage)
    } catch (error) {
      toast.error(errorMessage(error, '一键审批失败'))
    } finally { setSaving(false) }
  }
  const decide = async (decision: 'approve' | 'reject') => {
    if (!selected) return
    setSaving(true)
    try {
      await decideOrganizationJoinApplication(organizationId, String(selected.id), decision, { relationType: form.relationType, headTeacherMembershipId: form.headTeacherMembershipId || null, profile: selected.requestedRole === 'student' ? { name: form.name, enrollmentYear: Number(form.enrollmentYear) || null } : { name: form.name, title: form.title }, decisionMessage: form.decisionMessage, internalReviewNote: form.internalReviewNote })
      toast.success(decision === 'approve' ? '申请已通过' : '申请已拒绝'); setSelected(null); await load(applicationPage)
    } catch (error) { toast.error(errorMessage(error, '审核失败')) }
    finally { setSaving(false) }
  }
  const columns: DataTableColumn<Application>[] = [
    { key: 'applicant', label: '申请人', render: item => <span><strong>{item.realName}</strong><small className={styles.secondary}>{item.User.username}</small></span> },
    { key: 'role', label: '身份', render: item => item.requestedRole === 'teacher' ? terms.coach : terms.learner },
    { key: 'message', label: '申请说明', render: item => item.message || '—' },
    { key: 'createdAt', label: '申请时间', render: item => new Date(item.createdAt).toLocaleString('zh-CN') },
    { key: 'status', label: '状态', render: item => membershipStatusLabel(item.status) },
  ]
  const emptyText = joinPolicy === 'closed' ? '当前已关闭申请与普通成员邀请' : joinPolicy === 'invite_only' ? '当前仅限邀请，不接收用户主动申请' : joinPolicy === 'approval' ? '当前接收主动申请，审核通过后加入组织' : '加入策略暂时无法读取'
  const applicationEmptyText = applicationStatus === 'pending' ? emptyText : '暂无符合条件的历史申请'
  return <div className={styles.root}>{listError && <div className={styles.summary} role="alert"><span>{listError}，没有将读取失败显示成“暂无申请”。</span><Button variant="secondary" size="sm" onClick={() => void load()}>重试申请列表</Button></div>}{policyError && <div className={styles.summary} role="alert"><span>{policyError}</span><Button variant="secondary" size="sm" onClick={() => void loadPolicy()}>重试加入设置</Button></div>}{teacherError && <div className={styles.summary} role="alert"><span>{teacherError}，审核{terms.learner}时暂不能指定负责{terms.coach}。</span><Button variant="secondary" size="sm" onClick={() => void loadTeachers()}>重试{terms.coach}列表</Button></div>}{isPrincipal && joinPolicy && <div className={styles.notice}><span>{emptyText}</span>{onOpenSettings && <Button variant="secondary" size="sm" onClick={onOpenSettings}>调整加入设置</Button>}</div>}<Toolbar variant="filters" className={styles.filterToolbar}><FormField label="申请状态"><Select value={applicationStatus} onChange={event => { setApplicationPage(1); setApplicationStatus(event.target.value as typeof applicationStatus) }}><option value="pending">待处理</option><option value="approved">已通过</option><option value="rejected">已拒绝</option><option value="cancelled">已撤回</option><option value="all">全部</option></Select></FormField></Toolbar>{(!listError || items.length > 0) && <DataTable data={items} columns={columns} loading={loading} emptyText={applicationEmptyText} emptyCompact actions={item => item.status === 'pending' ? <div className={styles.dialogActions}>{item.requestedRole === 'student' && <Button size="sm" onClick={() => void quickApprove(item)} disabled={saving}>一键通过</Button>}<Button variant="secondary" size="sm" onClick={() => open(item)} disabled={saving}>审核</Button></div> : <Button variant="secondary" size="sm" onClick={() => open(item)}>查看</Button>} />}
    {applicationTotal > applicationPageSize && <div className={styles.toolbar}><span className={styles.secondary}>共 {applicationTotal} 条申请，第 {applicationPage} / {Math.ceil(applicationTotal / applicationPageSize)} 页</span><div className={styles.dialogActions}><Button variant="secondary" size="sm" disabled={applicationPage <= 1 || loading} onClick={() => void load(applicationPage - 1)}>上一页</Button><Button variant="secondary" size="sm" disabled={applicationPage >= Math.ceil(applicationTotal / applicationPageSize) || loading} onClick={() => void load(applicationPage + 1)}>下一页</Button></div></div>}
    <FormDialog isOpen={Boolean(selected)} onClose={() => setSelected(null)} title="加入申请" description={selected ? `${selected.realName}（${selected.User.username}）` : ''} size="md" loading={saving} footer={<div className={styles.dialogActions}><Button variant="secondary" disabled={saving} onClick={() => setSelected(null)}>取消</Button>{selected?.status === 'pending' && <><Button variant="danger" disabled={saving} onClick={() => void decide('reject')}>拒绝</Button><Button disabled={saving} onClick={() => void decide('approve')}>同意加入</Button></>}</div>}>
      {selected && <div className={styles.form}><div className={styles.summary}><span>申请身份：{selected.requestedRole === 'teacher' ? terms.coach : terms.learner}</span><span>申请说明：{selected.message || '无'}</span></div><label>真实姓名<Input value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} /></label><label>成员类型<Select value={form.relationType} onChange={event => setForm(current => ({ ...current, relationType: event.target.value }))}>{selected.requestedRole === 'student' ? <><option value="enrolled">{terms.organization}{terms.learner}</option><option value="preselected">预选{terms.learner}</option></> : <><option value="employee">{terms.organization}{terms.coach}</option><option value="external_coach">外聘{terms.coach}</option></>}</Select></label>{selected.requestedRole === 'student' ? <><label>入学年份<Input inputMode="numeric" value={form.enrollmentYear} onChange={event => setForm(current => ({ ...current, enrollmentYear: event.target.value }))} /></label>{isPrincipal && <label>负责{terms.coach}<Select value={form.headTeacherMembershipId} onChange={event => setForm(current => ({ ...current, headTeacherMembershipId: event.target.value }))}><option value="">暂不指定</option>{teachers.map(item => <option value={item.membershipId} key={item.membershipId}>{item.name}</option>)}</Select></label>}</> : <label>学科 / 职务<Input value={form.title} onChange={event => setForm(current => ({ ...current, title: event.target.value }))} /></label>}<label>申请人可见说明<Textarea rows={3} value={form.decisionMessage} onChange={event => setForm(current => ({ ...current, decisionMessage: event.target.value }))} /></label><label>内部审核备注<Textarea rows={3} value={form.internalReviewNote} onChange={event => setForm(current => ({ ...current, internalReviewNote: event.target.value }))} /></label></div>}
    </FormDialog>
  </div>
}

export function OrganizationInvitationsManagement({ organizationId, isPrincipal }: { organizationId: string; isPrincipal: boolean }) {
  const toast = useToast()
  const { user } = useAuth()
  const terms = getOrganizationTerms(user?.organizationType), [items, setItems] = useState<Invitation[]>([]), [loading, setLoading] = useState(true), [open, setOpen] = useState(false), [saving, setSaving] = useState(false)
  const [invitationPage, setInvitationPage] = useState(1), [invitationTotal, setInvitationTotal] = useState(0)
  const invitationPageSize = 20
  const [listError, setListError] = useState(''), [policyError, setPolicyError] = useState('')
  const [form, setForm] = useState({ username: '', memberRole: 'student', relationType: 'enrolled', message: '' })
  const [joinPolicy, setJoinPolicy] = useState<string | null>(null)
  const load = useCallback(async (page = 1) => { setLoading(true); setListError(''); try { const response = await getOrganizationInvitations(organizationId, { page, pageSize: invitationPageSize }); setItems(response.items); setInvitationPage(response.page); setInvitationTotal(response.total) } catch (error) { const message = errorMessage(error, '邀请列表加载失败'); setListError(message); toast.error(message) } finally { setLoading(false) } }, [invitationPageSize, organizationId, toast])
  const loadPolicy = useCallback(async () => { setPolicyError(''); try { setJoinPolicy((await getOrganizationCampus(organizationId)).joinPolicy) } catch (error) { setJoinPolicy(null); setPolicyError(errorMessage(error, '加入设置加载失败')) } }, [organizationId])
  useEffect(() => { void load(); void loadPolicy() }, [load, loadPolicy])
  const invite = async () => { setSaving(true); try { await createOrganizationInvitation(organizationId, { ...form, memberRole: form.memberRole as 'student' | 'teacher' }); toast.success('邀请已发送'); setOpen(false); setForm({ username: '', memberRole: 'student', relationType: 'enrolled', message: '' }); await load(invitationPage) } catch (error) { toast.error(errorMessage(error, '邀请失败')) } finally { setSaving(false) } }
  const revoke = async (id: string) => { try { await revokeOrganizationInvitation(organizationId, id); await load(invitationPage) } catch (error) { toast.error(errorMessage(error, '撤回失败')) } }
  const columns: DataTableColumn<Invitation>[] = [{ key: 'username', label: '用户', render: item => item.User?.username || '—' }, { key: 'role', label: '身份', render: item => item.memberRole === 'teacher' ? terms.coach : terms.learner }, { key: 'createdAt', label: '邀请时间', render: item => new Date(item.createdAt).toLocaleString('zh-CN') }, { key: 'expiresAt', label: '有效期', render: item => item.expiresAt ? new Date(item.expiresAt).toLocaleString('zh-CN') : '长期' }, { key: 'status', label: '状态', render: item => membershipStatusLabel(item.status) }]
  return <div className={styles.root}>{listError && <div className={styles.summary} role="alert"><span>{listError}，没有将读取失败显示成“暂无邀请”。</span><Button variant="secondary" size="sm" onClick={() => void load()}>重试邀请列表</Button></div>}{policyError && <div className={styles.summary} role="alert"><span>{policyError}</span><Button variant="secondary" size="sm" onClick={() => void loadPolicy()}>重试加入设置</Button></div>}<div className={styles.toolbar}><Button onClick={() => setOpen(true)} disabled={!joinPolicy || joinPolicy === 'closed'}>邀请成员</Button>{joinPolicy === 'closed' && <span className={styles.secondary}>当前加入设置禁止发送新邀请</span>}{!joinPolicy && <span className={styles.secondary}>加入设置尚未加载，暂不能发送邀请</span>}</div>{(!listError || items.length > 0) && <DataTable data={items} columns={columns} loading={loading} emptyText="暂无邀请记录" actions={item => item.status === 'pending' ? <Button variant="secondary" size="sm" onClick={() => void revoke(String(item.id))}>撤回</Button> : null} />}
    {invitationTotal > invitationPageSize && <div className={styles.toolbar}><span className={styles.secondary}>共 {invitationTotal} 条邀请，第 {invitationPage} / {Math.ceil(invitationTotal / invitationPageSize)} 页</span><div className={styles.dialogActions}><Button variant="secondary" size="sm" disabled={invitationPage <= 1 || loading} onClick={() => void load(invitationPage - 1)}>上一页</Button><Button variant="secondary" size="sm" disabled={invitationPage >= Math.ceil(invitationTotal / invitationPageSize) || loading} onClick={() => void load(invitationPage + 1)}>下一页</Button></div></div>}
    <RegistrationInvitationManagement organizationId={organizationId} isPrincipal={isPrincipal} />
    <FormDialog isOpen={open} onClose={() => setOpen(false)} onSubmit={() => void invite()} title={'邀请加入' + terms.organization} size="md" submitText="发送邀请" loading={saving} dirty={Boolean(form.username || form.message)}><div className={styles.form}><label>用户名<Input value={form.username} onChange={event => setForm(current => ({ ...current, username: event.target.value }))} /></label>{isPrincipal && <label>成员身份<Select value={form.memberRole} onChange={event => setForm(current => ({ ...current, memberRole: event.target.value, relationType: event.target.value === 'teacher' ? 'employee' : 'enrolled' }))}><option value="student">{terms.learner}</option><option value="teacher">{terms.coach}</option></Select></label>}<label>成员类型<Select value={form.relationType} onChange={event => setForm(current => ({ ...current, relationType: event.target.value }))}>{form.memberRole === 'teacher' ? <><option value="employee">{terms.organization}{terms.coach}</option><option value="external_coach">外聘{terms.coach}</option></> : <><option value="enrolled">{terms.organization}{terms.learner}</option><option value="preselected">预选{terms.learner}</option></>}</Select></label><label>邀请说明<Textarea rows={4} value={form.message} onChange={event => setForm(current => ({ ...current, message: event.target.value }))} /></label></div></FormDialog>
  </div>
}

export function OrganizationJoinSettings({ organizationId }: { organizationId: string }) {
  const toast = useToast()
  const [joinPolicy, setJoinPolicy] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const load = useCallback(async () => {
    setLoading(true); setLoadError('')
    try { setJoinPolicy((await getOrganizationCampus(organizationId)).joinPolicy) }
    catch (error) { setJoinPolicy(null); setLoadError(errorMessage(error, '加入设置加载失败')) }
    finally { setLoading(false) }
  }, [organizationId])
  useEffect(() => { void load() }, [load])
  const save = async () => { if (!joinPolicy) return; setSaving(true); try { await updateOrganizationJoinPolicy(organizationId, joinPolicy as 'open' | 'approval' | 'invite_only' | 'closed'); toast.success('加入设置已更新') } catch (error) { toast.error(errorMessage(error, '加入设置更新失败')) } finally { setSaving(false) } }
  if (loadError) return <div className={styles.root}><div className={styles.summary} role="alert"><span>{loadError}，当前策略未知，未使用默认值代替。</span><Button variant="secondary" onClick={() => void load()}>重新加载加入设置</Button></div></div>
  return <div className={styles.root}><div className={styles.form}><label>加入策略<Select value={joinPolicy || ''} disabled={loading || saving} onChange={event => setJoinPolicy(event.target.value)}><option value="open">开放注册，直接加入</option><option value="approval">提交申请，审核后加入</option><option value="invite_only">仅限一次性邀请</option><option value="closed">关闭加入</option></Select></label><div className={styles.summary}>{joinPolicy === 'open' ? '用户注册后会直接加入组织，不需要审核。' : joinPolicy === 'approval' ? '用户可以提交加入申请，管理员审核通过后才会加入。' : joinPolicy === 'closed' ? '禁止新的主动申请和普通成员邀请，现有成员不受影响。' : '用户不能主动申请，只能处理组织发出的邀请。'}</div><Button onClick={() => void save()} loading={saving} disabled={loading}>保存加入设置</Button></div></div>
}

const errorMessage = publicErrorMessage
