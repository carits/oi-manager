import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ProblemList } from './ProblemList'

const navigation = vi.hoisted(() => ({ pathname: '', query: '', request: '' }))

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.query),
  useRouter: () => ({ replace: vi.fn() }),
}))
vi.mock('@/features/auth', () => ({ useAuth: () => ({
  sessionKey: '题库列表测试', user: { userId: 1, organizationId: 42, organizationName: '星河中学' },
}) }))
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
      navigation.request = url
      return { state, data: { total: 3, totalPages: 1, data: [{
        id: 79,
        platform: 'carits',
        libraryScope: 'organization',
        visibility: 'public',
        problemId: '1000',
        title: '整数查找',
        status: 'published',
        ownerId: 319,
        ownerName: '测试教师',
        ownerAvatar: '/api/files/319/public',
        permissions: { canEdit: true },
        solveStatus: 'accepted',
        algorithmTags: ['二分查找'],
        localEvaluation: { state: 'incomplete', formalCaseCount: 10, sampleCaseCount: 0 },
      }, { id: 80, problemId: '1001', title: '数组求和', solveStatus: 'failed', visibility: 'private', ownerName: '用户甲' },
      { id: 81, problemId: '1002', title: '矩阵旋转' }] } }
    }
    return { state }
  },
}))

it.each([
  { library: 'platform', pathname: '/org/42/problems', role: 'teacher', keptLabel: '已通过' },
  { library: 'organization', pathname: '/org/42/problems', role: 'teacher', keptLabel: '已发布' },
  { library: 'personal', pathname: '/personal/problems', role: 'student', keptLabel: '编辑' },
] as const)('$library 题库隐藏评测配置诊断', ({ library, pathname, role, keptLabel }) => {
  Object.assign(navigation, { query: 'library=' + library, pathname })
  const page = renderToStaticMarkup(<ProblemList role={role} />)

  expect(page).toContain('>标题</th>')
  expect(page).toContain('整数查找')
  expect(page).toContain(keptLabel)
  if (library === 'organization') {
    expect(page).toContain('href="/profile/user/319?organizationId=42"')
  }
  expect(page).not.toMatch(/本地评测|待完善|正式 10|样例 0/)
})

it.each(['/personal/problems', '/org/42/problems'])('找题使用七列表格，默认仅显示已通过状态 %s', pathname => {
  Object.assign(navigation, { pathname, query: '' })
  const page = renderToStaticMarkup(<ProblemList role={pathname.startsWith('/org/') ? 'teacher' : 'student'} />)
  expect(page).toContain('显示练习进度')
  expect([...page.matchAll(/<th [^>]*>([^<]+)<\/th>/g)].map(match => match[1]))
    .toEqual(['来源平台', '题号', '做题状态', '标题', '所有者', '可见范围', '难度'])
  expect(page).toContain('数组求和')
  expect(page).toContain('矩阵旋转')
  expect(page).not.toMatch(/未通过|未尝试|已尝试/)
  expect(page.match(/>已通过</g)).toHaveLength(1)
  expect(page.match(/data-label="做题状态"><\/td>/g)).toHaveLength(2)
  expect(page).toMatch(/data-label="题号"><a [^>]*href="[^"]*problems\/79\?[^"]*"[^>]*>1000<\/a>/)
  expect(page).toContain('>公开</span>')
  expect(page).toContain('>私有</span>')
  expect(page).toContain('data-label="可见范围">—</td>')
  expect(page).toMatch(/整数查找<\/a><\/div><\/td>/)
  expect(page).not.toContain('circle-check')
})

it.each([
  ['/personal/problems', '/profile/user/319'],
  ['/org/42/problems', '/profile/user/319?organizationId=42'],
])('找题显示所有者，缺少账号编号或名称时不生成错误链接 %s', (pathname, href) => {
  Object.assign(navigation, { pathname, query: '' })
  const page = renderToStaticMarkup(<ProblemList role={pathname.startsWith('/org/') ? 'teacher' : 'student'} />)
  const owners = [...page.matchAll(/data-label="所有者">([\s\S]*?)<\/td>/g)].map(match => match[1])
  expect(owners).toHaveLength(3)
  expect(owners[0]).toContain('href="' + href + '"')
  expect(owners[0]).toContain('测试教师')
  expect(owners[0]).toMatch(/<a [^>]*>.*<img [^>]*src="[^"]*\/api\/files\/319\/public"[^>]*>.*测试教师.*<\/a>/)
  expect(owners[0]).toContain('data-size="xs"')
  expect(owners[0].match(/<a /g)).toHaveLength(1)
  expect(owners[1]).toContain('用户甲')
  expect(owners[1]).toContain('aria-hidden="true">用</span>')
  expect(owners[1]).not.toContain('href=')
  expect(owners[2]).toBe('—')
})

it('找题通过学校名称筛选，不在每一行重复显示归属', () => {
  Object.assign(navigation, { pathname: '/org/42/problems', query: 'ownership=organization' })
  const page = renderToStaticMarkup(<ProblemList role="teacher" />)
  expect(navigation.request).toContain('ownership=organization')
  expect(page).toContain('全部题库')
  expect(page).toMatch(/<option value="organization"[^>]*>星河中学<\/option>/)
  expect(page).toContain('title="星河中学"')
  expect(page).not.toMatch(/归属|本组织|我的题库/)
  expect(page).toContain('>来源平台</th>')
})

it('默认统一找题，按需读取并显示算法标签', () => {
  Object.assign(navigation, { pathname: '/personal/problems', query: 'keyword=P3371&ownership=mine&difficultyMin=D2&difficultyMax=D10' })
  const page = renderToStaticMarkup(<ProblemList role="student" />)
  expect(navigation.request).toContain('library=discover')
  expect(navigation.request).toContain('ownership=mine')
  expect(navigation.request).toContain('difficultyMin=D2')
  expect(navigation.request).toContain('difficultyMax=D10')
  expect(page).toContain('我的题目')
  expect(page).toContain('我的题库')
  expect(page).not.toContain('星河中学')
  expect(page).toContain('随机一题')
  expect(page).not.toContain('二分查找')

  navigation.query += '&algorithmTags=true'
  expect(renderToStaticMarkup(<ProblemList role="student" />)).toContain('二分查找')
  expect(navigation.request).toContain('algorithmTags=true')
})

it('组织管理视图使用组织查询并保留题目管理入口', () => {
  Object.assign(navigation, { pathname: '/org/42/problems', query: 'view=manage&keyword=整数' })
  const page = renderToStaticMarkup(<ProblemList role="teacher" />)
  expect(navigation.request).toContain('library=organization')
  expect(navigation.request).toContain('managed=true')
  expect(page).toContain('/org/42/problems/79/manage')
  expect(page).toContain('>所有者</th>')
  expect(page).toContain('/api/files/319/public')
  expect(page).not.toContain('>创建人</th>')
  expect(page).toContain('returnTo=')
  expect(page).not.toContain('随机一题')
  expect(page).not.toContain('显示练习进度')
  expect(page).not.toContain('已通过')
})
