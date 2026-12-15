// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { SWRConfig } from 'swr'
import { expect, it, vi } from 'vitest'
import { SubmissionList } from './SubmissionList'

const api = vi.hoisted(() => ({ searchParams: new URLSearchParams('problemId=1000'), query: vi.fn() }))
vi.mock('next/navigation', () => ({
  usePathname: () => '/personal/submissions', useRouter: () => ({}), useSearchParams: () => api.searchParams,
}))
vi.mock('next/dynamic', () => ({ default: () => () => null }))
vi.mock('@/lib/apiClient', () => ({ default: api }))
vi.mock('@/features/user-profile', () => ({ UserIdentityLink: () => null }))
vi.mock('@/features/auth', () => ({ useAuth: () => ({ user: { accountRole: 'user' }, sessionKey: 'session' }) }))

it('轮询失败展示上次结果和更新时间，切换筛选后不能展示旧结果', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  vi.useFakeTimers()
  const host = document.createElement('div')
  const root = createRoot(host)
  const config = { provider: () => new Map() }
  const render = () => root.render(<SWRConfig value={config}><SubmissionList viewRole="student" /></SWRConfig>)
  const row = { id: 12345, result: 'judging', problemId: '1000', oj: 'carits', language: 'cpp' }
  api.query.mockResolvedValueOnce({ submissions: [row], total: 1 })
    .mockRejectedValueOnce({ userMessage: '刷新失败' })
    .mockResolvedValueOnce({ submissions: [{ ...row, result: 'accepted' }], total: 1 })
    .mockRejectedValueOnce({ userMessage: '读取下一题失败' })
  try {
    await act(async () => render())
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(host.textContent).toContain('#12345')
    expect(host.textContent).toContain('更新失败，当前显示上次结果')
    expect(host.textContent).toContain('上次更新于')
    await act(async () => host.querySelector<HTMLButtonElement>('[role=alert] button')!.click())
    expect(host.querySelector('[role=alert]')).toBeNull()
    api.searchParams = new URLSearchParams('problemId=1001')
    await act(async () => render())
    expect(host.textContent).not.toContain('#12345')
    expect(host.textContent).toContain('读取下一题失败')
  } finally {
    await act(async () => root.unmount())
    vi.useRealTimers()
  }
})
