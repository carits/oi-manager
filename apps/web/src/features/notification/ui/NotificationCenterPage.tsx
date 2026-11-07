'use client'

import { publicErrorMessage } from '@/lib/humanErrors'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import type { NotificationFilter, UserNotification } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Empty } from '@/components/ui/Empty'
import { LoadError } from '@/components/ui/LoadError'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { useToast } from '@/components/ui/Toast'
import { resolveNotificationHref } from '@/features/workspace'
import { listAccountNotifications, readAccountNotification, readAllAccountNotifications, respondToNotification } from '../api/notificationApi'
import styles from './NotificationCenterPage.module.css'
import { useNavigationGuard } from '@/components/navigation/UnsavedChangesProvider'
import { useUrlQuery } from '@/hooks/useUrlQuery'

export default function NotificationCenterPage() {
  const toast = useToast()
  const { requestNavigation } = useNavigationGuard()
  const { searchParams, updateQuery } = useUrlQuery()
  const requestedFilter = searchParams.get('notificationFilter') as NotificationFilter | null
  const filter: NotificationFilter = requestedFilter === 'unread' || requestedFilter === 'actionable' ? requestedFilter : 'all'
  const [items, setItems] = useState<UserNotification[]>([])
  const [loadedFilter, setLoadedFilter] = useState<NotificationFilter | null>(null)
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionKey, setActionKey] = useState<string | null>(null)
  const [page, setPage] = useState(1), [hasMore, setHasMore] = useState(false)
  const requestSeq = useRef(0)
  const load = useCallback(async (nextPage = 1, append = false) => {
    const seq = ++requestSeq.current
    setLoading(true)
    setLoadError(null)
    try {
      const data = await listAccountNotifications(filter, nextPage)
      if (seq !== requestSeq.current) return
      setItems(current => {
        const merged = append ? [...current, ...data.notifications] : data.notifications
        const seen = new Set<string>()
        return merged.filter(item => !seen.has(item.id) && (seen.add(item.id), true))
      })
      setUnreadCount(data.unreadCount); setHasMore(data.hasMore); setPage(nextPage); setLoadedFilter(filter)
    } catch (cause) {
      if (seq !== requestSeq.current) return
      setLoadError(publicErrorMessage(cause, '通知暂时无法加载'))
    } finally {
      if (seq === requestSeq.current) setLoading(false)
    }
  }, [filter])
  useEffect(() => { void load(1) }, [load])
  const open = async (item: UserNotification) => {
    if (!item.readAt) await readAccountNotification(item.id)
    const href = resolveNotificationHref(item.organizationId ? 'organization' : 'personal', item.organizationId || undefined, item.href)
    if (href) requestNavigation(href, { hard: href.startsWith('/org/') })
    else await load(1)
  }
  const act = async (item: UserNotification, action: string) => {
    if (action === 'view') return open(item)
    const key = `${item.id}:${action}`
    if (actionKey) return
    setActionKey(key)
    try {
      const response = await respondToNotification(item, action)
      if (!response.ok) toast.error(response.error.userMessage || '操作失败')
      await load(1)
    } finally {
      setActionKey(null)
    }
  }
  return <PageFrame width="reading">
    <PageHeader title="消息中心" description="汇总你的账号通知和所有已加入组织的通知。" actions={<Button variant="secondary" disabled={!unreadCount} onClick={async () => { const response = await readAllAccountNotifications(); if (!response.ok) return toast.error(response.error.userMessage || '全部已读失败'); await load(1) }}>全部已读</Button>} />
    <SegmentedControl label="通知筛选" value={filter} onChange={value => updateQuery({ notificationFilter: value === 'all' ? null : value })} items={[{ value: 'all', label: '全部' }, { value: 'unread', label: `未读${unreadCount ? ` ${unreadCount}` : ''}` }, { value: 'actionable', label: '待处理' }]} />
    {loading && loadedFilter !== filter ? <p className={styles.state}>正在加载通知…</p> : loadError && loadedFilter !== filter ? <LoadError compact message={loadError} onRetry={() => void load(1)} /> : loadedFilter !== filter || items.length === 0 ? <Empty title="暂无通知" description={filter === 'all' ? '新的组织、团队和账号消息会显示在这里。' : '当前筛选下没有通知。'} /> : <div className={styles.list}>
      {loading && <p className={styles.state} role="status">正在刷新通知…</p>}
      {loadError && <LoadError compact message={loadError} onRetry={() => void load(1)} />}
      {items.map(item => <article className={`${styles.item} ${!item.readAt ? styles.unread : ''}`} key={item.id}>
        <span className={styles.icon}><Bell size={18} /></span><div className={styles.body}><Button variant="ghost" className={styles.content} onClick={() => void open(item)}><strong>{item.title}</strong><span>{item.body}</span>{item.organizationName && <span>来源组织：{item.organizationName}</span>}<time>{new Date(item.createdAt).toLocaleString('zh-CN')}</time></Button>{item.actionable && <div className={styles.actions}>{(item.actions || []).map(action => <Button key={action.key} variant={action.style === 'primary' ? 'primary' : 'secondary'} loading={actionKey === `${item.id}:${action.key}`} disabled={Boolean(actionKey)} onClick={() => void act(item, action.key)}>{action.label}</Button>)}</div>}</div>
      </article>)}{hasMore && <Button variant="secondary" loading={loading} onClick={() => void load(page + 1, true)}>加载更多通知</Button>}
    </div>}
  </PageFrame>
}
