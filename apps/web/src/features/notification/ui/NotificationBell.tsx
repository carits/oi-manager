'use client'

import { publicErrorMessage } from '@/lib/humanErrors'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, UserPlus } from 'lucide-react'
import { usePathname } from 'next/navigation'
import type { UserNotification } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/features/auth'
import { resolveNotificationHref } from '@/features/workspace'
import { useNavigationGuard } from '@/components/navigation/UnsavedChangesProvider'
import { resolveNavigationContext, type NavigationContext } from '@/lib/navigationContext'
import {
  listContextNotifications,
  readAllContextNotifications,
  readContextNotification,
  respondToNotification,
} from '../api/notificationApi'
import styles from '@/components/AppShell.module.css'

export function NotificationBell() {
  const pathname = usePathname()
  const { user, sessionKey } = useAuth()
  const context = resolveNavigationContext(pathname, user)
  if (!user?.userId || (context.organizationId && context.organizationId !== String(user.organizationId))) return null

  // 切换身份时同时清除预览、未读数和请求锁，旧请求不能阻塞新组织。
  const scope = JSON.stringify([user.userId, sessionKey, context.workspace, context.organizationId])
  return <ScopedNotificationBell key={scope} {...context} />
}

function ScopedNotificationBell({ workspace: context, organizationId }: NavigationContext) {
  const { requestNavigation } = useNavigationGuard()
  const [open, setOpen] = useState(false)
  const [notifications, setNotifications] = useState<UserNotification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [error, setError] = useState('')
  const [processingId, setProcessingId] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const lastLoadedAtRef = useRef(0)
  const inFlightRef = useRef(false)

  const load = useCallback(async (force = false) => {
    const now = Date.now()
    if (!rootRef.current || inFlightRef.current) return
    if (!force && now - lastLoadedAtRef.current < 15000) return
    inFlightRef.current = true
    try {
      const data = await listContextNotifications(10)
      if (!rootRef.current) return
      lastLoadedAtRef.current = Date.now()
      setNotifications(data.notifications); setUnreadCount(data.unreadCount); setError('')
    } catch (cause) {
      setError(publicErrorMessage(cause, '通知加载失败'))
    } finally {
      inFlightRef.current = false
    }
  }, [])
  useEffect(() => {
    void load(true)
    const timer = window.setInterval(() => void load(true), 45000)
    const focus = () => void load(false)
    window.addEventListener('focus', focus)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', focus) }
  }, [load])
  useEffect(() => {
    const outside = (event: MouseEvent) => { if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', outside); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape) }
  }, [])

  const markRead = async (id: string) => {
    const response = await readContextNotification(id)
    if (response.ok) { setNotifications(current => current.map(item => item.id === id ? { ...item, readAt: item.readAt || new Date().toISOString() } : item)); setUnreadCount(response.data.unreadCount) }
  }
  const openNotification = async (notification: UserNotification) => {
    await markRead(notification.id)
    if (!rootRef.current) return
    const href = resolveNotificationHref(context, organizationId, notification.href)
    if (href) { setOpen(false); requestNavigation(href, { hard: href.startsWith('/org/') }) }
  }
  const act = async (notification: UserNotification, action: string) => {
    if (action === 'view') return openNotification(notification)
    setProcessingId(notification.id)
    const response = await respondToNotification(notification, action)
    setProcessingId(null)
    if (response.ok || (!response.ok && response.error.code?.includes('ALREADY_PROCESSED'))) await load(true)
    else if (!response.ok) setError(response.error.userMessage || '操作失败，请重试')
  }

  return <div className={styles.notificationRoot} ref={rootRef}>
    <Button variant="ghost" type="button" className={styles.notificationButton} onClick={() => setOpen(current => !current)} aria-expanded={open} aria-haspopup="true" aria-label={unreadCount ? `打开通知，${unreadCount} 条未读` : '打开通知'} title="通知"><Bell size={20} aria-hidden="true" />{unreadCount > 0 && <span className={styles.notificationBadge}>{unreadCount > 99 ? '99+' : unreadCount}</span>}</Button>
    {open && <div className={styles.notificationPanel} role="region" aria-label="通知">
      <div className={styles.notificationHeader}><strong>通知</strong><Button variant="ghost" type="button" className={styles.readAllButton} disabled={!unreadCount} onClick={async () => { const response = await readAllContextNotifications(); if (response.ok) await load(true); else setError(response.error.userMessage || '全部已读失败，请重试') }}>全部已读</Button></div>
      <div className={styles.notificationList}>{error && <p className={styles.notificationError} role="status">{error}</p>}{!error && notifications.length === 0 && <p className={styles.notificationEmpty}>暂时没有新通知</p>}{notifications.map(notification => <article key={notification.id} className={`${styles.notificationItem} ${!notification.readAt ? styles.notificationUnread : ''}`}>
        <Button variant="ghost" type="button" className={styles.notificationContent} onClick={() => void openNotification(notification)}><span className={styles.notificationIcon} aria-hidden="true">{notification.type.includes('join_application') ? <UserPlus size={17} /> : <Bell size={17} />}</span><span className={styles.notificationText}><strong>{notification.title}</strong><span>{notification.body}</span><time>{new Date(notification.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time></span>{!notification.readAt && <span className={styles.unreadDot} aria-label="未读" />}</Button>
        {notification.actionable && <div className={styles.notificationActions}>{(notification.actions || []).map(action => <Button key={action.key} variant="ghost" type="button" className={action.style === 'primary' ? styles.primaryAction : styles.secondaryAction} disabled={processingId === notification.id} onClick={() => void act(notification, action.key)}>{action.label}</Button>)}</div>}
      </article>)}</div>
      <div className={styles.notificationHeader}><Button variant="ghost" type="button" onClick={() => { setOpen(false); requestNavigation('/account/notifications') }}>查看全部通知</Button></div>
    </div>}
  </div>
}
