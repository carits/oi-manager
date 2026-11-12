'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/features/auth'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import { FormDialog } from '@/components/ui/Dialogs'
import { Input, Select } from '@/components/ui/FormControls'
import { DataTable, type DataTableColumn } from '@/components/ui/DataTable'
import { createRegistrationInvitations, listRegistrationInvitations, revokeRegistrationInvitation } from '../api/organizationAccountApi'
import styles from './OrganizationJoinManagement.module.css'

type Row = {
  id: number
  memberRole: 'student' | 'teacher'
  status: string
  expiresAt: string
  redeemedAt: string | null
  createdAt: string
}
type Generated = { id: number; code: string; url: string; expiresAt: string; memberRole: 'student' | 'teacher' }
const statusLabel: Record<string, string> = {
  pending: '待使用', redeemed: '已使用', expired: '已过期', revoked: '已撤销',
}

export function RegistrationInvitationManagement({ organizationId, isPrincipal }: {
  organizationId: string
  isPrincipal: boolean
}) {
  const { user } = useAuth()
  const terms = getOrganizationTerms(user?.organizationType)
  const [items, setItems] = useState<Row[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [count, setCount] = useState(1)
  const [memberRole, setMemberRole] = useState<'student' | 'teacher'>('student')
  const [realName, setRealName] = useState('')
  const [generated, setGenerated] = useState<Generated[] | null>(null)
  const [revokeId, setRevokeId] = useState<number | null>(null)
  const load = useCallback(async (nextPage = 1, append = false) => {
    setLoading(true); setError('')
    try {
      const result = await listRegistrationInvitations(organizationId, { page: nextPage, pageSize: 20 })
      setItems(current => append ? [...current, ...result.invitations] : result.invitations)
      setPage(result.page); setHasMore(result.hasMore)
    }
    catch { setError('邀请码记录加载失败，请重试') }
    finally { setLoading(false) }
  }, [organizationId])
  useEffect(() => { void load(1, false) }, [load])
  const create = async () => {
    setSaving(true); setError('')
    try {
      const result = await createRegistrationInvitations(organizationId, {
        memberRole, count, ...(count === 1 && realName.trim() ? { realName: realName.trim() } : {}),
      })
      if (!result.ok) { setError(result.error.userMessage || '邀请码生成失败'); return }
      setGenerated(result.data.invitations)
      await load(1, false)
    } catch { setError('邀请码生成失败，请稍后重试') }
    finally { setSaving(false) }
  }
  const revoke = async () => {
    if (revokeId === null) return
    setSaving(true); setError('')
    try {
      const result = await revokeRegistrationInvitation(organizationId, revokeId)
      if (!result.ok) { setError(result.error.userMessage || '邀请码撤销失败'); return }
      setRevokeId(null); await load(1, false)
    } catch { setError('邀请码撤销失败，请重试') }
    finally { setSaving(false) }
  }
  const columns: DataTableColumn<Row>[] = [
    { key: 'id', label: '编号', render: item => String(item.id) },
    { key: 'memberRole', label: '授权身份', render: item => item.memberRole === 'teacher' ? terms.coach : terms.learner },
    { key: 'createdAt', label: '生成时间', render: item => new Date(item.createdAt).toLocaleString('zh-CN') },
    { key: 'expiresAt', label: '截止时间', render: item => new Date(item.expiresAt).toLocaleString('zh-CN') },
    { key: 'status', label: '状态', render: item => statusLabel[item.status] || '状态待确认' },
  ]
  return <section className={styles.root} aria-labelledby="registration-invite-title">
    <h3 id="registration-invite-title">个人一次性邀请码</h3>
    <p>每枚邀请码只能使用一次，有效期 7 天。明文仅在生成时显示，请通过可信线下方式发给对应学员；负责人身份请先由组织负责人确认。</p>
    {error && <p role="alert">{error}</p>}
    <div className={styles.toolbar}><Button onClick={() => { setGenerated(null); setOpen(true) }}>生成邀请码</Button></div>
    <DataTable data={items} columns={columns} loading={loading} emptyText="尚无个人邀请码" actions={item =>
      item.status === 'pending' ? <Button variant="secondary" size="sm" onClick={() => setRevokeId(item.id)}>撤销</Button> : null} />
    {hasMore && <div className={styles.toolbar}><Button variant="secondary" loading={loading} onClick={() => void load(page + 1, true)}>加载更多邀请码</Button></div>}
    <FormDialog isOpen={open} onClose={() => { if (!saving) setOpen(false) }} title="生成个人邀请码" size="md"
      loading={saving} footer={<div className={styles.dialogActions}>
        {generated ? <Button onClick={() => { setOpen(false); setGenerated(null) }}>我已保存邀请码</Button> :
          <><Button variant="secondary" onClick={() => setOpen(false)}>取消</Button><Button loading={saving} onClick={() => void create()}>生成</Button></>}
      </div>}>
      {generated ? <div><p>请现在保存；关闭后无法再次查看明文。</p><ul>{generated.map(item =>
        <li key={item.id}><div><strong>{item.memberRole === 'teacher' ? terms.coach : terms.learner}</strong>（到期：{new Date(item.expiresAt).toLocaleString('zh-CN')}）</div><a href={item.url} target="_blank" rel="noreferrer">{item.url}</a><small>邀请码：<code>{item.code}</code></small></li>)}</ul></div> :
        <div className={styles.form}>
          {isPrincipal && <label>授权身份<Select value={memberRole} onChange={event => setMemberRole(event.target.value as 'student' | 'teacher')}><option value="student">{terms.learner}</option><option value="teacher">{terms.coach}</option></Select></label>}
          <label>生成数量（最多 30）<Input type="number" min={1} max={30} value={count} onChange={event => setCount(Number(event.target.value))} /></label>
          {count === 1 && <label>指定姓名（可选）<Input value={realName} onChange={event => setRealName(event.target.value)} /></label>}
        </div>}
    </FormDialog>
    <FormDialog isOpen={revokeId !== null} onClose={() => setRevokeId(null)} title="撤销邀请码" size="sm"
      description="撤销后，这枚邀请码不能再用于加入组织。" loading={saving}
      footer={<div className={styles.dialogActions}><Button variant="secondary" onClick={() => setRevokeId(null)}>取消</Button><Button variant="danger" loading={saving} onClick={() => void revoke()}>确认撤销</Button></div>}>
      <p>请确认已通知尚未使用这枚邀请码的人。</p>
    </FormDialog>
  </section>
}
