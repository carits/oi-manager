import { createElement, type AnchorHTMLAttributes } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StudentPage from './page'

const fixture = vi.hoisted(() => ({ feed: {} as any, contests: {} as any, paths: [] as string[] }))
vi.mock('next/link', () => ({ default: ({ prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => createElement('a', props) }))
vi.mock('next/navigation', () => ({ useParams: () => ({ organizationId: '42' }), usePathname: () => '/org/42/student' }))
vi.mock('@/features/auth', () => ({ useAuth: () => ({ user: { userId: 19, username: '学员', organizationType: 'school' }, sessionKey: '19:42' }) }))
vi.mock('@/hooks/useResource', () => ({ useResource: (url: string) => {
  fixture.paths.push(url)
  if (url === '/api/me/organization-learning-tasks') return fixture.feed
  if (url.includes('contests')) return fixture.contests
  return { data: { submissions: [], total: 0 }, state: { state: 'ready' }, retry: vi.fn() }
} }))

beforeEach(() => {
  fixture.paths = []
  fixture.contests = { data: [], state: { state: 'ready' }, retry: vi.fn() }
  fixture.feed = { data: { items: [], hasMore: false }, state: { state: 'ready' }, retry: vi.fn() }
})

describe('组织学生任务唯一来源', () => {
  it('已结束作业仍有订正时保留待办，不再读取旧作业或训练接口', () => {
    fixture.feed.data.items = [{ id: 'correction:7', kind: 'correction', resourceId: 12, title: '结束后的订正', organizationId: 42, organizationName: '学校', problemId: 8, problemCount: 1, status: 'CLOSED', actionAt: null, dueAt: null }]
    const html = renderToString(<StudentPage />)
    expect(html.match(/结束后的订正/g)).toHaveLength(1)
    expect(html).toContain('继续订正')
    expect(html).toContain('/org/42/homeworks/12?problem=8')
    expect(fixture.paths.some(url => /^\/api\/(assignments|training-sessions)/.test(url))).toBe(false)
  })

  it('未来比赛只出现在即将开始，不计入现在做和待完成数量', () => {
    const start = Date.now() + 86400000
    fixture.contests.data = [{ id: 7, title: '明日竞赛', startTime: new Date(start).toISOString(), endTime: new Date(start + 3600000).toISOString(), problemCount: 3 }]
    const html = renderToString(<StudentPage />)
    expect(html).toContain('当前没有待完成的作业、训练或比赛')
    expect(html).toMatch(/待完成任务<\/p><p[^>]*>0<\/p>/)
    expect(html.indexOf('即将开始')).toBeGreaterThan(0)
    expect(html.indexOf('明日竞赛')).toBeGreaterThan(html.indexOf('即将开始'))
    expect(html.match(/明日竞赛/g)).toHaveLength(1)
  })

  it('只计进行中的比赛，未来作业和比赛按开始时间合并排序', () => {
    const at = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString()
    fixture.contests.data = [
      { id: 7, title: '午间竞赛', startTime: at(10), endTime: at(20), problemCount: 3 },
      { id: 8, title: '赛中', startTime: at(-10), endTime: at(5), problemCount: 3 },
      { id: 9, title: '已结束', startTime: at(-20), endTime: at(-5), problemCount: 3 },
    ]
    fixture.feed.data.items = [{ id: 'assignment:1', kind: 'assignment', status: 'SCHEDULED', title: '晚间作业', actionAt: at(60), organizationId: 42, resourceId: 1 }]
    const html = renderToString(<StudentPage />)
    expect(html).toMatch(/待完成任务<\/p><p[^>]*>1<\/p>/)
    expect(html).not.toContain('已结束')
    expect(html).toMatch(/赛中.*即将开始.*午间竞赛.*晚间作业/)
  })

  it('两个来源都失败时保留重试，不能声明无任务', () => {
    fixture.feed = fixture.contests = { data: undefined, state: { state: 'error' }, retry: vi.fn() }
    const html = renderToString(<StudentPage />)
    expect(html).toContain('学习任务暂时无法加载')
    expect(html).not.toContain('当前没有待完成的作业')
  })

  it('投影失败不能显示没有待办或回退到旧列表', () => {
    fixture.feed = { data: undefined, state: { state: 'error' }, retry: vi.fn() }
    const html = renderToString(<StudentPage />)
    expect(html).toContain('部分学习任务暂时无法加载')
    expect(html).not.toContain('当前没有待完成的作业')
    expect(fixture.paths.some(url => /^\/api\/(assignments|training-sessions)/.test(url))).toBe(false)
  })
})
