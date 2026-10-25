'use client'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { UserAvatar } from '@/components/user/UserAvatar'
import { findCollaborationTarget, grantCollaboration, listCollaborators, revokeCollaboration } from '../api/problemContributorApi'
import styles from './ProblemJudgeAssetsPanel.module.css'
export function ProblemCollaborators({ problemId }: { problemId: string }) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof listCollaborators>>>()
  const [username, setUsername] = useState('')
  const [target, setTarget] = useState<Awaited<ReturnType<typeof findCollaborationTarget>>>()
  const [preset, setPreset] = useState<'asset_contributor' | 'data_contributor'>('asset_contributor')
  const [expires, setExpires] = useState('')
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [reload, setReload] = useState(0)
  useEffect(() => {
    let live = true
    void listCollaborators(problemId).then(value => { if (live) setRows(value) }).catch(() => { if (live) setError('协作者列表读取失败，请重试') })
    return () => { live = false }
  }, [problemId, reload])
  const run = async (operation: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true); setError('')
    try { await operation(); setReload(value => value + 1) }
    catch { setError('操作未完成，请刷新核对账号、权限或其他人的修改后重试') }
    finally { setBusy(false) }
  }
  const revoke = (row: NonNullable<typeof rows>[number]) => {
    void run(() => revokeCollaboration(problemId, row.id, row.revision))
  }
  return <section className={styles.card} aria-label="定向协作授权"><h3>定向协作授权</h3>
    <p>协作者只能建设评测资产，不能编辑题面、发布题目或启用正式资产。授权立即生效，撤销后排队任务也会重新检查权限。</p>
    <div className={styles.formRow}>
      <label>用户名<Input value={username} onChange={event => { setUsername(event.target.value); setTarget(undefined) }} /></label>
      <Button disabled={busy || !username.trim()} onClick={() => void run(async () => { setTarget(await findCollaborationTarget(problemId, username.trim())) })}>查找账号</Button>
    </div>
    {target === null && <p>没有找到可授权的有效账号</p>}
    {target && <><p>已选择 @{target.username}</p><div className={styles.formRow}>
      <label>协作范围<Select value={preset} onChange={event => setPreset(event.target.value as typeof preset)}><option value="asset_contributor">程序与数据协作</option><option value="data_contributor">仅数据协作</option></Select></label>
      <label>有效期（留空长期有效）<Input type="datetime-local" value={expires} onChange={event => setExpires(event.target.value)} /></label>
      <Button variant="primary" disabled={busy} onClick={() => void run(async () => { await grantCollaboration(problemId, { targetUserId: target.id, preset, expiresAt: expires ? new Date(expires).toISOString() : null }); setTarget(undefined); setUsername('') })}>确认授权</Button>
    </div></>}
    {error && <p role="alert">{error}<Button variant="ghost" onClick={() => setReload(value => value + 1)}>重读授权</Button></p>}
    {!rows ? <p role="status">正在读取协作者</p> : rows.length ? <ul>{rows.map(row => <li key={row.id}>
      <UserAvatar username={row.User.username} avatar={row.User.avatar} size="sm" /> @{row.User.username} · {row.preset === 'asset_contributor' ? '程序与数据协作' : '数据协作'} · {row.status === 'active' ? (row.expiresAt && new Date(row.expiresAt) <= new Date() ? '已过期' : '有效') : row.status === 'revoked' ? '已撤销' : '已过期'}
      {row.status === 'active' && <Button variant="ghost" size="sm" disabled={busy} onClick={() => revoke(row)}>撤销授权</Button>}
    </li>)}</ul> : <p>尚未添加协作者</p>}
  </section>
}
