import { createElement, type AnchorHTMLAttributes } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TeacherPage from './page'

const fixture = vi.hoisted(() => ({
  capabilities: [] as string[],
  data: {
    teamCount: 0, teamMemberCount: 0, pendingTeamRequestCount: 0, pendingInvitationCount: 0,
    assignmentCount: 0, trainingCount: 0, contestCount: 0, teams: [], taskHasMore: false,
    tasks: [
      { id: 'join', kind: 'join_application', title: '3 条加入申请', href: '/org/42/management?tab=applications', actionLabel: '审核加入申请' },
      { id: 'assign', kind: 'unassigned_learner', title: '2 名学员待分配', href: '/org/42/management?tab=students&coach=unassigned&status=active', actionLabel: '分配教练' },
    ],
  },
}))
vi.mock('next/link', () => ({ default: ({ prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => createElement('a', props) }))
vi.mock('next/navigation', () => ({ usePathname: () => '/org/42/overview' }))
vi.mock('@/features/auth', () => ({ useAuth: () => ({ user: { organizationRole: 'school_principal', organizationCapabilities: fixture.capabilities }, sessionKey: '19:42' }) }))
vi.mock('@/hooks/useResource', () => ({ useResource: () => ({ data: fixture.data, state: { state: 'ready', data: fixture.data }, retry: vi.fn() }) }))

beforeEach(() => { fixture.capabilities = [] })

describe('教师工作概览', () => {
  it('管理事项按组展示，不用教学总数或人数标记事项数，空团队不占位', () => {
    const html = renderToStaticMarkup(<TeacherPage />)
    expect(html).toContain('3 条加入申请')
    expect(html).toContain('2 名学员待分配')
    expect(html).not.toMatch(/共\s*(0|5)\s*项/)
    expect(html).not.toContain('我的团队')
    expect(html).not.toContain('create=1')
  })

  it('严格按创建权限显示带返回位置的快捷入口', () => {
    fixture.capabilities = ['assignment.create']
    const assignments = renderToStaticMarkup(<TeacherPage />)
    expect(assignments).toContain('/org/42/homeworks?create=1&amp;from=overview')
    expect(assignments).not.toContain('创建比赛')
    expect(assignments).not.toContain('开始训练')
    fixture.capabilities = ['contest.manage']
    const activities = renderToStaticMarkup(<TeacherPage />)
    expect(activities).not.toContain('布置作业')
    expect(activities).toContain('/org/42/training-sessions?create=1&amp;from=overview')
    expect(activities).toContain('/org/42/contests?create=1&amp;from=overview')
  })
})
