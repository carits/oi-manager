'use client'

import { usePathname } from 'next/navigation'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import Link from 'next/link'
import { ProblemTransferGrantInbox } from './ProblemTransferGrants'
import { ProblemTransferBatches } from './ProblemTransferBatches'
import { useState } from 'react'
import type { ProblemTransferAction, ProblemTransferView } from '@oi-manager/contracts'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/Dialogs'
import { Pagination } from '@/components/ui/Pagination'
import { Table } from '@/components/ui/Table'
import { ToolbarGroup } from '@/components/ui/Toolbar'
import { useToast } from '@/components/ui/Toast'
import { profileNames, targetNames, transferStates } from '../model/transferLabels'
import { applyTransferAction } from '../api/problemTransferApi'

const actions: Record<ProblemTransferAction, string> = {
  accept: '接收',
  approve: '批准迁出',
  retry: '重试',
  cancel: '取消申请',
  commit: '确认交付',
}
function targetHref(task: ProblemTransferView, pathname: string) {
  if (!task.targetProblemId) return null
  const workspace =
    task.targetScope === 'personal'
      ? '/personal'
      : task.targetScope === 'organization'
        ? task.targetOrganizationId && '/org/' + task.targetOrganizationId
        : pathname.startsWith('/platform-admin')
          ? '/platform-admin'
          : '/personal'
  return workspace
    ? workspace + '/problems/' + task.targetProblemId + (task.status === 'WAITING_TARGET_ACTION' ? '/manage' : '')
    : null
}
export function ProblemTransferCenter() {
  const { sessionKey } = useAuth()
  const { searchParams, updateQuery } = useUrlQuery()
  const pathname = usePathname()
  const queue = searchParams.get('queue') || ''
  const taskId = searchParams.get('task')
  const task = useResource<ProblemTransferView>(taskId ? '/api/problem-transfers/' + encodeURIComponent(taskId) : null, {
    sessionKey,
    keepPreviousData: false,
    refreshInterval: 10000,
  })
  const grants = queue === 'grants' && pathname.startsWith('/platform-admin')
  const batches = queue === 'batches'
  const toast = useToast()
  const [page, setPage] = useState(1)
  const [selection, setSelection] = useState<{ task: ProblemTransferView; action: ProblemTransferAction } | null>(null)
  const [busy, setBusy] = useState(false)
  const resource = useResource<{ items: ProblemTransferView[]; total: number; pageSize: number }>(
    batches || grants || taskId
      ? null
      : `/api/problem-transfers?page=${page}&pageSize=20&queue=${encodeURIComponent(queue)}`.replace(/&queue=$/, ''),
    { sessionKey, keepPreviousData: false, refreshInterval: 10000 },
  )
  async function apply() {
    if (!selection || busy) return
    setBusy(true)
    try {
      const result = await applyTransferAction(selection.task.id, selection.action, selection.task.revision)
      if (!result.ok) toast.error(result.error.userMessage)
      else toast.success('转移记录已更新')
      setSelection(null)
      if (taskId) await task.retry()
      else await resource.retry()
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <ToolbarGroup>
        {[
          ['', '全部任务'],
          ['accept', '待接收'],
          ...(pathname.startsWith('/platform-admin')
            ? [
                ['approve', '迁出审批'],
                ['failed', '转移故障'],
                ['grants', '导出授权审核'],
              ]
            : []),
          ['batches', '批量操作'],
        ].map(([value, label]) => (
          <Button
            key={value}
            variant={queue === value ? 'primary' : 'secondary'}
            onClick={() => {
              setPage(1)
              updateQuery({ queue: value || null, batch: null, task: null })
            }}
          >
            {label}
          </Button>
        ))}
      </ToolbarGroup>
      {grants ? (
        <ProblemTransferGrantInbox />
      ) : batches ? (
        <ProblemTransferBatches key={sessionKey} />
      ) : (
        <>
          {taskId && (
            <Button variant="secondary" onClick={() => updateQuery({ task: null })}>
              返回全部任务
            </Button>
          )}
          <Table
            data={taskId ? (task.data ? [task.data] : []) : resource.data?.items || []}
            loading={taskId ? task.isLoading : resource.isLoading}
            error={(taskId ? task.error : resource.error)?.userMessage}
            onRetry={taskId ? task.retry : resource.retry}
            emptyText="暂无复制或迁移记录"
            columns={[
              { key: 'sourceTitle', label: '题目' },
              { key: 'mode', label: '操作类型', render: (task) => (task.mode === 'MOVE' ? '迁移' : '复制') },
              { key: 'targetScope', label: '目标题库', render: (task) => targetNames[task.targetScope] },
              { key: 'profile', label: '资产范围', render: (task) => profileNames[task.profile] },
              {
                key: 'status',
                label: '进度',
                render: (task) => (
                  <>
                    {transferStates[task.status] || '状态待确认'}
                    {task.issue && <p>{task.issue}</p>}
                    {task.status === 'COMPLETED' && (
                      <p>
                        {task.mode === 'COPY'
                          ? '已创建独立副本。原题未改变，后续修改不会自动同步。'
                          : '目标题已接续维护，原题已移至历史归档。原提交和成绩仍保留。'}
                      </p>
                    )}
                    {task.mode === 'MOVE' && task.status === 'WAITING_TARGET_ACTION' && <p>等待目标题处理，原题仍保留。</p>}
                  </>
                ),
              },
            ]}
            actions={(task) => (
              <ToolbarGroup>
                {task.platformAdmissionId && pathname.startsWith('/platform-admin') && (
                  <Link
                    href={'/platform-admin/platform-admissions?admission=' + encodeURIComponent(task.platformAdmissionId)}
                  >
                    查看收录申请
                  </Link>
                )}
                {targetHref(task, pathname) && (
                  <Link href={targetHref(task, pathname)!}>
                    {task.status === 'WAITING_TARGET_ACTION' ? '完善目标题' : '查看目标题'}
                  </Link>
                )}
                {task.allowedActions.map((action) => (
                  <Button key={action} size="sm" variant="secondary" onClick={() => setSelection({ task, action })}>
                    {actions[action]}
                  </Button>
                ))}
              </ToolbarGroup>
            )}
          />
          {!taskId && resource.data && (
            <Pagination
              currentPage={page}
              pageSize={20}
              total={resource.data.total}
              totalPages={Math.ceil(resource.data.total / 20)}
              onPageChange={setPage}
            />
          )}
        </>
      )}
      {selection && (
        <ConfirmDialog
          isOpen
          title={actions[selection.action]}
          confirmText={actions[selection.action]}
          loading={busy}
          danger={
            selection.action === 'cancel' ||
            selection.action === 'approve' ||
            (selection.action === 'commit' && selection.task.mode === 'MOVE')
          }
          onClose={() => setSelection(null)}
          onConfirm={() => void apply()}
          message={
            selection.action === 'approve'
              ? '批准平台迁出后，原先公开的题面将以只读方式保留在原地址。评测数据与程序仍按原权限访问。'
              : selection.action === 'commit' && selection.task.mode === 'MOVE'
                ? `交付《${selection.task.sourceTitle}》后，原题将归档，原有提交和成绩仍保留。`
                : `${actions[selection.action]}《${selection.task.sourceTitle}》的${selection.task.mode === 'MOVE' ? '迁移' : '复制'}申请？`
          }
        />
      )}
    </>
  )
}
