'use client'

import { useCallback, useEffect, useState } from 'react'
import { Building2, Search } from 'lucide-react'
import type { MyOrganizations, OrganizationCreationApplication, OrganizationDirectoryItem, OrganizationRelation, OrganizationType } from '@oi-manager/contracts'
import { createClientUUID } from '@/lib/uuid'
import { Button } from '@/components/ui/Button'
import { FormDialog } from '@/components/ui/Dialogs'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Empty } from '@/components/ui/Empty'
import { useToast } from '@/components/ui/Toast'
import { RegionSelector } from '@/components/business/RegionSelector'
import { OrganizationBrandingFields } from '@/features/organization-branding'
import {
  cancelOrganizationApplication, cancelOrganizationJoinApplication,
  createOrganizationApplication, createOrganizationJoinApplication,
  getMyOrganizationCreationApplications, getMyOrganizations,
  respondOrganizationInvitation, searchOrganizations,
} from '../api/organizationAccountApi'
import styles from './PersonalOrganizationsPage.module.css'
import { getOrganizationTerms } from '@/lib/organizationTerms'

type CreationForm = {
  organizationType: OrganizationType
  name: string; shortName: string
  schoolType: '' | '小学' | '初中' | '高中' | '小学+初中' | '初中+高中' | '小学+初中+高中'
  schoolNature: '' | '公办' | '民办' | '其他'
  educationSystem: '6-3-3' | '5-4-3'
  educationFocus: string; focus: string
  province: string; city: string; district: string; applicantRealName: string; applicantTitle: string
  contactPerson: string; contactPhone: string; contactEmail: string; description: string; evidenceNote: string
  avatarFileId: number | null; logoFileId: number | null; bannerFileId: number | null
}

const emptyCreationForm: CreationForm = {
  organizationType: 'school',
  name: '', shortName: '', schoolType: '', schoolNature: '', educationSystem: '6-3-3',
  province: '', city: '', district: '', applicantRealName: '', applicantTitle: '',
  educationFocus: '', focus: '',
  contactPerson: '', contactPhone: '', contactEmail: '', description: '', evidenceNote: '',
  avatarFileId: null, logoFileId: null, bannerFileId: null,
}

const organizationTypeLabel = (type: OrganizationType) => type === 'school' ? '学校' : type === 'training_institution' ? '培训机构' : '教练工作室'

const relationLabel = (item: OrganizationRelation) => { const terms = getOrganizationTerms(item.Organization.type); return item.memberRole === 'teacher' ? terms.coach : item.memberRole === 'school_principal' ? terms.owner : item.memberRole === 'organization_admin' ? terms.owner : item.requestedRole === 'teacher' ? '申请' + terms.coach : terms.learner }

export default function PersonalOrganizationsPage() {
  const toast = useToast()
  const [tab, setTab] = useState('mine')
  const [mine, setMine] = useState<MyOrganizations>({ memberships: [], applications: [], invitations: [] })
  const [organizations, setOrganizations] = useState<OrganizationDirectoryItem[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [mineError, setMineError] = useState('')
  const [creationError, setCreationError] = useState('')
  const [directoryError, setDirectoryError] = useState('')
  const [selected, setSelected] = useState<OrganizationDirectoryItem | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [form, setForm] = useState<{ requestedRole: 'student' | 'teacher'; requestedRelationType: 'enrolled' | 'preselected' | 'employee' | 'external_coach'; realName: string; enrollmentYear: string; title: string; message: string }>({ requestedRole: 'student', requestedRelationType: 'enrolled', realName: '', enrollmentYear: '', title: '', message: '' })
  const [creationApplications, setCreationApplications] = useState<OrganizationCreationApplication[]>([])
  const [creationOpen, setCreationOpen] = useState(false)
  const [creationResult, setCreationResult] = useState<OrganizationCreationApplication | null>(null)
  const [creationForm, setCreationForm] = useState(emptyCreationForm)
  const selectedTerms = getOrganizationTerms(selected?.type)
  const [creationSubmitting, setCreationSubmitting] = useState(false)

  const loadMine = useCallback(async () => {
    setMineError('')
    try { setMine(await getMyOrganizations()) }
    catch { setMineError('我的组织加载失败，请重新加载'); toast.error('我的组织加载失败') }
  }, [toast])
  const loadCreationApplications = useCallback(async () => {
    setCreationError('')
    try { setCreationApplications((await getMyOrganizationCreationApplications()).items) }
    catch { setCreationError('创建申请加载失败，请重新加载'); toast.error('创建申请加载失败') }
  }, [toast])
  const searchDirectory = useCallback(async (term: string) => {
    setLoading(true)
    setDirectoryError('')
    try { setOrganizations((await searchOrganizations(term)).items) }
    catch { setDirectoryError('组织列表加载失败，请重新搜索'); toast.error('组织列表加载失败') }
    finally { setLoading(false) }
  }, [toast])
  const search = useCallback(() => searchDirectory(query), [query, searchDirectory])
  useEffect(() => { void Promise.all([loadMine(), loadCreationApplications(), searchDirectory('')]) }, [loadCreationApplications, loadMine, searchDirectory])

  const openCreation = () => {
    setCreationForm(emptyCreationForm)
    setCreationResult(null)
    setCreationOpen(true)
  }
  const submitCreation = async () => {
    const region = [creationForm.province, creationForm.city, creationForm.district].filter(Boolean).join('/')
    const schoolType = creationForm.schoolType
    const schoolIncomplete = creationForm.organizationType === 'school' && (!schoolType || !creationForm.district)
    if (!creationForm.name.trim() || schoolIncomplete || !creationForm.applicantRealName.trim() || creationForm.description.trim().length < 20) {
      return toast.error('请完整填写必填信息，申请说明不少于 20 字')
    }
    if (!creationForm.avatarFileId || (!creationForm.logoFileId && !creationForm.bannerFileId)) return toast.error('请上传组织头像，以及横向 LOGO 或横向横幅')
    setCreationSubmitting(true)
    const { schoolType: _schoolType, ...creationPayload } = creationForm
    const response = await createOrganizationApplication({
      ...creationPayload,
      ...(creationForm.organizationType === 'school' && schoolType ? { schoolType, region } : {}),
      avatarFileId: creationForm.avatarFileId, logoFileId: creationForm.logoFileId || undefined, bannerFileId: creationForm.bannerFileId || undefined,
    }, createClientUUID())
    setCreationSubmitting(false)
    if (!response.ok) return toast.error(response.error.userMessage || '申请提交失败')
    setCreationResult(response.data)
    await loadCreationApplications()
  }
  const cancelCreation = async (id: string) => {
    const response = await cancelOrganizationApplication(id, createClientUUID())
    if (!response.ok) return toast.error(response.error.userMessage || '撤销失败')
    toast.success('已撤销创建申请')
    await loadCreationApplications()
  }

  const openApplication = (organization: OrganizationDirectoryItem) => {
    setSelected(organization)
    setForm({ requestedRole: 'student', requestedRelationType: 'enrolled', realName: '', enrollmentYear: '', title: '', message: '' })
  }
  const submit = async () => {
    if (!selected || !form.realName.trim()) return
    setSubmitting(true)
    const response = form.requestedRole === 'student'
      ? await createOrganizationJoinApplication({
        organizationId: String(selected.id), requestedRole: 'student', requestedRelationType: form.requestedRelationType as 'enrolled' | 'preselected',
        realName: form.realName, message: form.message, profileData: { enrollmentYear: Number(form.enrollmentYear) || null },
      })
      : await createOrganizationJoinApplication({
        organizationId: String(selected.id), requestedRole: 'teacher', requestedRelationType: form.requestedRelationType as 'employee' | 'external_coach',
        realName: form.realName, message: form.message, profileData: { title: form.title },
      })
    setSubmitting(false)
    if (!response.ok) return toast.error(response.error.userMessage || '申请提交失败')
    toast.success('申请已提交，组织审核后会通过站内消息通知你')
    setSelected(null)
    await Promise.all([loadMine(), search()])
  }
  const respond = async (id: string | number, action: 'accept' | 'decline') => {
    const response = await respondOrganizationInvitation(id, action)
    if (!response.ok) return toast.error(response.error.userMessage || '邀请处理失败')
    toast.success(action === 'accept' ? '已加入组织' : '已拒绝邀请')
    if (action === 'accept' && response.data.organizationId) return window.location.assign(`/org/${response.data.organizationId}/overview`)
    await loadMine()
  }
  const cancel = async (id: string | number) => {
    const response = await cancelOrganizationJoinApplication(id)
    if (!response.ok) return toast.error(response.error.userMessage || '撤销失败')
    await loadMine()
  }

  const organizationCard = (item: OrganizationDirectoryItem) => {
    const relation = item.relationship
    const typeLabel = organizationTypeLabel(item.type)
    const detail = item.type === 'school' ? [item.region?.replaceAll('/', ' · '), item.schoolNature, item.schoolType].filter(Boolean).join(' · ') : item.type === 'training_institution' ? item.educationFocus || '培训方向待完善' : item.focus || '工作室方向待完善'
    return <article className={styles.card} key={item.id}>
      <span className={styles.icon}><Building2 size={20} /></span>
      <div className={styles.cardBody}><strong>{item.name}</strong><span>{typeLabel} · {detail || `${typeLabel}资料待完善`}</span></div>
      {!relation && item.joinPolicy === 'open' && <span className={styles.success}>开放注册</span>}
      {!relation && item.joinPolicy === 'approval' && <span className={styles.pending}>提交申请</span>}
      {!relation && item.joinPolicy === 'invite_only' && <span className={styles.muted}>仅限邀请</span>}
      {!relation && item.joinPolicy === 'closed' && <span className={styles.muted}>暂不开放</span>}
      {relation?.type === 'membership' && <span className={styles.success}>已加入</span>}
      {relation?.type === 'application' && <span className={styles.pending}>审核中</span>}
      {relation?.type === 'invitation' && <Button variant="secondary" onClick={() => setTab('mine')}>处理邀请</Button>}
    </article>
  }

  return <PageFrame>
    <PageHeader title="我的组织" description="查看已加入的组织、处理邀请或申请加入新组织。">
      <Button onClick={openCreation}>+ 申请创建组织</Button>
    </PageHeader>
    <SegmentedControl label="组织页面" value={tab} onChange={setTab} items={[{ value: 'mine', label: '我的组织' }, { value: 'search', label: '查找组织' }]} />
    {tab === 'mine' ? <div className={styles.sections}>
      {mineError && <div className={styles.emptyAction} role="alert"><Empty title="我的组织加载失败" description="当前没有把请求失败显示成空列表，你可以重新加载。" /><Button variant="secondary" onClick={() => void loadMine()}>重新加载</Button></div>}
      {creationError && <div className={styles.emptyAction} role="alert"><Empty title="创建申请加载失败" /><Button variant="secondary" onClick={() => void loadCreationApplications()}>重新加载申请</Button></div>}
      {mine.invitations.filter(item => item.status === 'pending').length > 0 && <section><h2>待处理邀请</h2><div className={styles.list}>{mine.invitations.filter(item => item.status === 'pending').map(item => <article className={styles.card} key={item.id}><span className={styles.icon}><Building2 size={20} /></span><div className={styles.cardBody}><strong>{item.Organization.name}</strong><span>邀请你以{relationLabel(item)}身份加入</span></div><div className={styles.actions}><Button variant="secondary" onClick={() => void respond(item.id, 'decline')}>拒绝</Button><Button onClick={() => void respond(item.id, 'accept')}>接受</Button></div></article>)}</div></section>}
      {mine.applications.filter(item => item.status === 'pending').length > 0 && <section><h2>等待审核</h2><div className={styles.list}>{mine.applications.filter(item => item.status === 'pending').map(item => <article className={styles.card} key={item.id}><span className={styles.icon}><Building2 size={20} /></span><div className={styles.cardBody}><strong>{item.Organization.name}</strong><span>{relationLabel(item)} · {new Date(item.createdAt).toLocaleString('zh-CN')}</span></div><span className={styles.pending}>审核中</span><Button variant="secondary" onClick={() => void cancel(item.id)}>撤销申请</Button></article>)}</div></section>}
      {creationApplications.length > 0 && <section><h2>组织创建申请</h2><div className={styles.list}>{creationApplications.map(item => <article className={styles.card} key={item.id}><span className={styles.icon}><Building2 size={20} /></span><div className={styles.cardBody}><strong>{item.name}</strong><span>{item.region ? item.region.replaceAll('/', ' · ') : '—'} · {new Date(item.createdAt).toLocaleString('zh-CN')}{item.status === 'rejected' && item.decisionMessage ? ` · ${item.decisionMessage}` : ''}</span></div><span className={item.status === 'approved' ? styles.success : styles.pending}>{item.status === 'pending' ? '审核中' : item.status === 'approved' ? '已通过 · 已创建' : item.status === 'rejected' ? '已拒绝' : '已撤销'}</span>{item.status === 'pending' && <Button variant="secondary" onClick={() => void cancelCreation(String(item.id))}>撤销</Button>}{item.status === 'approved' && item.createdOrganizationId && <Button onClick={() => window.location.assign(`/org/${item.createdOrganizationId}/overview`)}>进入组织</Button>}</article>)}</div></section>}
      <section><h2>已加入</h2>{mine.memberships.filter(item => item.status === 'active').length ? <div className={styles.list}>{mine.memberships.filter(item => item.status === 'active').map(item => <article className={styles.card} key={item.id}><span className={styles.icon}><Building2 size={20} /></span><div className={styles.cardBody}><strong>{item.Organization.name}</strong><span>{relationLabel(item)}</span></div><Button onClick={() => window.location.assign(`/org/${item.Organization.id}/overview`)}>进入</Button></article>)}</div> : mineError ? null : <Empty title="尚未加入组织" description="你可以查找组织并提交加入申请。" />}</section>
    </div> : <section className={styles.searchSection}>
      <div className={styles.toolbar}><Input value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void search() }} placeholder="输入组织名称、简称或地区" aria-label="搜索组织" /><Button icon={<Search size={16} />} onClick={() => void search()}>搜索</Button></div>
      {loading ? <p className={styles.muted} role="status">正在加载组织…</p> : directoryError ? <div className={styles.emptyAction} role="alert"><Empty title="组织列表加载失败" description="没有将网络错误显示成“没有找到组织”。" /><Button variant="secondary" onClick={() => void search()}>重新搜索</Button></div> : organizations.length ? <div className={styles.list}>{organizations.map(organizationCard)}</div> : <div className={styles.emptyAction}><Empty title="没有找到匹配的组织" description="请确认组织确实不存在，再申请创建。" /><Button variant="secondary" onClick={openCreation}>申请创建组织</Button></div>}
    </section>}
    <FormDialog isOpen={Boolean(selected)} onClose={() => setSelected(null)} onSubmit={() => void submit()} title="申请加入" description={selected?.name} size="md" submitText="提交申请" loading={submitting} dirty={Boolean(form.realName || form.message)}>
      <div className={styles.form}>
        <label>申请身份<Select value={form.requestedRole} onChange={event => { const requestedRole = event.target.value as 'student' | 'teacher'; setForm(current => ({ ...current, requestedRole, requestedRelationType: requestedRole === 'teacher' ? 'employee' : 'enrolled' })) }}><option value="student">{selectedTerms.learner}</option><option value="teacher">{selectedTerms.coach}</option></Select></label>
        <label>真实姓名<Input value={form.realName} onChange={event => setForm(current => ({ ...current, realName: event.target.value }))} maxLength={80} /></label>
        <label>申请类型<Select value={form.requestedRelationType} onChange={event => setForm(current => ({ ...current, requestedRelationType: event.target.value as typeof current.requestedRelationType }))}>{form.requestedRole === 'student' ? <><option value="enrolled">{selectedTerms.organization}{selectedTerms.learner}</option><option value="preselected">预选{selectedTerms.learner}</option></> : <><option value="employee">{selectedTerms.organization}{selectedTerms.coach}</option><option value="external_coach">外聘{selectedTerms.coach}</option></>}</Select></label>
        {form.requestedRole === 'student' ? <label>入学年份<Input inputMode="numeric" value={form.enrollmentYear} onChange={event => setForm(current => ({ ...current, enrollmentYear: event.target.value }))} /></label> : <label>学科 / 职务<Input value={form.title} onChange={event => setForm(current => ({ ...current, title: event.target.value }))} /></label>}
        <label>申请说明<Textarea value={form.message} onChange={event => setForm(current => ({ ...current, message: event.target.value }))} maxLength={1000} rows={5} /></label>
      </div>
    </FormDialog>
    <FormDialog isOpen={creationOpen} onClose={() => setCreationOpen(false)} onSubmit={creationResult ? undefined : () => void submitCreation()} title="申请创建组织" description="审核通过后，你将成为该组织的负责人。" size="lg" submitText="提交申请" loading={creationSubmitting} dirty={!creationResult && JSON.stringify(creationForm) !== JSON.stringify(emptyCreationForm)} footer={creationResult ? <Button onClick={() => setCreationOpen(false)}>完成</Button> : undefined}>
      {creationResult ? <div className={styles.resultState}><span className={styles.success}>已提交</span><h3>{creationResult.name}</h3><p>申请已保存，平台审核后会通过站内消息通知你。</p></div> : <div className={styles.form}>
        <label>组织类型 *<Select value={creationForm.organizationType} onChange={event => setCreationForm(current => ({ ...current, organizationType: event.target.value as OrganizationType }))}><option value="school">学校</option><option value="training_institution">培训机构</option><option value="coach_studio">教练工作室</option></Select></label>
        <OrganizationBrandingFields saveActionLabel="提交申请" enableBanner avatarFileId={creationForm.avatarFileId} logoFileId={creationForm.logoFileId} bannerFileId={creationForm.bannerFileId} onChange={(kind, fileId) => setCreationForm(current => ({ ...current, [kind === 'avatar' ? 'avatarFileId' : kind === 'logo' ? 'logoFileId' : 'bannerFileId']: fileId }))} />
        <label>组织正式名称 *<Input value={creationForm.name} onChange={event => setCreationForm(current => ({ ...current, name: event.target.value }))} maxLength={100} /></label>
        <label>组织简称<Input value={creationForm.shortName} onChange={event => setCreationForm(current => ({ ...current, shortName: event.target.value }))} maxLength={30} /></label>
        {creationForm.organizationType === 'school' ? <>
          <label>学校类型 *<Select value={creationForm.schoolType} onChange={event => setCreationForm(current => ({ ...current, schoolType: event.target.value as CreationForm['schoolType'] }))}><option value="">请选择</option>{['小学','初中','高中','小学+初中','初中+高中','小学+初中+高中'].map(value => <option key={value} value={value}>{value}</option>)}</Select></label>
          <label>学校性质<Select value={creationForm.schoolNature} onChange={event => setCreationForm(current => ({ ...current, schoolNature: event.target.value as CreationForm['schoolNature'] }))}><option value="">未选择</option><option value="公办">公办</option><option value="民办">民办</option><option value="其他">其他</option></Select></label>
          <label>学制<Select value={creationForm.educationSystem} onChange={event => setCreationForm(current => ({ ...current, educationSystem: event.target.value as CreationForm['educationSystem'] }))}><option value="6-3-3">6-3-3</option><option value="5-4-3">5-4-3</option></Select></label>
          <label>所在地区 *<RegionSelector province={creationForm.province} city={creationForm.city} district={creationForm.district} onProvinceChange={value => setCreationForm(current => ({ ...current, province: value }))} onCityChange={value => setCreationForm(current => ({ ...current, city: value }))} onDistrictChange={value => setCreationForm(current => ({ ...current, district: value }))} /></label>
        </> : <label>{creationForm.organizationType === 'training_institution' ? '培训方向' : '工作室方向'}<Input value={creationForm.organizationType === 'training_institution' ? creationForm.educationFocus : creationForm.focus} onChange={event => setCreationForm(current => ({ ...current, [current.organizationType === 'training_institution' ? 'educationFocus' : 'focus']: event.target.value }))} maxLength={120} /></label>}
        <label>负责人真实姓名 *<Input value={creationForm.applicantRealName} onChange={event => setCreationForm(current => ({ ...current, applicantRealName: event.target.value }))} maxLength={80} /></label>
        <label>职务<Input value={creationForm.applicantTitle} onChange={event => setCreationForm(current => ({ ...current, applicantTitle: event.target.value }))} maxLength={80} /></label>
        <label>联系人<Input value={creationForm.contactPerson} onChange={event => setCreationForm(current => ({ ...current, contactPerson: event.target.value }))} maxLength={80} /></label>
        <label>联系电话<Input value={creationForm.contactPhone} onChange={event => setCreationForm(current => ({ ...current, contactPhone: event.target.value }))} maxLength={30} /></label>
        <label>联系邮箱<Input type="email" value={creationForm.contactEmail} onChange={event => setCreationForm(current => ({ ...current, contactEmail: event.target.value }))} maxLength={160} /></label>
        <label>申请说明 *<Textarea value={creationForm.description} onChange={event => setCreationForm(current => ({ ...current, description: event.target.value }))} minLength={20} maxLength={2000} rows={6} placeholder="说明创建该组织的原因和使用计划（不少于 20 字）" /></label>
        <label>证明说明<Textarea value={creationForm.evidenceNote} onChange={event => setCreationForm(current => ({ ...current, evidenceNote: event.target.value }))} maxLength={2000} rows={4} placeholder="可选，请填写可供审核的文字说明" /></label>
      </div>}
    </FormDialog>
  </PageFrame>
}
