// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { NotificationBell } from './NotificationBell'

const api = vi.hoisted(() => ({
  organizationId: 1, listContextNotifications: vi.fn(), readContextNotification: vi.fn(), requestNavigation: vi.fn(),
}))
vi.mock('../api/notificationApi', () => api)
vi.mock('next/navigation', () => ({ usePathname: () => '/org/' + api.organizationId + '/overview' }))
vi.mock('@/features/auth', () => ({ useAuth: () => ({ user: { userId: 8, organizationId: api.organizationId } }) }))
vi.mock('@/features/workspace', () => ({ resolveNotificationHref: () => '/org/2/overview' }))
vi.mock('@/components/navigation/UnsavedChangesProvider', () => ({ useNavigationGuard: () => api }))

it('切换组织时重置铃铛，忽略旧组织延迟返回的列表、未读数和跳转', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  const host = document.createElement('div')
  const root = createRoot(host)
  let finishList!: (data: unknown) => void
  let finishRead!: (data: unknown) => void
  const list = (title: string, unreadCount: number) => ({ notifications: [{ id: title, title, type: 'message' }], unreadCount })
  api.listContextNotifications.mockReturnValueOnce(new Promise(resolve => { finishList = resolve }))
    .mockResolvedValueOnce(list('乙校消息', 2))
    .mockResolvedValueOnce(list('丙校消息', 0))
  api.readContextNotification.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve }))
  const change = async (id: number) => {
    api.organizationId = id
    await act(async () => root.render(<NotificationBell />))
    await act(async () => host.querySelector('button')!.click())
  }
  try {
    await change(1)
    await change(2)
    expect(api.listContextNotifications).toHaveBeenCalledTimes(2)
    await act(async () => finishList(list('甲校消息', 9)))
    expect(host.textContent).toContain('乙校消息')
    expect(host.textContent).not.toContain('甲校消息')
    expect(host.querySelector('button')?.getAttribute('aria-label')).toContain('2 条未读')
    await act(async () => host.querySelector<HTMLButtonElement>('article button')!.click())
    await change(3)
    await act(async () => finishRead({ ok: true, data: { unreadCount: 1 } }))
    expect(api.requestNavigation).not.toHaveBeenCalled()
    expect(host.textContent).toContain('丙校消息')
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('打开通知')
  } finally {
    await act(async () => root.unmount())
  }
})
