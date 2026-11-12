'use client'

import { useCallback, useEffect, useState } from 'react'
import type { GuardianManagerLink } from '@oi-manager/contracts'
import { decideGuardianLink, listOrganizationGuardianLinks } from '../api/guardianApi'
import { Button } from '@/components/ui/Button'
import { LoadError } from '@/components/ui/LoadError'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { publicErrorMessage } from '@/lib/humanErrors'
import styles from './GuardianPage.module.css'

const labels: Record<string, string> = { pending: '待确认', active: '已确认', revoked: '已撤销', expired: '已过期' }
export function GuardianLinkManagement({ organizationId }: { organizationId: string }) {
  const [items, setItems] = useState<GuardianManagerLink[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<number | null>(null)
  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const result = await listOrganizationGuardianLinks(organizationId)
      setItems(result.items)
    } catch (error) {
      setError(publicErrorMessage(error, '监护关系加载失败'))
    }
    setLoading(false)
  }, [organizationId])
  useEffect(() => { void load() }, [load])
  const decide = async (item: GuardianManagerLink, status: 'active' | 'revoked') => {
    setBusy(item.id)
    const result = await decideGuardianLink(item.id, { status, expectedUpdatedAt: item.updatedAt, reason: status === 'revoked' ? '组织负责人撤销' : undefined })
    setBusy(null)
    if (!result.ok) { setError(result.error.userMessage); return }
    await load()
  }
  if (error) return <div><LoadError compact message={error} onRetry={() => void load()} /></div>
  return <div className={styles.managerLinks}>{loading ? <p>正在加载监护关系…</p> : items.length ? items.map(item => <div className={styles.managerLink} key={item.id}><div><strong>{item.learner.displayName}</strong><span>@{item.learner.username} · 家长 @{item.guardian.username}</span></div><StatusBadge variant={item.status === 'active' ? 'success' : item.status === 'pending' ? 'warning' : 'neutral'}>{labels[item.status] ?? '状态待确认'}</StatusBadge><div className={styles.managerActions}>{item.status === 'pending' && <Button size="sm" loading={busy === item.id} onClick={() => void decide(item, 'active')}>确认关联</Button>}{item.status === 'active' && <Button size="sm" variant="secondary" loading={busy === item.id} onClick={() => void decide(item, 'revoked')}>撤销关联</Button>}</div></div>) : <p>暂无监护关系申请。</p>}</div>
}
