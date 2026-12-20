'use client'

import { useCallback, useState, useEffect } from 'react'
import { useAuth } from '@/features/auth'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import unifiedStyles from './TeachersTab.unified.module.css'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { Table } from '@/components/ui/Table'
import { Button } from '@/components/ui/Button'
import { FormDialog } from '@/components/ui/Dialogs'
import { FormField } from '@/components/ui/FormField'
import { Pagination } from '@/components/ui/Pagination'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { useToast } from '@/components/ui/Toast'
import { useModal } from '@/hooks/form/useModal'
import { useForm } from '@/hooks/form/useForm'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import {
  archiveOrganizationTeacher,
  MemberTransferPermissionsDialog,
  createOrganizationTeacher,
  getOrganizationTeacherOptions,
  transferOrganizationPrincipal,
  getPendingOrganizationPrincipalTransfers,
  acceptOrganizationPrincipalTransfer,
  declineOrganizationPrincipalTransfer,
  updateOrganizationTeacher,
  updateOrganizationTeacherStatus,
} from '@/features/organization-account'
import { Badge } from '@/components/ui/Badge'
import { ActionMenu, ActionMenuItem, IdentityCell, ManagementToolbar, managementListStyles } from '@/components/management/ManagementList'

interface School {
  id: string
  name: string
}

interface Teacher {
  id: string
  userId?: string | number
  name: string
  title: string | null
  email: string | null
  phone: string | null
  membershipId?: string
  memberRole?: string
  status?: string
  user: {
    username: string
    status: string
    avatar?: string | null
  }
}

interface TeachersTabProps {
  school: School
  isPrincipal: boolean
  showHeader?: boolean
  showActions?: boolean
  organizationId?: string
  organizationType?: string | null
}

export default function TeachersTab({ school, isPrincipal, showHeader = false, showActions = true, organizationId, organizationType }: TeachersTabProps) {
  const toast = useToast()
  const { user } = useAuth()
  const terms = getOrganizationTerms(organizationType || user?.organizationType)
  const { searchParams, updateQuery } = useUrlQuery()
  const [teachers, setTeachers] = useState<Teacher[]>([])
  const [loading, setLoading] = useState(true)
  const [total, setTotal] = useState(0)
  const pageParam = Number(searchParams.get('teachersPage') || 1)
  const pageSizeParam = Number(searchParams.get('teachersPageSize') || 20)
  const pagination = {
    page: Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1,
    pageSize: [10, 20, 50, 100].includes(pageSizeParam) ? pageSizeParam : 20,
  }
  const addModal = useModal<Teacher>()
  const permissionModal = useModal<Teacher>()
  const transferModal = useModal()
  const [selectedNewPrincipal, setSelectedNewPrincipal] = useState('')
  const [transferring, setTransferring] = useState(false)
  const [pendingTransfers, setPendingTransfers] = useState<Array<{ id: number; oldPrincipalName: string | null; newPrincipalName: string; createdAt: string }>>([])
  const [pendingTransferAction, setPendingTransferAction] = useState<number | null>(null)
  const filters = {
    q: searchParams.get('teachersQ') || '',
    role: searchParams.get('teachersRole') || '',
    status: searchParams.get('teachersStatus') || '',
  }
  const { page, pageSize } = pagination
  const { q, role, status } = filters

  // ConfirmModal 状态
  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean
    title: string
    message: string
    onConfirm: () => void
    danger?: boolean
  }>({ isOpen: false, title: '', message: '', onConfirm: () => {} })

  const fetchTeachers = useCallback(async () => {
    setLoading(true)
    try {
      if (!organizationId) throw new Error('当前组织信息无效，请刷新页面后重试')
      const result = await getOrganizationTeacherOptions(organizationId, { page, pageSize, q, role, status })
      setTeachers(result.data.map(item => ({ ...item, id: String(item.id), membershipId: String(item.membershipId) })))
      setTotal(result.total)
    } catch (error) {
      console.error('Failed to fetch teachers:', error)
    } finally {
      setLoading(false)
    }
  }, [organizationId, page, pageSize, q, role, status])

  useEffect(() => {
    void fetchTeachers()
  }, [fetchTeachers])

  useEffect(() => {
    if (!organizationId || !user?.organizationMembershipId) return
    let active = true
    void getPendingOrganizationPrincipalTransfers(organizationId)
      .then(result => { if (active) setPendingTransfers(result.items) })
      .catch(() => { if (active) setPendingTransfers([]) })
    return () => { active = false }
  }, [organizationId, user?.organizationMembershipId])

  const handleDelete = async (id: string) => {
    setConfirmState({
      isOpen: true,
      title: '移出组织',
      message: '确定要将该教师移出组织吗？',
      danger: true,
      onConfirm: async () => {
        try {
          if (!organizationId) throw new Error('当前组织信息无效，请刷新页面后重试')
          await archiveOrganizationTeacher(organizationId, id)
          toast.success('已移出组织')
          fetchTeachers()
        } catch {
          toast.error('移出组织失败')
        } finally {
          setConfirmState(prev => ({ ...prev, isOpen: false }))
        }
      }
    })
  }

  const handleToggleStatus = async (teacher: Teacher) => {
    const newStatus = (teacher.status || teacher.user.status) === 'active' ? 'disabled' : 'active'
    const action = newStatus === 'active' ? '启用' : '禁用'

    setConfirmState({
      isOpen: true,
      title: `${action}教师`,
      message: `确定要${action}该教师吗？`,
      danger: newStatus === 'disabled',
      onConfirm: async () => {
        try {
          if (!organizationId) throw new Error('当前组织信息无效，请刷新页面后重试')
          await updateOrganizationTeacherStatus(organizationId, teacher.id, newStatus)
          toast.success(`${action}成功`)
          fetchTeachers()
        } catch {
          toast.error('操作失败')
        } finally {
          setConfirmState(prev => ({ ...prev, isOpen: false }))
        }
      }
    })
  }

  const handleAcceptPrincipalTransfer = async (transferId: number) => {
    if (!organizationId || pendingTransferAction !== null) return
    setPendingTransferAction(transferId)
    try {
      await acceptOrganizationPrincipalTransfer(organizationId, transferId)
      toast.success('你已接受负责人交接，组织权限已更新')
      setPendingTransfers(current => current.filter(item => item.id !== transferId))
      window.location.reload()
    } catch {
      toast.error('负责人交接已失效，请刷新后重试')
    } finally {
      setPendingTransferAction(null)
    }
  }

  const handleDeclinePrincipalTransfer = async (transferId: number) => {
    if (!organizationId || pendingTransferAction !== null) return
    setPendingTransferAction(transferId)
    try {
      await declineOrganizationPrincipalTransfer(organizationId, transferId)
      toast.success('已拒绝负责人交接')
      setPendingTransfers(current => current.filter(item => item.id !== transferId))
    } catch {
      toast.error('负责人交接已失效，请刷新后重试')
    } finally {
      setPendingTransferAction(null)
    }
  }

  const handleTransferPrincipal = async () => {
    if (!selectedNewPrincipal) {
      toast.warning('请选择新的' + terms.organization + '负责人')
      return
    }

    setConfirmState({
      isOpen: true,
      title: '转移' + terms.organization + '负责人',
      message: '确定要转移' + terms.organization + '负责人吗？转移后您将失去负责人权限。',
      danger: true,
      onConfirm: async () => {
        setTransferring(true)
        try {
          if (!organizationId) throw new Error('当前组织信息无效，请刷新页面后重试')
          await transferOrganizationPrincipal(organizationId, selectedNewPrincipal)
          toast.success('交接提议已发出，等待对方确认')
          transferModal.close()
          setConfirmState(prev => ({ ...prev, isOpen: false }))
          window.location.reload()
        } catch {
          toast.error('转移失败')
        } finally {
          setTransferring(false)
        }
      }
    })
  }

  const transferableTeachers = teachers.filter(
    (t) => !['school_principal', 'organization_admin'].includes(t.memberRole || '') && (t.status || t.user.status) === 'active'
  )

  const totalPages = Math.ceil(total / pagination.pageSize)

  const handlePageChange = (page: number) => {
    updateQuery({ teachersPage: page > 1 ? String(page) : null })
  }

  const handlePageSizeChange = (pageSize: number) => {
    updateQuery({ teachersPage: null, teachersPageSize: pageSize === 20 ? null : String(pageSize) })
  }

  const updateFilter = (key: keyof typeof filters, value: string) => {
    const queryKey = key === 'q' ? 'teachersQ' : key === 'role' ? 'teachersRole' : 'teachersStatus'
    updateQuery({ [queryKey]: value || null, teachersPage: null })
  }

  return (
    <div className={managementListStyles.page}>
      {pendingTransfers.map(item => <div key={item.id} className={unifiedStyles.u2} role="status">
        <strong>负责人交接待确认</strong>
        <p>{item.oldPrincipalName || '现负责人'}已邀请你接任{terms.organization}负责人（提议于 {new Date(item.createdAt).toLocaleString('zh-CN')}）。接受后，你将获得负责人权限。</p>
        <div className={unifiedStyles.u4}>
          <Button loading={pendingTransferAction === item.id} onClick={() => void handleAcceptPrincipalTransfer(item.id)}>接受交接</Button>
          <Button variant="secondary" disabled={pendingTransferAction !== null} onClick={() => void handleDeclinePrincipalTransfer(item.id)}>拒绝</Button>
        </div>
      </div>)}
      {showActions && isPrincipal && <div className={unifiedStyles.u1}>
        <Button onClick={() => addModal.open()}>添加教师</Button>
        {transferableTeachers.length > 0 && <Button variant="secondary" onClick={() => { setSelectedNewPrincipal(''); transferModal.open() }}>移交{terms.organization}负责人</Button>}
      </div>}
      <ManagementToolbar total={total} noun={terms.coach} filters>
        <div className={managementListStyles.filterGrid}>
          <FormField label="搜索">
            <Input className={managementListStyles.search} value={filters.q} onChange={event => updateFilter('q', event.target.value)} placeholder="姓名或用户名" />
          </FormField>
          <FormField label="身份">
            <Select className={managementListStyles.select} value={filters.role} onChange={event => updateFilter('role', event.target.value)}><option value="">全部身份</option><option value="school_principal">{terms.organization}负责人</option>{organizationType !== 'school' && <option value="organization_admin">{terms.organization}管理员</option>}<option value="teacher">{terms.coach}</option></Select>
          </FormField>
          <FormField label="状态">
            <Select className={managementListStyles.select} value={filters.status} onChange={event => updateFilter('status', event.target.value)}><option value="">全部状态</option><option value="active">正常</option><option value="disabled">已禁用</option></Select>
          </FormField>
        </div>
      </ManagementToolbar>

      <Table
        data={teachers}
        loading={loading}
        emptyText={'暂无' + terms.coach + '数据'}
        columns={[
          {
            key: 'name', label: terms.coach, width: '30%',
            render: (teacher) => <IdentityCell name={teacher.name} username={teacher.user?.username} avatar={teacher.user?.avatar} userId={teacher.userId} userType={teacher.memberRole || 'teacher'} />
          },
          {
            key: 'role', label: '身份', width: '18%',
            render: (teacher) =>
 teacher.memberRole === 'school_principal' ? terms.organization + '负责人' : teacher.memberRole === 'organization_admin' ? terms.organization + '管理员' : terms.coach
          },
          {
            key: 'contact', label: '联系方式', width: '26%',
            render: (teacher) => {
              const phone = teacher.phone ? teacher.phone.replace(/^(\d{3})\d+(\d{4})$/, '$1 **** $2') : ''
              return <span className={managementListStyles.contact}><span>{teacher.email || '-'}</span>{phone && <span className={managementListStyles.contactSecondary}>{phone}</span>}</span>
            }
          },
 { key: 'status', label: '状态', width: '14%', render: teacher => <Badge variant={(teacher.status || teacher.user.status) === 'active' ? 'success' : 'neutral'} dot>{(teacher.status || teacher.user.status) === 'active' ? '正常' : '已禁用'}</Badge>
          }
        ]}
        actions={
          showActions && isPrincipal
            ? (teacher) => (
                <>
                  <Button variant="text" onClick={() => addModal.open(teacher)}>
                    编辑
                  </Button>
 {!['school_principal', 'organization_admin'].includes(teacher.memberRole || '') && <ActionMenu>
   {teacher.membershipId && organizationId && (teacher.status || teacher.user.status) === 'active' && <ActionMenuItem onClick={() => permissionModal.open(teacher)}>题库转移权限</ActionMenuItem>}
   <ActionMenuItem onClick={() => handleToggleStatus(teacher)}>{(teacher.status || teacher.user.status) === 'active' ? '禁用成员' : '恢复成员'}</ActionMenuItem>
   <ActionMenuItem danger onClick={() => handleDelete(teacher.id)}>移出组织</ActionMenuItem>
 </ActionMenu>}
                </>
              )
            : undefined
        }
      />

      {!loading && (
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

      {addModal.isOpen && (
        <TeacherFormModal
          organizationType={organizationType}
          teacher={addModal.data}
          schoolId={school.id}
          organizationId={organizationId}
          onClose={addModal.close}
          onSuccess={() => {
            addModal.close()
            fetchTeachers()
          }}
        />
      )}

      {permissionModal.isOpen && permissionModal.data?.membershipId && organizationId && (
        <MemberTransferPermissionsDialog organizationId={organizationId} membershipId={permissionModal.data.membershipId} name={permissionModal.data.name} onClose={permissionModal.close} />
      )}

      {transferModal.isOpen && (
        <FormDialog isOpen={true} onClose={transferModal.close} title={"转移" + terms.organization + "负责人"} size="md">
          <div className={unifiedStyles.u2}>
            <p className={unifiedStyles.u3}>
              转移后，您将失去负责人权限，新负责人将获得本组织管理权限。
            </p>
            <FormField label="选择新负责人" required>
              <Select aria-label="选择"
                value={selectedNewPrincipal}
                onChange={(e) => setSelectedNewPrincipal(e.target.value)}
              >
                <option value="">请选择</option>
                {transferableTeachers.map((teacher) => (
                  <option key={teacher.membershipId || teacher.id} value={teacher.membershipId || teacher.id}>
                    {teacher.name} ({teacher.user.username})
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <div className={unifiedStyles.u4}>
            <Button onClick={handleTransferPrincipal} disabled={transferring || !selectedNewPrincipal}>
              {transferring ? '转移中...' : '确认转移'}
            </Button>
            <Button variant="secondary" onClick={transferModal.close}>
              取消
            </Button>
          </div>
        </FormDialog>
      )}

      <ConfirmModal
        isOpen={confirmState.isOpen}
        onClose={() => setConfirmState(prev => ({ ...prev, isOpen: false }))}
        onConfirm={confirmState.onConfirm}
        title={confirmState.title}
        message={confirmState.message}
        danger={confirmState.danger}
      />
    </div>
  )
}

function TeacherFormModal({
  organizationId,
  organizationType,
  teacher,
  schoolId,
  onClose,
  onSuccess
}: {
  organizationId?: string
  organizationType?: string | null
  teacher: Teacher | null
  schoolId: string
  onClose: () => void
  onSuccess: () => void
}) {
  const [submitting, setSubmitting] = useState(false)
  const toast = useToast()
  const terms = getOrganizationTerms(organizationType)

  const form = useForm(
    {
      name: teacher?.name || '',
      username: teacher?.user.username || '',
      password: '',
      title: teacher?.title || '',
      email: teacher?.email || '',
      phone: teacher?.phone || ''
    },
    async (values) => {
      // 验证至少有一个联系方式
      if (!values.email && !values.phone) {
        toast.warning('至少需要填写邮箱或手机号其中一个')
        return
      }

      setSubmitting(true)
      try {
        const body: any = {
          name: values.name,
          title: values.title || null,
          email: values.email || null,
          phone: values.phone || null
        }

        if (!teacher) {
          body.username = values.username
          body.password = values.password
        }

        if (!organizationId) throw new Error('当前组织信息无效，请刷新页面后重试')
        if (teacher) await updateOrganizationTeacher(organizationId, teacher.id, body)
        else await createOrganizationTeacher(organizationId, body)
        onSuccess()
      } catch {
        toast.error('操作失败')
      } finally {
        setSubmitting(false)
      }
    }
  )

  return (
    <FormDialog isOpen={true} onClose={onClose} title={teacher ? '编辑' + terms.coach : '添加' + terms.coach} size="md">
      <form onSubmit={form.handleSubmit} className={unifiedStyles.u5}>
        <FormField label="姓名" required>
          <Input
            type="text"
            value={form.values.name}
            onChange={(e) => form.handleChange('name', e.target.value)}
            required
          />
        </FormField>

        <FormField label="用户名" required>
          <Input
            type="text"
            value={form.values.username}
            onChange={(e) => form.handleChange('username', e.target.value)}
            required
            disabled={!!teacher}
          />
        </FormField>

        {!teacher && (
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
        {teacher && (
          <div className={unifiedStyles.u9}>
            密码需由本人前往「账号安全」修改。
          </div>
        )}

        <FormField label="职称">
          <Input
            type="text"
            value={form.values.title}
            onChange={(e) => form.handleChange('title', e.target.value)}
            placeholder="如：高级教师"
          />
        </FormField>

        <FormField label="邮箱">
          <Input
            type="email"
            value={form.values.email}
            onChange={(e) => form.handleChange('email', e.target.value)}
            placeholder="如：teacher@example.com"
          />
        </FormField>

        <FormField label="联系电话">
          <Input
            type="tel"
            value={form.values.phone}
            onChange={(e) => form.handleChange('phone', e.target.value)}
            placeholder="如：13900000000"
          />
        </FormField>

        <div className={unifiedStyles.u6}>
          * 邮箱和电话至少填写一个
        </div>

        <div className={unifiedStyles.u7}>
          <Button type="submit" disabled={submitting} className={unifiedStyles.u8}>
            {submitting ? '保存中...' : '保存'}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose} className={unifiedStyles.u8}>
            取消
          </Button>
        </div>
      </form>
    </FormDialog>
  )
}
