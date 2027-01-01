import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ProblemList } from './ProblemList'

const navigation = vi.hoisted(() => ({ pathname: '', query: '', request: '', schoolOnly: false, studentOnly: false }))

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.query),
  useRouter: () => ({ replace: vi.fn() }),
}))
vi.mock('@/features/auth', () => ({ useAuth: () => ({
  sessionKey: '题库列表测试', user: { userId: 1, organizationId: 42, organizationName: '星河中学' },
}) }))
vi.mock('./ProblemTagFilters', () => ({ ProblemTagFilters: () => null, tagFilterKeys: ['tagK'] }))
vi.mock('./ProblemTransferCenter', () => ({ ProblemTransferCenter: () => null }))
vi.mock('@/hooks/useResource', () => ({
  useResource: (url: string | null) => {
    const state = { state: 'ready', refreshing: false }
    if (url === '/api/problem-libraries') {
      return { state, data: { personalUsage: { count: 6, maxCount: 20, usedBytes: 90177536, maxBytes: 268435456 }, items: navigation.studentOnly ? [] : navigation.schoolOnly ? [
        { scope: 'organization', organizationId: 42, canCreate: false },
        { scope: 'platform', organizationId: null, canCreate: false },
      ] : [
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
        libraryScope: url.includes('library=organization') || url.includes('ownership=organization') ? 'organization' : 'personal',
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
    expect(page).toContain('测试教师')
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

it.each(['/personal/problems', '/org/42/problems'])('所有者可筛选公开题目，缺少账号时只显示署名 %s', pathname => {
  Object.assign(navigation, { pathname, query: '' })
  const page = renderToStaticMarkup(<ProblemList role={pathname.startsWith('/org/') ? 'teacher' : 'student'} />)
  const owners = [...page.matchAll(/data-label="所有者">([\s\S]*?)<\/td>/g)].map(match => match[1])
  expect(owners).toHaveLength(3)
  expect(owners[0]).toContain('title="测试教师的公开题目"')
  expect(owners[0]).toContain('测试教师')
  expect(owners[0]).toMatch(/<button [^>]*>.*<img [^>]*src="[^"]*\/api\/files\/319\/public"[^>]*>.*测试教师.*<\/button>/)
  expect(owners[0]).toContain('data-size="xs"')
  expect(owners[0].match(/<button /g)).toHaveLength(1)
  expect(owners[1]).toContain('用户甲')
  expect(owners[1]).toContain('aria-hidden="true">用</span>')
  expect(owners[1]).not.toContain('href=')
  expect(owners[2]).toBe('—')
})

it('学校工作区可按个人账号筛选公开题目', () => {
  Object.assign(navigation, { pathname: '/org/42/problems', query: 'ownership=personal&ownerId=319' })
  const page = renderToStaticMarkup(<ProblemList role="teacher" />)
  expect(navigation.request).toContain('ownership=personal')
  expect(navigation.request).toContain('ownerId=319')
  expect(page).toContain('指定用户的公开题目')
  expect(page).toContain('组织题目')
  expect(page).toContain('我的题目')
})

it('找题按选中的难度查询，个人管理列表忽略该条件', () => {
  Object.assign(navigation, { pathname: '/personal/problems', query: 'difficulty=D10' })
  const page = renderToStaticMarkup(<ProblemList role="student" />)
  expect(page).toContain('value="D10" selected=""')
  expect(navigation.request).toContain('difficulty=D10')
  expect(navigation.request).not.toMatch(/difficultyMin|difficultyMax|difficultyPending/)
  navigation.query += '&view=manage'
  renderToStaticMarkup(<ProblemList role="student" />)
  expect(navigation.request).not.toContain('difficulty')
})

it('默认统一找题，按需读取并显示算法标签', () => {
  Object.assign(navigation, { pathname: '/personal/problems', query: 'keyword=P3371&ownership=mine&difficultyMin=D2&difficultyMax=D10' })
  const page = renderToStaticMarkup(<ProblemList role="student" />)
  expect(navigation.request).toContain('library=discover')
  expect(navigation.request).toContain('ownership=mine')
  expect(navigation.request).toContain('difficultyMin=D2')
  expect(navigation.request).toContain('difficultyMax=D10')
  expect(page).toContain('我的题目')
  expect(page).toContain('全部所有者')
  expect(page).toContain('全部来源')
  expect(page).toContain('更多筛选')
  expect(page).not.toContain('星河中学')
  expect(page).toContain('随机一题')
  expect(page).not.toContain('二分查找')

  navigation.query += '&algorithmTags=true'
  expect(renderToStaticMarkup(<ProblemList role="student" />)).toContain('二分查找')
  expect(navigation.request).toContain('algorithmTags=true')
})

it.each(['/personal/problems', '/org/42/problems'])('我的题目只按题号或标题、状态搜索，旧筛选不影响查询 %s', pathname => {
  Object.assign(navigation, { pathname, query: 'view=manage&keyword=整数&status=draft&page=2&platform=hdu&visibility=public&difficultyMin=D0&difficultyMax=D14&tagK=3&includeDescendants=true&find.platform=poj' })
  const page = renderToStaticMarkup(<ProblemList role={pathname.startsWith('/org/') ? 'teacher' : 'student'} />)
  const filters = page.match(/<section[^>]*aria-label="题目筛选"[\s\S]*?<\/section>/)?.[0] || ''
  expect(filters).toContain('题号或标题')
  expect(filters).toContain('全部状态')
  expect(filters).toContain('已启用')
  expect(filters).toContain('已归档')
  expect(filters).toContain('type="submit"')
  expect(filters.match(/<select\b/g)).toHaveLength(1)
  expect(filters).not.toMatch(/来源平台|难度|更多筛选|重置筛选|可见范围|标签筛选/)
  expect(Object.fromEntries(new URL(navigation.request, 'http://localhost').searchParams)).toEqual({
    library: 'personal', keyword: '整数', status: 'draft', page: '2', pageSize: '20',
  })
  expect(page).toContain('find.platform%3Dpoj')
  expect(page).not.toContain('MiB')
  expect(page).toContain('新建题目')
})

it.each(['/personal/problems', '/org/42/problems'])('我的题目使用六列表格，省略来源，题号链接指向题目详情 %s', pathname => {
  Object.assign(navigation, { pathname, query: 'view=manage' })
  const page = renderToStaticMarkup(<ProblemList role={pathname.startsWith('/org/') ? 'teacher' : 'student'} />)
  expect([...page.matchAll(/<th [^>]*>([^<]+)<\/th>/g)].map(match => match[1]))
    .toEqual(['题号', '标题', '难度', '使用状态', '可见范围', '操作'])
  expect(page).toMatch(/data-label="题号"><a [^>]*href="[^"]*problems\/79\?[^"]*"[^>]*>1000<\/a>/)
  expect(page).not.toContain('data-label="来源"')
})

it.each(['/personal/problems', '/org/42/problems'])('我的题目不提供归档操作，保留编辑、检查与发布及历史归档筛选 %s', pathname => {
  Object.assign(navigation, { pathname, query: 'view=manage' })
  const role = pathname.startsWith('/org/') ? 'teacher' : 'student'
  const page = renderToStaticMarkup(<ProblemList role={role} />)
  expect(page).toContain('>编辑</a>')
  expect(page).toContain('>检查与发布</a>')
  expect(page).not.toMatch(/>归档<|归档题目/)
  navigation.query += '&status=archived'
  const archived = renderToStaticMarkup(<ProblemList role={role} />)
  expect(navigation.request).toContain('status=archived')
  expect(archived).toContain('value="archived" selected="">已归档</option>')
})

it('学校内管理本人题目，保留发布入口并隐藏额度', () => {
  Object.assign(navigation, { pathname: '/org/42/problems', query: 'view=manage&keyword=整数' })
  const page = renderToStaticMarkup(<ProblemList role="teacher" />)
  expect(navigation.request).toContain('library=personal')
  expect(page).not.toContain('6 / 20 题')
  expect(page).toContain('/org/42/problems/79/manage')
  expect(page).not.toContain('>所有者</th>')
  expect(page).toContain('检查与发布')
  expect(page).not.toContain('>创建人</th>')
  expect(page).toContain('returnTo=')
  expect(page).not.toContain('随机一题')
  expect(page).not.toContain('显示练习进度')
  expect(page).not.toContain('已通过')
})

it('组织工作区按学校名称筛选，组织内公开题不链接到创建者个人题库', () => {
  Object.assign(navigation, { pathname: '/org/42/problems', query: 'ownership=organization' })
  const page = renderToStaticMarkup(<ProblemList role="teacher" />)
  expect(navigation.request).toContain('ownership=organization')
  expect(page).toContain('title="星河中学的题目"')
  expect(page).toContain('>组织内可见</span>')
  expect(page).not.toContain('测试教师的公开题目')
  Object.assign(navigation, { pathname: '/personal/problems', query: '' })
  expect(renderToStaticMarkup(<ProblemList role="student" />)).not.toContain('星河中学')
})

it('学校负责人默认管理组织题目，找题和草稿筛选可独立访问', () => {
  Object.assign(navigation, { pathname: '/org/42/problems', query: '', schoolOnly: true })
  try {
    const page = renderToStaticMarkup(<ProblemList role="teacher" />)
    expect(page).toContain('组织题目')
    expect(page).not.toContain('我的题目')
    expect(navigation.request).toContain('library=organization')
    expect(navigation.request).toContain('managed=true')
    navigation.query = 'view=find'
    renderToStaticMarkup(<ProblemList role="teacher" />)
    expect(navigation.request).toContain('library=discover')
    navigation.query = 'view=organization&status=draft'
    renderToStaticMarkup(<ProblemList role="teacher" />)
    expect(navigation.request).toContain('library=organization')
    expect(navigation.request).toContain('status=draft')
  } finally {
    navigation.schoolOnly = false
  }
})

it('无题库管理权限的学生不能通过链接查询组织草稿', () => {
  Object.assign(navigation, { pathname: '/org/42/problems', query: 'view=organization', studentOnly: true, request: '' })
  try {
    const page = renderToStaticMarkup(<ProblemList role="student" />)
    expect(page).not.toContain('组织题目')
    expect(navigation.request).toBe('')
  } finally {
    navigation.studentOnly = false
  }
})
