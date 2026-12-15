'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ProblemTransferBatchContracts as contracts,
  type TransferBatchInput,
  type TransferBatchSummary,
  type TransferBatchView,
} from '@oi-manager/contracts'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog, FormDialog } from '@/components/ui/Dialogs'
import { Input, Select } from '@/components/ui/FormControls'
import { Table } from '@/components/ui/Table'
import { Pagination } from '@/components/ui/Pagination'
import { ToolbarGroup } from '@/components/ui/Toolbar'
import { getMyOrganizations } from '@/features/organization-account'
import { readBatchPage, startBatch, applyBatchAction } from '../api/problemTransferApi'
import { publicErrorMessage } from '@/lib/humanErrors'
import { createClientUUID } from '@/lib/uuid'
import { libraryLabel, type LibraryDirectory, type LibraryScope } from '../model/problemLibraries'
import { profileNames, targetNames, transferStates } from '../model/transferLabels'
import styles from './ProblemTransfer.module.css'

const endpoint = '/api/problem-transfer-batches'
const batchStates: Record<string, string> = {
  ...transferStates,
  PENDING: '等待预检',
  READY: '可交付',
  BLOCKED: '预检阻断',
  FAILED: '申请失败',
  SCHEDULED: '待创建任务',
}
const destination = (b: TransferBatchSummary) =>
  b.targetScope === 'personal'
    ? '个人题库 · 账户 ' + b.targetUserId
    : b.targetScope === 'organization'
      ? '组织题库 · 组织 ' + b.targetOrganizationId
      : '平台题库'
const progress = (b: TransferBatchSummary) =>
  b.cancelled
    ? '已取消'
    : Object.entries(b.counts)
        .map(([k, n]) => (batchStates[k] ?? k) + ' ' + n)
        .join(' · ')
function Pager({ page, total, setPage }: { page: number; total: number; setPage: (n: number) => void }) {
  return (
    <Pagination
      currentPage={page}
      total={total}
      pageSize={20}
      totalPages={Math.ceil(total / 20)}
      onPageChange={setPage}
    />
  )
}
export function ProblemTransferBatches() {
  const { sessionKey } = useAuth()
  const { searchParams, updateQuery } = useUrlQuery()
  const id = searchParams.get('batch')
  const [page, setPage] = useState(1)
  const [create, setCreate] = useState(false)
  const list = useResource<{ items: TransferBatchSummary[]; total: number }>(
    id ? null : endpoint + '?page=' + page,
    { sessionKey, keepPreviousData: false, refreshInterval: 5000 },
  )
  if (id) return <BatchDetails key={id} id={id} onClose={() => updateQuery({ batch: null })} />
  return (
    <>
      <Button onClick={() => setCreate(true)}>新建批量操作</Button>
      <Table
        data={list.data?.items ?? []}
        loading={list.isLoading}
        error={list.error?.userMessage}
        onRetry={list.retry}
        emptyText="暂无批量操作"
        columns={[
          { key: 'createdAt', label: '创建时间', render: (b) => new Date(b.createdAt).toLocaleString() },
          { key: 'mode', label: '操作', render: (b) => (b.mode === 'MOVE' ? '迁移' : '复制') },
          { key: 'targetScope', label: '目标', render: destination },
          { key: 'total', label: '题数' },
          { key: 'counts', label: '进度', render: progress },
        ]}
        actions={(b) => (
          <Button variant="secondary" onClick={() => updateQuery({ batch: b.id })}>
            查看
          </Button>
        )}
      />
      {list.data && <Pager page={page} total={list.data.total} setPage={setPage} />}
      {create && (
        <BatchSetup
          onClose={() => setCreate(false)}
          onCreated={(id) => {
            setCreate(false)
            updateQuery({ batch: id })
          }}
        />
      )}
    </>
  )
}

function BatchDetails({ id, onClose }: { id: string; onClose: () => void }) {
  const { sessionKey } = useAuth()
  const { updateQuery } = useUrlQuery()
  const [page, setPage] = useState(1)
  const [action, setAction] = useState<'confirm' | 'retry' | 'cancel' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [moveText, setMoveText] = useState('')
  const resource = useResource<TransferBatchView>(endpoint + '/' + encodeURIComponent(id) + '?page=' + page, {
    sessionKey,
    keepPreviousData: false,
    refreshInterval: 5000,
  })
  const batch = resource.data
  async function exportResult() {
    if (!batch || busy) return
    setBusy(true)
    setError('')
    try {
      const records = [['来源题 ID', '标题', '进度', '处理结果', '任务编号']]
      const pages = Math.ceil(batch.total / 100)
      for (let n = 1; n <= pages; n++) {
        const result = await readBatchPage(id, n, 100)
        for (const item of result.items)
          records.push([
            item.sourceProblemId ? String(item.sourceProblemId) : '',
            item.title ?? '',
            batchStates[item.status] ?? item.status,
            item.issue ?? '',
            item.transferId ?? '',
          ])
      }
      const csv = records
        .map((row) =>
          row
            .map((value) => '"' + (/^[=+@\-\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"')
            .join(','),
        )
        .join('\r\n')
      const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = '题库转移-' + id + '.csv'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      setError(publicErrorMessage(err, '导出结果失败'))
    } finally {
      setBusy(false)
    }
  }
  async function execute() {
    if (!batch || !action || busy) return
    setBusy(true)
    setError('')
    try {
      const res = await applyBatchAction(id, action, batch.revision)
      if (!res.ok) setError(res.error.userMessage)
      setAction(null)
      await resource.retry()
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <ToolbarGroup>
        <Button variant="secondary" onClick={onClose}>
          返回批量记录
        </Button>
        {batch && (
          <Button variant="secondary" disabled={busy} onClick={() => void exportResult()}>
            导出结果
          </Button>
        )}
        {batch?.canConfirm && (
          <Button
            onClick={() => {
              setMoveText('')
              setAction('confirm')
            }}
          >
            确认办理 {batch.counts.READY} 题
          </Button>
        )}
        {batch?.canRetry && (
          <Button variant="secondary" onClick={() => setAction('retry')}>
            重试失败项
          </Button>
        )}
        {batch && !batch.confirmed && !batch.cancelled && (
          <Button variant="ghost" onClick={() => setAction('cancel')}>
            取消批量操作
          </Button>
        )}
      </ToolbarGroup>
      {batch && (
        <p>
          {destination(batch)} · {profileNames[batch.profile]} · 共 {batch.total} 题 · {progress(batch)}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <Table
        data={batch?.items ?? []}
        loading={resource.isLoading}
        error={resource.error?.userMessage}
        onRetry={resource.retry}
        emptyText="暂无批量项目"
        columns={[
          { key: 'title', label: '题目', render: (i) => i.title ?? '原题已停用或不可见' },
          { key: 'status', label: '进度', render: (i) => batchStates[i.status] },
          { key: 'issue', label: '处理结果', render: (i) => i.issue ?? '—' },
        ]}
        actions={(item) =>
          item.transferId ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => updateQuery({ queue: null, batch: null, task: item.transferId })}
            >
              打开转移任务
            </Button>
          ) : null
        }
      />
      {batch && <Pager page={page} total={batch.total} setPage={setPage} />}
      {batch && action === 'confirm' && (
        <FormDialog
          isOpen
          onClose={() => setAction(null)}
          title="确认批量操作"
          loading={busy}
          onSubmit={() => void execute()}
          submitText="确认办理"
          submitDisabled={batch.mode === 'MOVE' && moveText !== String(batch.counts.READY)}
        >
          <p>
            为已通过预检的 {batch.counts.READY} 道题分别创建{batch.mode === 'MOVE' ? '迁移' : '复制'}
            任务，目标为{destination(batch)}。每题单独审批和交付。
          </p>
          {batch.mode === 'MOVE' && (
            <label>
              输入办理题数以确认迁移
              <Input value={moveText} onChange={(e) => setMoveText(e.target.value)} />
            </label>
          )}
        </FormDialog>
      )}
      {batch && action && action !== 'confirm' && (
        <ConfirmDialog
          isOpen
          title={action === 'cancel' ? '取消批量操作' : '重试失败项'}
          danger={action === 'cancel'}
          loading={busy}
          onClose={() => setAction(null)}
          message={action === 'cancel' ? '停止本次预检并取消办理？' : '仅重试尚未成功的可重试项？'}
          onConfirm={() => void execute()}
        />
      )}
    </>
  )
}

function BatchSetup({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { sessionKey, user } = useAuth()
  const key = 'problem-batch-request:' + sessionKey
  const dir = useResource<LibraryDirectory>('/api/problem-libraries', { sessionKey, keepPreviousData: true, dedupingInterval: 60000 })
  const [source, setSource] = useState<LibraryScope | null>(null)
  const library = dir.data?.items.find((i) => i.scope === source) ?? dir.data?.items[0]
  const [target, setTarget] = useState<LibraryScope>('personal')
  const [recipient, setRecipient] = useState('')
  const [org, setOrg] = useState('')
  const [orgs, setOrgs] = useState<Array<{ id: number; name: string }>>([])
  const [mode, setMode] = useState<TransferBatchInput['mode']>('COPY')
  const [profile, setProfile] = useState<TransferBatchInput['profile']>('CONTENT_ONLY')
  const [all, setAll] = useState(false)
  const [selected, setSelected] = useState<number[]>([])
  const [page, setPage] = useState(1)
  const [input, setInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [pending, setPending] = useState<TransferBatchInput | null>(null)
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key)
      const parsed = raw && contracts.create.body.safeParse(JSON.parse(raw))
      setPending(parsed && parsed.success ? parsed.data : null)
    } catch {
      setPending(null)
    }
  }, [key])
  useEffect(() => {
    let live = true
    if (target === 'organization')
      void getMyOrganizations()
        .then((data) => {
          if (live) setOrgs(data.memberships.filter((m) => m.status === 'active').map((m) => m.Organization))
        })
        .catch((err) => {
          if (live) setError(publicErrorMessage(err, '可选组织读取失败'))
        })
    return () => {
      live = false
    }
  }, [target])
  const sameLibrary =
    library?.scope === target &&
    (target === 'platform' ||
      (target === 'organization' && !!org && library.organizationId === Number(org)) ||
      (target === 'personal' && (!recipient || Number(recipient) === user?.userId)))
  const query = new URLSearchParams({
    library: library?.scope ?? 'personal',
    page: String(page),
    pageSize: '20',
    keyword,
  })
  if (library?.organizationId) query.set('organizationId', String(library.organizationId))
  const candidates = useResource<{ data: Array<{ id: string; title: string; problemId: string }>; total: number }>(
    library && !all && !pending ? '/api/problems?' + query : null,
    { sessionKey, keepPreviousData: false },
  )
  async function submit() {
    if (!library || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const payload = pending ?? {
        clientRequestId: createClientUUID(),
        sourceScope: library.scope,
        selection: all ? { kind: 'library' as const } : { kind: 'selected' as const, sourceIds: selected },
        targetScope: target,
        ...(target === 'personal' && recipient ? { targetUserId: Number(recipient) } : {}),
        ...(target === 'organization' ? { targetOrganizationId: Number(org) } : {}),
        mode,
        profile,
      }
      sessionStorage.setItem(key, JSON.stringify(payload))
      setPending(payload)
      const res = await startBatch(payload)
      if (!res.ok) {
        if (
          res.error.kind === 'http' &&
          res.error.status >= 400 &&
          res.error.status < 500 &&
          res.error.status !== 408
        ) {
          sessionStorage.removeItem(key)
          setPending(null)
        }
        setError(res.error.userMessage)
        return
      }
      sessionStorage.removeItem(key)
      onCreated(res.data.id)
    } catch (err) {
      setError(publicErrorMessage(err, '结果待确认，请用原请求重试'))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <FormDialog
      isOpen
      size="lg"
      title="新建批量操作"
      onClose={onClose}
      loading={busy}
      submitText={pending ? '核对原操作' : '固定选择并预检'}
      onSubmit={() => void submit()}
      submitDisabled={
        !library ||
        (!pending &&
          ((!all && !selected.length) ||
            (target === 'organization' && !org) ||
            (target === 'personal' &&
              !!recipient &&
              (!/^[1-9]\d*$/.test(recipient) || !Number.isSafeInteger(Number(recipient))))))
      }
    >
      <div className={styles.form}>
        {error && <p role="alert">{error}</p>}
        {dir.error && <p role="alert">{dir.error.userMessage}</p>}
        {pending ? (
          <p>上一次申请的结果待确认。</p>
        ) : (
          <>
            <label>
              来源题库
              <Select
                value={library?.scope ?? ''}
                onChange={(e) => {
                  setSource(e.target.value as LibraryScope)
                  setSelected([])
                  setPage(1)
                }}
              >
                {dir.data?.items.map((i) => (
                  <option key={i.scope} value={i.scope}>
                    {libraryLabel[i.scope]}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              选择范围
              <Select value={all ? 'library' : 'selected'} onChange={(e) => setAll(e.target.value === 'library')}>
                <option value="selected">勾选题目</option>
                <option value="library">整个题库</option>
              </Select>
            </label>
            {all ? (
          <p>预检时会固定当前可见且未停用的全部题目。</p>
            ) : (
              <>
                <ToolbarGroup>
                  <Input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    aria-label="搜索题号或标题"
                    placeholder="题号或标题"
                  />
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setPage(1)
                      setKeyword(input.trim())
                    }}
                  >
                    搜索
                  </Button>
                </ToolbarGroup>
                <p>已选 {selected.length} / 100 题</p>
                <Table
                  data={candidates.data?.data ?? []}
                  loading={candidates.isLoading}
                  error={candidates.error?.userMessage}
                  onRetry={candidates.retry}
                  columns={[
                    {
                      key: 'select',
                      label: '选择',
                      render: (p) => (
                        <input
                          type="checkbox"
                          aria-label={'选择 ' + p.title}
                          checked={selected.includes(Number(p.id))}
                          disabled={!selected.includes(Number(p.id)) && selected.length >= 100}
                          onChange={(e) =>
                            setSelected((ids) =>
                              ids.includes(Number(p.id))
                                ? ids.filter((id) => id !== Number(p.id))
                                : [...ids, Number(p.id)],
                            )
                          }
                        />
                      ),
                    },
                    { key: 'problemId', label: '题号' },
                    { key: 'title', label: '标题' },
                  ]}
                />
                {candidates.data && <Pager page={page} total={candidates.data.total} setPage={setPage} />}
              </>
            )}
            <label>
              目标题库
              <Select value={target} onChange={(e) => setTarget(e.target.value as LibraryScope)}>
                {Object.entries(targetNames).map(([v, n]) => (
                  <option value={v} key={v}>
                    {n}
                  </option>
                ))}
              </Select>
            </label>
            {target === 'personal' && (
              <label>
                接收账户 ID（留空则为本人）
                <Input value={recipient} inputMode="numeric" onChange={(e) => setRecipient(e.target.value)} />
              </label>
            )}
            {sameLibrary && <p>批量操作需要选择不同的目标题库。</p>}
            {target === 'personal' && recipient && !sameLibrary && <p>其他接收人须在自己的转移记录中确认接收。</p>}
            {target === 'organization' && (
              <label>
                接收组织
                <Select value={org} onChange={(e) => setOrg(e.target.value)}>
                  <option value="">选择组织</option>
                  {orgs.map((o) => (
                    <option value={o.id} key={o.id}>
                      {o.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <label>
              操作
              <Select
                value={mode}
                onChange={(e) => {
                  const next = e.target.value === 'MOVE' ? 'MOVE' : 'COPY'
                  setMode(next)
                  setProfile(next === 'MOVE' ? 'AUTHORING_FULL' : 'CONTENT_ONLY')
                }}
              >
                <option value="COPY">复制</option>
                <option value="MOVE">迁移</option>
              </Select>
            </label>
            <label>
              资产范围
              <Select
                value={profile}
                disabled={mode === 'MOVE'}
                onChange={(e) => setProfile(e.target.value as typeof profile)}
              >
                {Object.entries(profileNames).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </Select>
            </label>
          </>
        )}
      </div>
    </FormDialog>
  )
}
