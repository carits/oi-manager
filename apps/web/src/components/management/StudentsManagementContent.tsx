'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import unifiedStyles from './StudentsManagementContent.unified.module.css'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { Button } from '@/components/ui/Button'
import { Table } from '@/components/ui/Table'
import { PageHeader } from '@/components/ui/PageHeader'
import { FormDialog } from '@/components/ui/Dialogs'
import { FormField } from '@/components/ui/FormField'
import { Pagination } from '@/components/ui/Pagination'
import { LoadError } from '@/components/ui/LoadError'
import { useModal } from '@/hooks/form/useModal'
import { useForm } from '@/hooks/form/useForm'
import { useAuth } from '@/features/auth'
import { useFeatureResource } from '@/hooks/data/useFeatureResource'
import { useListScrollRestoration } from '@/hooks/useListScrollRestoration'
import {
  archiveOrganizationStudent,
  restoreOrganizationStudent,
  createOrganizationStudent,
  getOrganizationStudentOptions,
  getOrganizationLearnerDetail,
  getOrganizationTeacherOptions,
  getLearnerCoachAssignments,
  assignLearnerCoach,
  endLearnerCoachAssignment,
  previewOrganizationLearnerImport,
  confirmOrganizationLearnerImport,
  updateOrganizationStudent,
  updateOrganizationStudentStatus,
} from '@/features/organization-account'
import { OrganizationContracts, type EndpointData } from '@oi-manager/contracts'
import { calculateStudentGrade } from '@/lib/grade'
import { getOrganizationTerms, organizationTypeLabel } from '@/lib/organizationTerms'
import { Badge } from '@/components/ui/Badge'
import { ActionMenu, ActionMenuItem, IdentityCell, ManagementToolbar, managementListStyles } from '@/components/management/ManagementList'

interface Teacher {
  id: string
  membershipId: string
  name: string
}

type StudentListData = EndpointData<typeof OrganizationContracts.studentOptions>
type Student = StudentListData['data'][number]

function positiveInt(value: string | null, fallback: number) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

export default function StudentsManagementContent() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { organizationId } = useParams<{ organizationId?: string }>()
  const { user, sessionKey } = useAuth()
  const terms = getOrganizationTerms(user?.organizationType)
  const toast = useToast()
  const [confirmState, setConfirmState] = useState<{ id: string; message: string; action: () => Promise<void> } | null>(null)
  const [teachers, setTeachers] = useState<Teacher[]>([])
  const [transferringStudent, setTransferringStudent] = useState<Student | null>(null)
  const [coachesStudent, setCoachesStudent] = useState<Student | null>(null)
  const [detailStudent, setDetailStudent] = useState<Student | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('')
  const [toastMsg, setToastMsg] = useState<string | null>(null)

  const isPrincipal = user?.organizationRole === 'school_principal' || user?.organizationRole === 'organization_admin'
  const canManageCoaches = isPrincipal
  const filters = useMemo(() => ({
    q: searchParams.get('q') || '',
    grade: searchParams.get('grade') || '',
    headTeacherMembershipId: searchParams.get('headTeacherMembershipId') || '',
    status: searchParams.get('status') || '',
  }), [searchParams])
  const pagination = useMemo(() => ({
    page: positiveInt(searchParams.get('page'), 1),
    pageSize: positiveInt(searchParams.get('pageSize'), 20),
  }), [searchParams])
  const filterParams = useMemo(() => ({ ...filters, ...pagination }), [filters, pagination])
  const locationKey = searchParams.toString()
  const resource = useFeatureResource(
    `organization-students:${locationKey}`,
    sessionKey && organizationId ? `${sessionKey}:${organizationId}` : null,
    () => {
      if (!organizationId) throw new Error('当前组织上下文无效')
      return getOrganizationStudentOptions(organizationId, filterParams)
    },
    { keepPreviousData: true },
  )
  const data = resource.data
  const refetch = resource.retry
  useListScrollRestoration(`${organizationId || 'unknown'}:students:${locationKey}`, Boolean(data && !resource.isLoading))
  const modal = useModal<Student>()
  const deleteItem = async (id: string, confirmMessage: string) => {
    if (!organizationId || !window.confirm(confirmMessage)) return false
    try {
      await archiveOrganizationStudent(organizationId, id)
      await refetch()
      return true
    } catch {
      toast.error('移出组织失败')
      return false
    }
  }

  // 禁用/恢复成员
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const toggleAccountStatus = async (studentId: string, currentStatus: string) => {
    const newStatus = currentStatus === 'disabled' ? 'active' : 'disabled'
    const action = newStatus === 'disabled' ? '禁用' : '启用'
    setConfirmState({
      id: studentId,
      message: `确定要${action}该学生账号吗？`,
      action: async () => {
        setTogglingId(studentId)
        try {
          if (!organizationId) throw new Error('当前组织上下文无效')
          await updateOrganizationStudentStatus(organizationId, studentId, newStatus)
          toast.success(`${action}成功`)
          refetch()
        } catch {
          toast.error(`${action}失败`)
        } finally {
          setTogglingId(null)
        }
      }
    })
  }

  // Toast 自动关闭
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToastMsg(null), 2500)
      return () => clearTimeout(timer)
    }
  }, [toast])



  // 获取教师列表（用于转移主教练）
  useEffect(() => {
    const fetchTeachers = async () => {
      if (!canManageCoaches) return
      try {
        if (!organizationId) return
        const result = await getOrganizationTeacherOptions(organizationId)
        setTeachers(result.data.map(item => ({ ...item, id: String(item.id), membershipId: String(item.membershipId) })))
      } catch (error) {
        console.error('Failed to fetch teachers:', error)
      }
    }
    void fetchTeachers()
  }, [canManageCoaches, organizationId])

  // 学生列表直接使用后端返回的数据（后端已根据 headTeacherId 筛选）
  const students = data?.data || []

  const total = data?.total || 0
  const totalPages = Math.ceil(total / pagination.pageSize)

  const navigateList = (changes: Record<string, string | number | null>, mode: 'push' | 'replace') => {
    const next = new URLSearchParams(searchParams.toString())
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '' || (key === 'page' && value === 1) || (key === 'pageSize' && value === 20)) next.delete(key)
      else next.set(key, String(value))
    }
    const query = next.toString()
    router[mode](`${pathname}${query ? `?${query}` : ''}`, { scroll: false })
  }

  const handlePageChange = (page: number) => navigateList({ page }, 'push')
  const handlePageSizeChange = (pageSize: number) => navigateList({ page: 1, pageSize }, 'replace')
  const updateFilter = (key: keyof typeof filters, value: string) => navigateList({ [key]: value, page: 1 }, 'replace')

  const gradeOptions = data?.filters?.grades || []

  // 转移主教练
  const handleConfirmTransfer = async () => {
    if (!transferringStudent || !selectedTeacherId) {
      toast.warning('请选择主教练')
      return
    }

    try {
      if (!organizationId) throw new Error('当前组织上下文无效')
      await assignLearnerCoach(organizationId, transferringStudent.membershipId, {
        learnerMembershipId: transferringStudent.membershipId,
        coachMembershipId: Number(selectedTeacherId),
        assignmentType: 'primary',
        expectedAssignmentVersion: transferringStudent.coachAssignmentVersion,
        reason: terms.learner + '管理中转移' + terms.coach,
      })
      toast.success('转移成功')
      setTransferringStudent(null)
      setSelectedTeacherId('')
      refetch()
    } catch (error) {
      toast.error('转移失败')
    }
  }

  return (
    <>
      <div className={managementListStyles.page}>
        <PageHeader title={terms.learner}>
          <div className={unifiedStyles.u1}>
            {canManageCoaches && <Button variant="secondary" onClick={() => setImportOpen(true)}>批量导入</Button>}
            <Button onClick={() => modal.open()}>添加{terms.learner}</Button>
          </div>
        </PageHeader>

        <ManagementToolbar total={total} noun={terms.learner} filters>
          <div className={managementListStyles.filterGrid}>
            <FormField label="搜索">
              <Input className={managementListStyles.search} value={filters.q} onChange={event => updateFilter('q', event.target.value)} placeholder="姓名或用户名" />
            </FormField>
            <FormField label="年级">
              <Select className={managementListStyles.select} value={filters.grade} onChange={event => updateFilter('grade', event.target.value)}><option value="">全部年级</option>{gradeOptions.map(grade => <option key={grade} value={grade}>{grade}</option>)}</Select>
            </FormField>
            {isPrincipal && <FormField label="主教练">
              <Select className={managementListStyles.select} value={filters.headTeacherMembershipId} onChange={event => updateFilter('headTeacherMembershipId', event.target.value)}><option value="">全部主教练</option>{teachers.map(teacher => <option key={teacher.id} value={teacher.membershipId}>{teacher.name}</option>)}</Select>
            </FormField>}
            <FormField label="状态">
              <Select className={managementListStyles.select} value={filters.status} onChange={event => updateFilter('status', event.target.value)}><option value="">全部状态</option><option value="active">正常</option><option value="disabled">已禁用</option><option value="archived">已归档</option></Select>
            </FormField>
          </div>
        </ManagementToolbar>
        {resource.error && !data ? <LoadError message={resource.error.userMessage} requestId={resource.error.requestId} onRetry={() => void resource.retry()} /> : <>
        {resource.refreshing && data && <p className={unifiedStyles.u8} role="status">正在更新{terms.learner}列表…</p>}
        {resource.error && <LoadError compact message={resource.error.userMessage} requestId={resource.error.requestId} onRetry={() => void resource.retry()} />}
        <Table
          data={students}
          loading={resource.isLoading}
          emptyText={'暂无' + terms.learner + '数据'}
          columns={[
            {
              key: 'name', label: terms.learner, width: '28%',
              render: (student) => <IdentityCell name={student.name} username={student.user?.username} avatar={student.user?.avatar} />
            },
            {
              key: 'rating', label: 'Rating', width: '12%',
              render: (student) => <span className={managementListStyles.rating}>{student.rating}</span>
            },
            {
              key: 'enrollmentYear', label: '年级', width: '12%',
              render: (student) => calculateStudentGrade(student)
            },
            {
              key: 'headTeacher', label: '主教练', width: '17%',
              render: (student) => {
                if (transferringStudent?.id === student.id) {
                  return (
                    <div className={unifiedStyles.u2}>
                      <Select aria-label="选择"
                        value={selectedTeacherId}
                        onChange={(e) => setSelectedTeacherId(e.target.value)}
                        className={unifiedStyles.u3}
                      >
                        <option value="">选择教练</option>
                        {teachers.map((teacher) => (
                          <option key={teacher.id} value={teacher.membershipId}>
                            {teacher.name}
                          </option>
                        ))}
                      </Select>
                      <Button size="sm" onClick={handleConfirmTransfer}>
                        确认
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setTransferringStudent(null)
                          setSelectedTeacherId('')
                        }}
                      >
                        取消
                      </Button>
                    </div>
                  )
                }
                return student.headTeacher?.name || '-'
              }
            },
            { key: 'status', label: '状态', width: '12%', render: student => { const status = student.status || student.user?.status; return <Badge variant={status === 'active' ? 'success' : 'neutral'} dot>{status === 'disabled' ? '已禁用' : status === 'archived' ? '已归档' : '正常'}</Badge> } }
          ]}
          actions={(student) => (
            <>
              <Button variant="text" onClick={() => modal.open(student)}>
                编辑
              </Button>
              <Button variant="text" onClick={() => organizationId && router.push(`/org/${organizationId}/learners/${student.membershipId}`)}>
                查看档案
              </Button>
              <ActionMenu>
                {(student.status || student.user?.status) === 'archived'
                  ? <ActionMenuItem onClick={async () => { if (!organizationId) return; try { await restoreOrganizationStudent(organizationId, String(student.id)); toast.success('学员已恢复'); refetch() } catch { toast.error('恢复失败') } }}>恢复归档学员</ActionMenuItem>
                  : <ActionMenuItem onClick={() => toggleAccountStatus(String(student.id), student.status || student.user?.status || 'active')}>{togglingId === String(student.id) ? '处理中...' : (student.status || student.user?.status) === 'disabled' ? '恢复成员' : '禁用成员'}</ActionMenuItem>}
                {isPrincipal && <ActionMenuItem onClick={() => { setTransferringStudent(student); setSelectedTeacherId(student.headTeacherMembershipId ? String(student.headTeacherMembershipId) : '') }}>转移主教练</ActionMenuItem>}
                {canManageCoaches && <ActionMenuItem onClick={() => setCoachesStudent(student)}>{'管理' + terms.coach + '归属'}</ActionMenuItem>}
                <ActionMenuItem danger onClick={() => deleteItem(String(student.id), ('确定要将该' + terms.learner + '移出组织吗？'))}>移出组织</ActionMenuItem>
              </ActionMenu>
            </>
          )}
        />

        {!resource.isLoading && (
          <Pagination
            currentPage={pagination.page}
            totalPages={totalPages}
            total={total}
            pageSize={pagination.pageSize}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
            pageSizeOptions={[10, 20, 50, 100]}
            showTotal={true}
            showQuickJumper={true}
          />
        )}
        </>}

        {importOpen && organizationId && (
          <StudentImportModal organizationId={organizationId} onClose={() => setImportOpen(false)} onSaved={() => { setImportOpen(false); refetch() }} />
        )}

        {detailStudent && organizationId && (
          <StudentDetailModal organizationId={organizationId} student={detailStudent} onClose={() => setDetailStudent(null)} />
        )}

        {coachesStudent && organizationId && (
          <CoachAssignmentModal
            organizationId={organizationId}
            student={coachesStudent}
            teachers={teachers}
            onClose={() => setCoachesStudent(null)}
            onSaved={() => { setCoachesStudent(null); refetch() }}
          />
        )}

        {modal.isOpen && (
          <StudentFormModal
            student={modal.data}
            organizationId={organizationId}
            onClose={modal.close}
            onSuccess={() => {
              modal.close()
              setToastMsg('保存成功')
              refetch()
            }}
          />
        )}

        {/* Toast 通知 */}
        {toastMsg && (
          <div className={unifiedStyles.u7}>
            {toastMsg}
          </div>
        )}
      </div>
      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => setConfirmState(null)}
        onConfirm={async () => { await confirmState?.action(); setConfirmState(null) }}
        title="确认操作"
        message={confirmState?.message || ''}
        confirmText="确认"
        danger
      />
    </>
  )
}


function StudentImportModal({ organizationId, onClose, onSaved }: { organizationId: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [text, setText] = useState('用户名,姓名,入学年份\n')
  const [rows, setRows] = useState<Array<{ rowKey: string; username: string; name: string; enrollmentYear: number | null }>>([])
  const [preview, setPreview] = useState<EndpointData<typeof OrganizationContracts.learnerImportPreview> | null>(null)
  const [result, setResult] = useState<EndpointData<typeof OrganizationContracts.learnerImportConfirm> | null>(null)
  const [busy, setBusy] = useState(false)
  const parseRows = () => {
    const parsed = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map((line, index) => {
      const parts = line.split(/[,，\t]/).map(part => part.trim())
      const [username, name, year] = parts
      return { rowKey: `line-${index + 1}`, username: username || '', name: name || '', enrollmentYear: year ? Number(year) : null }
    }).filter((row, index) => !(index === 0 && (row.username === '用户名' || row.username.toLowerCase() === 'username')))
    if (!parsed.length || parsed.some(row => !row.username || !row.name)) { toast.warning('请按“用户名,姓名,入学年份”填写，每行一名学员'); return null }
    if (parsed.length > 100) { toast.warning('一次最多导入 100 行'); return null }
    if (parsed.some(row => row.enrollmentYear !== null && (!Number.isInteger(row.enrollmentYear) || row.enrollmentYear < 1900 || row.enrollmentYear > 2200))) { toast.warning('入学年份必须是 1900 到 2200 之间的整数'); return null }
    return parsed
  }
  const doPreview = async () => {
    const parsed = parseRows(); if (!parsed) return
    setBusy(true); setResult(null)
    try {
      const body = { rows: parsed, idempotencyKey: `${Date.now()}-${Math.random().toString(36).slice(2)}` }
      const response = await previewOrganizationLearnerImport(organizationId, body)
      if (!response.ok) { toast.error(response.error.userMessage); return }
      setRows(parsed); setPreview(response.data)
    } catch { toast.error('预览失败，请检查格式后重试') } finally { setBusy(false) }
  }
  const doConfirm = async () => {
    if (!rows.length || !preview) return
    setBusy(true)
    try {
      const response = await confirmOrganizationLearnerImport(organizationId, { rows, idempotencyKey: `${Date.now()}-${Math.random().toString(36).slice(2)}` })
      if (!response.ok) { toast.error(response.error.userMessage); return }
      setResult(response.data); toast.success(`已创建 ${response.data.created.length} 名学员`); onSaved()
    } catch { toast.error('导入失败，已有成员不会被覆盖') } finally { setBusy(false) }
  }
  return <FormDialog isOpen={true} onClose={onClose} title="批量导入学员" size="lg">
    <p>只匹配已有平台账号，不按姓名合并、不重置密码。不存在的账号请改用邀请流程。</p>
    <Textarea className={unifiedStyles.u9} value={text} onChange={event => setText(event.target.value)} rows={8} aria-label="学员导入内容" />
    {preview && <div className={unifiedStyles.u10}><strong>预览结果</strong><ul>{preview.items.map(item => <li key={item.rowKey}>{item.username}：{item.status === 'ready' ? '可加入' : item.status === 'already_member' ? '已是成员' : item.status === 'needs_invitation' ? '需要邀请' : '存在冲突'}{item.message ? `（${item.message}）` : ''}</li>)}</ul></div>}
    {result && <p role="status">本次创建 {result.created.length} 人，跳过 {result.skipped.length} 人，冲突 {result.conflicts.length} 人，需要邀请 {result.needsInvitation.length} 人。</p>}
    <div className={unifiedStyles.u11}><Button type="button" onClick={() => void doPreview()} disabled={busy}>{busy ? '处理中…' : '预览匹配'}</Button>{preview && <Button type="button" onClick={() => void doConfirm()} disabled={busy}>确认导入</Button>}<Button type="button" variant="secondary" onClick={onClose}>关闭</Button></div>
  </FormDialog>
}

function StudentDetailModal({ organizationId, student, onClose }: { organizationId: string; student: Student; onClose: () => void }) {
  const toast = useToast()
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof getOrganizationLearnerDetail>> | null>(null)
  useEffect(() => { void getOrganizationLearnerDetail(organizationId, String(student.id)).then(setDetail).catch(() => toast.error('加载学生档案失败')) }, [organizationId, student.id, toast])
  return <FormDialog isOpen={true} onClose={onClose} title={`学生档案：${student.name}`} size="md">
    {!detail && <p role="status">正在加载档案…</p>}
    {detail && <div className={unifiedStyles.u12}>
      <p><strong>账号：</strong>{detail.user.username}</p>
      <p><strong>组织类型：</strong>{organizationTypeLabel(detail.organizationType)}</p>
      <p><strong>性别：</strong>{detail.gender || '未填写'}　<strong>入学年份：</strong>{detail.enrollmentYear || '未填写'}</p>
      <p><strong>目标方向：</strong>{detail.targetContest || '未填写'}</p>
      <p><strong>标签：</strong>{detail.tags.length ? detail.tags.join('、') : '未设置'}</p>
      <p><strong>备注：</strong>{detail.notes || '未填写'}</p>
      <div><strong>教练归属</strong>{detail.assignments.length ? <ul>{detail.assignments.map(item => <li key={item.id}>{item.coach?.name || '未知教练'}（{item.assignmentType === 'primary' ? '主教练' : '协作教练'}，{item.status === 'active' ? '有效' : '已结束'}）</li>)}</ul> : <p>暂无教练归属</p>}</div>
    </div>}
  </FormDialog>
}

function CoachAssignmentModal({
  organizationId, student, teachers, onClose, onSaved,
}: { organizationId: string; student: Student; teachers: Teacher[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [items, setItems] = useState<EndpointData<typeof OrganizationContracts.learnerCoachAssignments>['items']>([])
  const [assignmentVersion, setAssignmentVersion] = useState(0)
  const [coachMembershipId, setCoachMembershipId] = useState('')
  const [assignmentType, setAssignmentType] = useState<'primary' | 'collaborator'>('primary')
  const [reason, setReason] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      const result = await getLearnerCoachAssignments(organizationId, student.membershipId)
      setItems(result.items)
      setAssignmentVersion(result.assignmentVersion)
    } catch { toast.error('加载教练归属失败') } finally { setLoading(false) }
  }, [organizationId, student.membershipId, toast])
  useEffect(() => { void load() }, [load])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!coachMembershipId) { toast.warning('请选择教练'); return }
    setSaving(true)
    try {
      await assignLearnerCoach(organizationId, student.membershipId, {
        learnerMembershipId: Number(student.membershipId), coachMembershipId: Number(coachMembershipId), assignmentType,
        expectedAssignmentVersion: assignmentVersion, reason: reason.trim() || undefined,
      })
      toast.success('教练归属已更新'); await load(); setCoachMembershipId(''); setReason(''); onSaved()
    } catch { toast.error('保存教练归属失败，请刷新后重试') } finally { setSaving(false) }
  }
  const end = async (item: EndpointData<typeof OrganizationContracts.learnerCoachAssignments>['items'][number]) => {
    const why = window.prompt('请输入结束原因')?.trim()
    if (!why) return
    setSaving(true)
    try {
      await endLearnerCoachAssignment(organizationId, student.membershipId, item.id, { expectedAssignmentVersion: assignmentVersion, reason: why })
      toast.success('教练归属已结束'); await load()
    } catch { toast.error('结束教练归属失败，请刷新后重试') } finally { setSaving(false) }
  }
  return <FormDialog isOpen={true} onClose={onClose} title={`管理教练归属：${student.name}`} size="md">
    {loading ? <p>正在加载…</p> : <>
      <div className={unifiedStyles.u13}>
        {items.length === 0 ? <p>暂无教练归属</p> : items.map(item => <div key={item.id} className={unifiedStyles.u14}><span>{item.coach?.name || '未知教练'}（{item.assignmentType === 'primary' ? '主教练' : '协作教练'}，{item.status === 'active' ? '当前' : '已结束'}）</span>{item.status === 'active' && <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => void end(item)}>结束</Button>}</div>)}
      </div>
      <form onSubmit={submit} className={unifiedStyles.u15}>
        <FormField label="添加教练" required><Select value={coachMembershipId} onChange={event => setCoachMembershipId(event.target.value)}><option value="">请选择教练</option>{teachers.map(teacher => <option key={teacher.membershipId} value={teacher.membershipId}>{teacher.name}</option>)}</Select></FormField>
        <FormField label="归属类型"><Select value={assignmentType} onChange={event => setAssignmentType(event.target.value as 'primary' | 'collaborator')}><option value="primary">主教练</option><option value="collaborator">协作教练</option></Select></FormField>
        <FormField label="说明"><Input value={reason} onChange={event => setReason(event.target.value)} placeholder="可选" /></FormField>
        <div className={unifiedStyles.u11}><Button type="submit" disabled={saving}>{saving ? '保存中…' : '添加归属'}</Button><Button type="button" variant="secondary" onClick={onClose}>关闭</Button></div>
      </form>
    </>}
  </FormDialog>
}

// 学生表单弹窗组件
function StudentFormModal({
  student,
  organizationId,
  onClose,
  onSuccess
}: {
  student: Student | null
  organizationId?: string
  onClose: () => void
  onSuccess: () => void
}) {
  const [submitting, setSubmitting] = useState(false)
  const toast = useToast()

  const form = useForm(
    {
      name: student?.name || '',
      gender: student?.gender || '',
      enrollmentYear: student?.enrollmentYear?.toString() || '',
      username: student?.user?.username || '',
      password: ''
    },
    async (values) => {
      setSubmitting(true)
      try {
        const body = {
          name: values.name,
          gender: values.gender || null,
          enrollmentYear: values.enrollmentYear ? parseInt(values.enrollmentYear) : null,
        }

        if (!organizationId) throw new Error('当前组织上下文无效')
        if (student) {
          await updateOrganizationStudent(organizationId, String(student.id), body)
        } else {
          await createOrganizationStudent(organizationId, {
            ...body,
            username: values.username,
            password: values.password,
          })
        }
        onSuccess()
      } catch {
        toast.error('操作失败')
      } finally {
        setSubmitting(false)
      }
    }
  )

  return (
    <FormDialog isOpen={true} onClose={onClose} title={student ? '编辑学生' : '添加学生'} size="md">
      <form onSubmit={form.handleSubmit} className={unifiedStyles.u4}>
        <FormField label="姓名" required>
          <Input
            type="text"
            value={form.values.name}
            onChange={(e) => form.handleChange('name', e.target.value)}
            required
          />
        </FormField>

        <FormField label="性别">
          <Select aria-label="选择"
            value={form.values.gender}
            onChange={(e) => form.handleChange('gender', e.target.value)}
          >
            <option value="">请选择</option>
            <option value="男">男</option>
            <option value="女">女</option>
          </Select>
        </FormField>

        <FormField label="用户名" required>
          <Input
            type="text"
            value={form.values.username}
            onChange={(e) => form.handleChange('username', e.target.value)}
            required
            disabled={!!student}
          />
        </FormField>

        {!student && (
          <FormField label="初始密码" required>
            <Input
              type="password"
              value={form.values.password}
              onChange={(e) => form.handleChange('password', e.target.value)}
              required
              placeholder="仅用于创建账号"
            />
          </FormField>
        )}
        {student && (
          <div className={unifiedStyles.u16}>
            账号密码不能由组织管理员直接修改；请由本人通过账号安全设置或恢复流程修改。
          </div>
        )}

        <FormField label="入学年份">
          <Input
            type="number"
            value={form.values.enrollmentYear}
            onChange={(e) => form.handleChange('enrollmentYear', e.target.value)}
            placeholder="如：2024"
            min="2000"
            max="2030"
          />
        </FormField>

        <div className={unifiedStyles.u5}>
          <Button type="submit" disabled={submitting} className={unifiedStyles.u6}>
            {submitting ? '保存中...' : '保存'}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose} className={unifiedStyles.u6}>
            取消
          </Button>
        </div>
      </form>
    </FormDialog>
  )
}
