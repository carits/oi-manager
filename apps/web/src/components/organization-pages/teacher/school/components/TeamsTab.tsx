'use client'

import { useState } from 'react'
import unifiedStyles from './TeamsTab.unified.module.css'
import Link from 'next/link'
import { Table } from '@/components/ui/Table'
import { Pagination } from '@/components/ui/Pagination'
import { useTeams } from '@/features/team'

interface TeamsTabProps {
  schoolId: string
  organizationId?: string
  sessionKey?: string | null
}

export default function TeamsTab({ schoolId, organizationId, sessionKey }: TeamsTabProps) {
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20 })

  const { data, loading } = useTeams({
    schoolId,
    page: pagination.page,
    pageSize: pagination.pageSize
  }, sessionKey)

  const teams = data?.data || []
  const total = data?.total || 0
  const totalPages = data?.totalPages || 1

  const handlePageChange = (page: number) => {
    setPagination(prev => ({ ...prev, page }))
  }

  const handlePageSizeChange = (pageSize: number) => {
    setPagination(prev => ({ ...prev, page: 1, pageSize }))
  }

  return (
    <div>
      <Table
        data={teams}
        loading={loading}
        emptyText="暂无团队数据"
        columns={[
          {
            key: 'name',
            label: '团队名称',
            render: (team) => (
              <Link prefetch={false}
                href={`/org/${organizationId}/teams/${team.id}`}
                className={unifiedStyles.u1}
              >
                {team.name}
              </Link>
            )
          },
          { key: 'owner.name', label: '所有者' },
          {
            key: 'members',
            label: '成员数量',
            render: (team) => team._count?.members || 0
          },
          {
            key: 'isPublic',
            label: '类型',
            render: (team) => (
              <span className={`${unifiedStyles.teamType} ${team.isPublic ? unifiedStyles.publicTeam : unifiedStyles.privateTeam}`}>
                {team.isPublic ? '公有' : '私有'}
              </span>
            )
          },
          {
            key: 'description',
            label: '描述',
            render: (team) => (
              <span className={`${unifiedStyles.teamDescription} ${team.description ? '' : unifiedStyles.emptyDescription}`}>
                {team.description || '-'}
              </span>
            )
          }
        ]}
      />

      {!loading && total > 0 && (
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
    </div>
  )
}
