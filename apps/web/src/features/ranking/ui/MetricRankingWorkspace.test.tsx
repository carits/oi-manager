// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import PersonalRankingsPage from '@/app/personal/rankings/page'
import StudentRatingPage from '@/components/organization-pages/student/rating/page'

const route = vi.hoisted(() => ({ path: '', query: new URLSearchParams(), getMetricRanking: vi.fn() }))
vi.mock('next/navigation', () => ({
  usePathname: () => route.path,
  useParams: () => ({ organizationId: '4' }),
  useSearchParams: () => route.query,
  useRouter: () => ({ replace: (path: string) => { route.query = new URL(path, 'https://example.test').searchParams } }),
}))
vi.mock('../api/rankingApi', () => route)
vi.mock('./PersonalRatingDashboard', () => ({ PersonalRatingDashboard: () => null }))
vi.mock('@/features/auth', () => ({ useAuth: () => ({ user: { userId: 2, organizationType: 'coach_studio' } }) }))
vi.mock('@/features/user-profile', () => ({ UserIdentityLink: () => null }))

it.each(['/org/4/rating', '/personal/rankings'])('%s 切换到贡献榜回到第一页，失败不沿用旧人数', async path => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  route.path = path
  route.query = new URLSearchParams('tab=solved&page=5&pageSize=20&q=alice&grade=3&includeGraduated=1&track=ACM')
  route.getMetricRanking.mockResolvedValueOnce({ items: [], total: 109, totalPages: 6 }).mockRejectedValueOnce(new Error())
  const host = document.createElement('div')
  const root = createRoot(host)
  const Page = path.startsWith('/org') ? StudentRatingPage : PersonalRankingsPage
  try {
    await act(async () => root.render(<Page />))
    expect(host.textContent).toContain('109')
    if (Page === StudentRatingPage) {
      expect(host.textContent).toContain('包含已毕业学员')
      expect(host.querySelector('section')?.getAttribute('aria-label')).toContain('教练工作室')
    }
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === '贡献')!.click())
    expect(Object.fromEntries(route.query)).toEqual({ tab: 'contribution', q: 'alice', pageSize: '20' })
    await act(async () => root.render(<Page />))
    expect(route.getMetricRanking).toHaveBeenLastCalledWith(expect.objectContaining({
      metric: 'contribution', query: expect.objectContaining({ page: 1, pageSize: 20, q: 'alice' }),
    }))
    expect(host.textContent).not.toContain('109')
    expect(host.querySelector('[role=alert]')).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
  }
})
