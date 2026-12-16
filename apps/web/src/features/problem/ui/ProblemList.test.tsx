import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ProblemList } from './ProblemList'

const navigation = vi.hoisted(() => ({ pathname: '', library: '' }))

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams({ library: navigation.library }),
  useRouter: () => ({ replace: vi.fn() }),
}))
vi.mock('@/features/auth', () => ({ useAuth: () => ({ sessionKey: '题库列表测试' }) }))
vi.mock('./ProblemTagFilters', () => ({ ProblemTagFilters: () => null, tagFilterKeys: [] }))
vi.mock('./ProblemTransferCenter', () => ({ ProblemTransferCenter: () => null }))
vi.mock('@/hooks/useResource', () => ({
  useResource: (url: string | null) => {
    const state = { state: 'ready', refreshing: false }
    if (url === '/api/problem-libraries') {
      return { state, data: { items: [
        { scope: 'personal', organizationId: null, canCreate: true },
        { scope: 'organization', organizationId: 42, canCreate: true },
        { scope: 'platform', organizationId: null, canCreate: false },
      ] } }
    }
    if (url?.startsWith('/api/problems?')) {
      return { state, data: { total: 1, totalPages: 1, data: [{
        id: '79',
        platform: 'carits',
        problemId: '1000',
        title: '整数查找',
        status: 'published',
        ownerId: '319',
        ownerName: '测试教师',
        permissions: { canEdit: true },
        solveStatus: 'accepted',
        localEvaluation: { state: 'incomplete', formalCaseCount: 10, sampleCaseCount: 0 },
      }] } }
    }
    return { state }
  },
}))

it.each([
  { library: 'platform', pathname: '/org/42/problems', role: 'teacher', keptLabel: '已通过' },
  { library: 'organization', pathname: '/org/42/problems', role: 'teacher', keptLabel: '已发布' },
  { library: 'personal', pathname: '/personal/problems', role: 'student', keptLabel: '编辑' },
] as const)('$library 题库隐藏评测配置诊断', ({ library, pathname, role, keptLabel }) => {
  Object.assign(navigation, { library, pathname })
  const page = renderToStaticMarkup(<ProblemList role={role} />)

  expect(page).toContain('>标题</th>')
  expect(page).toContain('整数查找')
  expect(page).toContain(keptLabel)
  if (library === 'organization') {
    expect(page).toContain('href="/profile/user/319"')
  }
  expect(page).not.toMatch(/本地评测|待完善|正式 10|样例 0/)
})
