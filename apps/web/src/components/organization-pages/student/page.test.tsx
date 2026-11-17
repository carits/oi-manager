import { createElement, type AnchorHTMLAttributes } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StudentPage from './page'

const fixture = vi.hoisted(() => ({ feed: {} as any, paths: [] as string[] }))
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => createElement('a', props) }))
vi.mock('next/navigation', () => ({ useParams: () => ({ organizationId: '42' }), usePathname: () => '/org/42/student' }))
vi.mock('@/features/auth', () => ({ useAuth: () => ({ user: { userId: 19, username: '学员', organizationType: 'school' }, sessionKey: '19:42' }) }))
vi.mock('@/hooks/useResource', () => ({ useResource: (url: string) => {
  fixture.paths.push(url)
  return url === '/api/me/organization-learning-tasks' ? fixture.feed : { data: url.includes('submissions') ? { submissions: [], total: 0 } : [], state: { state: 'ready' }, retry: vi.fn() }
} }))

beforeEach(() => {
  fixture.paths = []
  fixture.feed = { data: { items: [], hasMore: false }, state: { state: 'ready' }, retry: vi.fn() }
})

describe('组织学生任务唯一来源', () => {
  it('已结束作业仍有订正时保留待办，不再读取旧作业或训练接口', () => {
    fixture.feed.data.items = [{ id: 'correction:7', kind: 'correction', resourceId: 12, title: '结束后的订正', organizationId: 42, organizationName: '学校', problemId: 8, problemCount: 1, status: 'CLOSED', actionAt: null, dueAt: null }]
    const html = renderToString(<StudentPage />)
    expect(html).toContain('结束后的订正')
    expect(html).toContain('继续订正')
    expect(html).toContain('/org/42/homeworks/12?problem=8')
    expect(fixture.paths.some(url => /^\/api\/(assignments|training-sessions)/.test(url))).toBe(false)
  })

  it('投影失败不能显示没有待办或回退到旧列表', () => {
    fixture.feed = { data: undefined, state: { state: 'error' }, retry: vi.fn() }
    const html = renderToString(<StudentPage />)
    expect(html).toContain('部分学习任务暂时无法加载')
    expect(html).not.toContain('当前没有待完成的作业')
    expect(fixture.paths.some(url => /^\/api\/(assignments|training-sessions)/.test(url))).toBe(false)
  })
})
