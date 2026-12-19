'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { createClientUUID } from '@/lib/uuid'
import { Button } from '@/components/ui/Button'
import { Table } from '@/components/ui/Table'
import { PageHeader } from '@/components/ui/PageHeader'
import { Badge } from '@/components/ui/Badge'
import { Pagination } from '@/components/ui/Pagination'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormDialog } from '@/components/ui/Dialogs'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import {
  decidePlatformOrganizationCreationApplication,
  getPlatformOrganizationCreationApplication,
  getPlatformOrganizationCreationApplications,
  getPlatformSchools,
  updatePlatformSchoolDirectoryStatus,
  type PlatformOrganizationCreationApplication as Application,
  type PlatformSchool as School,
} from '@/features/platform-organization'
import { ActionMenu, ActionMenuItem } from '@/components/management/ManagementList'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { genericStatusLabel } from '@/lib/humanPresentation'
import unifiedStyles from './page.unified.module.css'
import styles from './page.module.css'

const labels: Record<string, string> = { pending:'待审核', approved:'已通过', rejected:'已拒绝', cancelled:'已撤销' }
const applicationStatusLabel = (value: string) => labels[value] || '状态待确认'
const directoryLabels = { verified:'正式学校', pending:'待核验', hidden:'隐藏', legacy:'历史隔离' } as const

export default function AdminSchoolsPage() {
  const router = useRouter(); const pathname = usePathname(); const params = useSearchParams(); const toast = useToast()
  const tab = params.get('tab') === 'applications' ? 'applications' : 'schools'
  const [page,setPage] = useState(Number(params.get('page')) || 1); const [pageSize,setPageSize] = useState(20)
  const [status,setStatus] = useState(params.get('status') || 'pending'); const [query,setQuery] = useState(params.get('q') || '')
  const [directoryStatus,setDirectoryStatus] = useState<School['directoryStatus']>((params.get('directoryStatus') as School['directoryStatus']) || 'verified')
  const [schoolQuery,setSchoolQuery] = useState(params.get('schoolQ') || '')
  const [applications,setApplications] = useState<Application[]>([]); const [applicationTotal,setApplicationTotal] = useState(0)
  const [schools,setSchools] = useState<School[]>([]); const [schoolTotal,setSchoolTotal] = useState(0); const [schoolLoading,setSchoolLoading] = useState(false); const [schoolError,setSchoolError] = useState('')
  const [pending,setPending] = useState(0); const [applicationLoading,setApplicationLoading] = useState(false)
  const [selected,setSelected] = useState<Application|null>(null); const [decision,setDecision] = useState(''); const [note,setNote] = useState(''); const [reviewing,setReviewing] = useState(false)
  const [directorySchool,setDirectorySchool] = useState<School|null>(null); const [directoryTarget,setDirectoryTarget] = useState<School['directoryStatus']>('pending'); const [directoryReason,setDirectoryReason] = useState(''); const [directorySaving,setDirectorySaving] = useState(false)
  const setUrl = useCallback((next:Record<string,string|null>) => { const search = new URLSearchParams(params.toString()); Object.entries(next).forEach(([key,value]) => value ? search.set(key,value) : search.delete(key)); const href = `${pathname}${search.size ? `?${search}` : ''}`; if (typeof window !== 'undefined') window.history.replaceState(null, '', href); else router.replace(href, { scroll: false }) },[params,pathname,router])
  const openReview = useCallback((item:Application) => { setSelected(item); setDecision(item.decisionMessage || ''); setNote(item.internalReviewNote || ''); if (params.get('applicationId') !== String(item.id)) setUrl({applicationId:String(item.id)}) }, [params, setUrl])
  const reloadSchools = useCallback(async () => { setSchoolLoading(true); setSchoolError(''); try { const response=await getPlatformSchools({page,pageSize,directoryStatus,q:schoolQuery||undefined}); setSchools(response.data); setSchoolTotal(response.total) } catch(error) { const message=publicErrorMessage(error, '学校列表加载失败'); setSchoolError(message); toast.error(message) } finally { setSchoolLoading(false) } },[directoryStatus,page,pageSize,schoolQuery,toast])
  const loadApplications = useCallback(async () => { setApplicationLoading(true); try { const response=await getPlatformOrganizationCreationApplications({status, q:query, page, pageSize}); setApplications(response.items); setApplicationTotal(response.total); setPending(response.pending) } catch(error) { toast.error(publicErrorMessage(error, '加载失败')) } finally { setApplicationLoading(false) } },[page,pageSize,query,status,toast])
  useEffect(() => { if (tab === 'schools') void reloadSchools() },[reloadSchools,tab])
  useEffect(() => { if (tab === 'applications') void loadApplications() },[loadApplications,tab])
  useEffect(() => { if (tab === 'schools') void getPlatformOrganizationCreationApplications({status:'pending',pageSize:1}).then(response => setPending(response.pending)).catch(()=>undefined) },[tab])
  const applicationId = params.get('applicationId')
  useEffect(() => { if (!applicationId || tab !== 'applications') return; void getPlatformOrganizationCreationApplication(applicationId).then(openReview).catch(()=>toast.error('申请详情加载失败')) },[applicationId, openReview, tab, toast])
  const closeReview = () => { setSelected(null); setUrl({applicationId:null}) }
  const review = async (action:'approve'|'reject') => { if (!selected) return; if (action === 'reject' && !decision.trim()) return toast.error('请填写申请人可见的拒绝说明'); setReviewing(true); const response=await decidePlatformOrganizationCreationApplication(String(selected.id),action,{decisionMessage:decision,internalReviewNote:note},createClientUUID()); setReviewing(false); if(!response.ok)return toast.error(response.error.userMessage||'审核失败'); toast.success(action==='approve'?'已同意并创建学校':'已拒绝申请'); closeReview(); await loadApplications() }
  const openDirectoryChange=(school:School,target:School['directoryStatus'])=>{setDirectorySchool(school);setDirectoryTarget(target);setDirectoryReason('')}
  const saveDirectoryChange=async()=>{if(!directorySchool||!directoryReason.trim())return toast.error('请填写状态变更原因');setDirectorySaving(true);const response=await updatePlatformSchoolDirectoryStatus(String(directorySchool.id),{status:directoryTarget,reason:directoryReason,expectedUpdatedAt:directorySchool.updatedAt,confirmLegacy:directoryTarget==='legacy'});setDirectorySaving(false);if(!response.ok)return toast.error(response.error.userMessage||'状态更新失败');toast.success(`已更新为${directoryLabels[directoryTarget]}`);setDirectorySchool(null);await reloadSchools()}
  const total = tab === 'schools' ? schoolTotal : applicationTotal; const totalPages=Math.ceil(total/pageSize)
  const changeTab=(value:string)=>{setPage(1);setUrl({tab:value==='applications'?'applications':null,page:null,applicationId:null})}
  return <div className={unifiedStyles.u1}><main className={unifiedStyles.u2}>
    <PageHeader title="学校管理"><Button onClick={()=>router.push('/admin/schools/new')}>+ 直接创建学校</Button></PageHeader>
    <SegmentedControl label="学校管理页面" value={tab} onChange={changeTab} items={[{value:'schools',label:'学校列表'},{value:'applications',label:`创建申请${pending?` ${pending}`:''}`}]}/>
    {tab==='schools' ? schoolError ? <div className={unifiedStyles.u3}>{schoolError}</div> : <><div className={styles.schoolTools}><SegmentedControl label="学校目录状态" value={directoryStatus} onChange={value=>{setDirectoryStatus(value as School['directoryStatus']);setPage(1);setUrl({directoryStatus:value==='verified'?null:value,page:null})}} items={Object.entries(directoryLabels).map(([value,label])=>({value:value as School['directoryStatus'],label}))}/><div className={styles.schoolSearch}><Input value={schoolQuery} onChange={e=>setSchoolQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){setPage(1);setUrl({schoolQ:schoolQuery||null,page:null});void reloadSchools()}}} placeholder="搜索学校名称或负责人"/><Button onClick={()=>{setPage(1);setUrl({schoolQ:schoolQuery||null,page:null});void reloadSchools()}}>搜索</Button></div></div><Table data={schools} loading={schoolLoading} emptyText="暂无学校数据" columns={[
      {key:'name',label:'学校名称'},{key:'directoryStatus',label:'目录状态',render:s=><Badge variant={s.directoryStatus==='verified'?'success':s.directoryStatus==='legacy'?'error':s.directoryStatus==='pending'?'pending':'neutral'}>{directoryLabels[s.directoryStatus]}</Badge>},{key:'schoolType',label:'类型',render:s=>s.schoolType||'-'},{key:'region',label:'区域',render:s=>s.region||'-'},
      {key:'principal',label:'负责人',render:s=>s.principal?s.principal.name:<span className={unifiedStyles.u4}>待指派</span>},{key:'contactPerson',label:'联系人',render:s=>s.contactPerson||'-'},
      ...(directoryStatus==='legacy'?[{key:'references',label:'关联数据',render:(s:School)=>{const r=s.referenceSummary;return r?`成员 ${r.Membership} · 团队 ${r.Team} · 活动 ${r.Training} · 题单 ${r.ProblemList}`:'-'}}]:[]),
      {key:'status',label:'业务状态',render:s=><Badge variant={s.status==='active'?'success':'error'}>{s.status==='active'?'正常':'禁用'}</Badge>}
    ]} actions={s=><><Link prefetch={false} href={`/admin/schools/${s.id}`} className={unifiedStyles.u5}>查看</Link><ActionMenu><ActionMenuItem onClick={()=>router.push(`/admin/schools/${s.id}/edit`)}>编辑学校</ActionMenuItem>{s.directoryStatus==='legacy'?<ActionMenuItem onClick={()=>openDirectoryChange(s,'pending')}>恢复为待核验</ActionMenuItem>:<><ActionMenuItem onClick={()=>openDirectoryChange(s,s.directoryStatus==='verified'?'hidden':'verified')}>{s.directoryStatus==='verified'?'从目录隐藏':'设为正式学校'}</ActionMenuItem><ActionMenuItem danger onClick={()=>openDirectoryChange(s,'legacy')}>隔离历史学校</ActionMenuItem></>}</ActionMenu></>}/></>:<>
      <div className={styles.filters}><Select aria-label="申请状态" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);setUrl({status:e.target.value,page:null})}}><option value="pending">待审核</option><option value="approved">已通过</option><option value="rejected">已拒绝</option><option value="cancelled">已撤销</option></Select><Input value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){setUrl({q:query||null,page:null});void loadApplications()}}} placeholder="搜索学校、申请人或用户名"/><Button onClick={()=>{setUrl({q:query||null,page:null});void loadApplications()}}>搜索</Button></div>
      <Table data={applications} loading={applicationLoading} emptyText="暂无符合条件的创建申请" columns={[
        {key:'name',label:'学校名称'},{key:'applicantRealName',label:'申请人',render:i=>`${i.applicantRealName} (${i.Applicant.username})`},{key:'region',label:'地区',render:i=>i.region ? i.region.replaceAll('/',' · ') : '—'},{key:'schoolType',label:'类型'},
        {key:'status',label:'状态',render:i=><Badge variant={i.status==='approved'?'success':i.status==='rejected'?'error':'neutral'}>{applicationStatusLabel(i.status)}</Badge>},{key:'createdAt',label:'提交时间',render:i=>new Date(i.createdAt).toLocaleString('zh-CN')}
      ]} actions={i=><Button variant="secondary" size="sm" onClick={()=>openReview(i)}>{i.status==='pending'?'审核':'查看'}</Button>}/>
    </>}
    {totalPages>0&&<Pagination currentPage={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={v=>{setPage(v);setUrl({page:String(v)})}} onPageSizeChange={v=>{setPageSize(v);setPage(1)}} pageSizeOptions={[10,20,50,100]} showTotal showQuickJumper/>}
    <FormDialog isOpen={Boolean(selected)} onClose={closeReview} title={selected?.status==='pending'?'审核学校创建申请':'查看学校创建申请'} description={selected?.name} size="lg" loading={reviewing} dirty={Boolean(selected?.status==='pending'&&(decision||note))} footer={selected?.status==='pending'?<><Button variant="secondary" onClick={closeReview} disabled={reviewing}>取消</Button><Button variant="danger" onClick={()=>void review('reject')} disabled={reviewing}>拒绝申请</Button><Button onClick={()=>void review('approve')} loading={reviewing}>同意并创建学校</Button></>:<Button onClick={closeReview}>关闭</Button>}>
      {selected&&<div className={styles.review}><dl><dt>申请账号</dt><dd>{selected.Applicant.username} · {genericStatusLabel(selected.Applicant.status)}</dd><dt>负责人</dt><dd>{selected.applicantRealName}{selected.applicantTitle?` · ${selected.applicantTitle}`:''}</dd><dt>学校资料</dt><dd>{selected.schoolType || '—'} · {selected.region ? selected.region.replaceAll('/',' · ') : '—'}{selected.schoolNature?` · ${selected.schoolNature}`:''} · {selected.educationSystem || '—'}</dd><dt>联系方式</dt><dd>{[selected.contactPerson,selected.contactPhone,selected.contactEmail].filter(Boolean).join(' · ')||'未填写'}</dd><dt>申请说明</dt><dd>{selected.description}</dd><dt>证明说明</dt><dd>{selected.evidenceData?.note||'未填写'}</dd></dl>{selected.status==='pending'?<><label>申请人可见说明<Textarea value={decision} onChange={e=>setDecision(e.target.value)} rows={3} maxLength={1000}/></label><label>内部审核备注<Textarea value={note} onChange={e=>setNote(e.target.value)} rows={3} maxLength={2000}/></label></>:<><p><strong>审核结果：</strong>{applicationStatusLabel(selected.status)}</p>{selected.decisionMessage&&<p><strong>审核说明：</strong>{selected.decisionMessage}</p>}{selected.internalReviewNote&&<p><strong>内部备注：</strong>{selected.internalReviewNote}</p>}</>}</div>}
    </FormDialog>
    <FormDialog isOpen={Boolean(directorySchool)} onClose={()=>setDirectorySchool(null)} title="变更学校目录状态" description={directorySchool?.name} size="md" loading={directorySaving} dirty={Boolean(directoryReason)} footer={<><Button variant="secondary" onClick={()=>setDirectorySchool(null)} disabled={directorySaving}>取消</Button><Button variant={directoryTarget==='legacy'?'danger':'primary'} onClick={()=>void saveDirectoryChange()} loading={directorySaving}>确认变更</Button></>}>
      {directorySchool&&<div className={styles.directoryDialog}><p>当前状态：<strong>{directoryLabels[directorySchool.directoryStatus]}</strong>；目标状态：<strong>{directoryLabels[directoryTarget]}</strong></p>{directoryTarget==='legacy'&&<p className={styles.warning}>隔离后，该学校将从目录、个人组织和工作区移除，并停止申请和邀请；历史业务数据不会删除。</p>}<label>变更原因<Textarea value={directoryReason} onChange={e=>setDirectoryReason(e.target.value)} rows={4} maxLength={1000}/></label></div>}
    </FormDialog>
  </main></div>
}
