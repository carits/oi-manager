'use client'

import { useCallback, useEffect, useState } from 'react'
import collisionStyles from './page.collision.module.css'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell } from '@/components/ui/TablePrimitives'
import unifiedStyles from './page.unified.module.css'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { Button } from '@/components/ui/Button'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { UserIdentityLink } from '@/features/user-profile'
import { Pagination } from '@/components/ui/Pagination'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { PasswordResetModal } from '@/components/ui/PasswordResetModal'
import { useToast } from '@/components/ui/Toast'
import { listManagedUsers, updateManagedUserStatus, type ManagedUser as User } from '@/features/user-admin'
import { organizationRoleLabel } from '@/lib/humanPresentation'

export default function AdminUsersPage() {
  const router = useRouter()
  const { user: currentUser } = useAuth()
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filters, setFilters] = useState({
    role: '',
    status: '',
    keyword: ''
  })
  const [appliedFilters, setAppliedFilters] = useState(filters)
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 20,
    total: 0,
    totalPages: 0
  })

  // 弹窗状态
  const toast = useToast()
  const [resetTarget, setResetTarget] = useState<{ id: string; username: string } | null>(null)
  const [toggleConfirm, setToggleConfirm] = useState<{ userId: string; newStatus: string; username: string } | null>(null)

  const fetchUsers = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (appliedFilters.role) params.append('accountRole', appliedFilters.role)
      if (appliedFilters.status) params.append('status', appliedFilters.status)
      if (appliedFilters.keyword) params.append('keyword', appliedFilters.keyword)
      params.append('page', pagination.page.toString())
      params.append('pageSize', pagination.pageSize.toString())

      const result = await listManagedUsers(Object.fromEntries(params))
      setUsers(result.users)
      setPagination({ page: result.page, pageSize: result.pageSize, total: result.total, totalPages: result.totalPages })
    } catch (e) {
      setError('网络错误')
      console.error('Fetch users error:', e)
    } finally {
      setLoading(false)
    }
  }, [appliedFilters, pagination.page, pagination.pageSize])

  useEffect(() => { void fetchUsers() }, [fetchUsers])

  const handleResetPassword = (userId: string, username: string) => {
    setResetTarget({ id: userId, username })
  }

  const handleToggleStatus = (userId: string, currentStatus: string, username: string) => {
    const newStatus = currentStatus === 'active' ? 'disabled' : 'active'
    setToggleConfirm({ userId, newStatus, username })
  }

  const confirmToggleStatus = async () => {
    if (!toggleConfirm) return
    const { userId, newStatus } = toggleConfirm

    try {
      const result = await updateManagedUserStatus(userId, newStatus as 'active' | 'disabled')
      if (result.ok) {
        toast.success('状态更新成功')
        fetchUsers()
      } else {
        toast.error(result.error.userMessage || '更新失败')
      }
    } catch (e) {
      toast.error('网络错误')
      console.error('Toggle status error:', e)
    } finally {
      setToggleConfirm(null)
    }
  }


  const handlePageChange = (page: number) => {
    setPagination(prev => ({ ...prev, page }))
  }

  const handlePageSizeChange = (pageSize: number) => {
    setPagination(prev => ({ ...prev, page: 1, pageSize }))
  }

  const handleSearch = () => {
    setPagination(prev => ({ ...prev, page: 1 }))
    setAppliedFilters(filters)
  }

  return (
    <>
      <div className={unifiedStyles.u1}>
        <main className={unifiedStyles.u2}>
          <div className={unifiedStyles.u3}>
            <h2 className={unifiedStyles.u4}>账号管理</h2>
            {currentUser?.accountRole === 'super_admin' && (
              <Button variant="ghost"
                onClick={() => router.push('/admin/users/new-platform-admin')}
                className={unifiedStyles.u5}
              >
                + 创建平台管理员
              </Button>
            )}
          </div>

          {/* 筛选器 */}
          <div className={unifiedStyles.u6}>
            <div className={unifiedStyles.u7}>
              <div>
                <label className={unifiedStyles.u8}>角色</label>
                <Select aria-label="选择"
                  value={filters.role}
                  onChange={(e) => setFilters({ ...filters, role: e.target.value })}
                  className={unifiedStyles.u9}
                >
                  <option value="">全部</option>
                  <option value="super_admin">超级管理员</option>
                  <option value="platform_admin">平台管理员</option>
                  <option value="school_principal">学校负责人</option>
                  <option value="teacher">教师</option>
                  <option value="student">学生</option>
                </Select>
              </div>
              <div>
                <label className={unifiedStyles.u8}>状态</label>
                <Select aria-label="选择"
                  value={filters.status}
                  onChange={(e) => setFilters({ ...filters, status: e.target.value })}
                  className={unifiedStyles.u9}
                >
                  <option value="">全部</option>
                  <option value="active">正常</option>
                  <option value="disabled">禁用</option>
                </Select>
              </div>
              <div>
                <label className={unifiedStyles.u8}>搜索</label>
                <Input
                  type="text"
                  placeholder="用户名"
                  value={filters.keyword}
                  onChange={(e) => setFilters({ ...filters, keyword: e.target.value })}
                  className={unifiedStyles.u9}
                />
              </div>
            </div>
            <Button variant="ghost"
              onClick={handleSearch}
              className={unifiedStyles.u10}
            >
              查询
            </Button>
          </div>

          {loading ? (
            <p><span className={[("resource-skeleton-line"), collisionStyles.u1].filter(Boolean).join(' ')}  aria-label="内容正在准备" /></p>
          ) : error ? (
            <div className={unifiedStyles.u11}>
              {error}
            </div>
          ) : (
            <div className={unifiedStyles.u12}>
              <TableRoot className={unifiedStyles.u13}>
                <TableHead>
                  <TableRow className={unifiedStyles.u14}>
                    <TableHeaderCell className={unifiedStyles.u15}>用户名</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u15}>姓名</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u15}>角色</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u15}>学校</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u15}>状态</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u15}>创建时间</TableHeaderCell>
                    <TableHeaderCell className={unifiedStyles.u15}>操作</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {users.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className={unifiedStyles.u16}>
                        暂无用户数据
                      </TableCell>
                    </TableRow>
                  ) : (
                    users.map((user) => (
                      <TableRow key={user.id} className={unifiedStyles.u17}>
                        <TableCell className={unifiedStyles.u18}><UserIdentityLink id={user.id} name={user.username} /></TableCell>
                        <TableCell className={unifiedStyles.u19}>{user.profile?.name || '-'}</TableCell>
                        <TableCell className={unifiedStyles.u19}>{organizationRoleLabel(user.accountRole)}</TableCell>
                        <TableCell className={unifiedStyles.u19}>{user.profile?.schoolName || '-'}</TableCell>
                        <TableCell className={unifiedStyles.u19}>
                          <span className={`${unifiedStyles.statusBadge} ${user.status === 'active' ? unifiedStyles.statusActive : unifiedStyles.statusInactive}`}>
                            {user.status === 'active' ? '正常' : '禁用'}
                          </span>
                        </TableCell>
                        <TableCell className={unifiedStyles.u19}>
                          {new Date(user.createdAt).toLocaleDateString()}
                        </TableCell>
                        <TableCell className={unifiedStyles.u19}>
                          <a
                            href={`/admin/users/${user.id}`}
                            className={unifiedStyles.u20}
                          >
                            查看
                          </a>
                          <Button variant="ghost"
                            onClick={() => handleResetPassword(String(user.id), user.username)}
                            className={unifiedStyles.u21}
                          >
                            重置密码
                          </Button>
                          <Button variant="text"
                            onClick={() => handleToggleStatus(String(user.id), user.status, user.username)}
                            className={user.status === 'active' ? unifiedStyles.toggleDanger : unifiedStyles.toggleSuccess}
                          >
                            {user.status === 'active' ? '禁用' : '启用'}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </TableRoot>

              {/* 分页组件 */}
              <Pagination
                currentPage={pagination.page}
                totalPages={pagination.totalPages}
                total={pagination.total}
                pageSize={pagination.pageSize}
                onPageChange={handlePageChange}
                onPageSizeChange={handlePageSizeChange}
                pageSizeOptions={[10, 20, 50, 100]}
                showTotal={true}
                showQuickJumper={true}
              />
            </div>
          )}
        </main>

        {/* 重置密码弹窗 */}
        {resetTarget && (
          <PasswordResetModal
            isOpen={true}
            onClose={() => setResetTarget(null)}
            userId={resetTarget.id}
            username={resetTarget.username}
            onSuccess={() => {
              toast.success('密码重置成功')
              setResetTarget(null)
            }}
          />
        )}

        {/* 禁用/启用确认弹窗 */}
        <ConfirmModal
          isOpen={!!toggleConfirm}
          onClose={() => setToggleConfirm(null)}
          onConfirm={confirmToggleStatus}
          title={toggleConfirm?.newStatus === 'disabled' ? '禁用用户' : '启用用户'}
          message={`确定要${toggleConfirm?.newStatus === 'disabled' ? '禁用' : '启用'}用户 ${toggleConfirm?.username || ''} 吗？`}
          confirmText="确认"
          danger={toggleConfirm?.newStatus === 'disabled'}
        />
      </div>
    </>
  )
}
