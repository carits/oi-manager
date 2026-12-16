import { createElement, type AnchorHTMLAttributes } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PersonalProfileOverview } from '@oi-manager/contracts'
import { ApiError } from '@/lib/apiClient'
import { PersonalHomePage } from './PersonalHomePage'
import { ProfileGrowth } from './ProfileGrowth'
import { lastPracticeHref, personalHomeHref, personalContestState, profileActivityDays, ratingTrackLabel } from '../model/personalHome'

const fixture = vi.hoisted(() => ({ profile: {} as Record<string, unknown>, dashboard: {} as Record<string, unknown>, learning: {} as Record<string, unknown> }))
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => createElement('a', props) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/personal', useSearchParams: () => new URLSearchParams() }))
vi.mock('@/features/auth', () => ({ useAuth: () => ({ user: { userId: 319, username: 'learner' }, sessionKey: 'user:personal:user:319' }) }))
vi.mock('swr', () => ({ default: (key: string[]) => key[0] === 'personal-home-profile' ? fixture.profile : key[0] === 'personal-home-learning' ? fixture.learning : fixture.dashboard }))

function overview(): PersonalProfileOverview {
  return {
    user: { id: 319, username: 'learner', bio: '学习记录', avatar: null },
    viewer: { isSelf: true, visibility: 'public' },
    ratings: [], practice: { submissionCount: 8, attemptedProblemCount: 3, passedProblemCount: 2, difficultyDistribution: [], knowledgeEvidence: [] },
    activity: [{ date: '2026-10-25', submissionCount: 2 }],
    recentContests: [], recentSubmissions: [{ id: 18, problemResourceId: null, platform: 'luogu', problemId: 'P1001', result: 'accepted', score: 100, submittedAt: '2026-10-25T04:00:00Z' }],
    checkedAt: '2026-10-25T05:00:00Z',
  }
}
beforeEach(() => {
  fixture.profile = { data: overview(), isValidating: false, mutate: vi.fn() }
  fixture.dashboard = { data: { contests: [], invitations: [] }, isValidating: false, mutate: vi.fn() }
  fixture.learning = { data: { items: [], hasMore: false, checkedAt: '2026-10-25T05:00:00Z' }, isValidating: false, mutate: vi.fn() }
})

describe('个人首页与个人档案统一', () => {
  it('待办进入原组织作业和指定题目，不进入个人练习', () => {
    fixture.learning = { data: { items: [{ id: 'correction:9', kind: 'correction', resourceId: 12,
      title: '原作业订正', organizationId: 42, organizationName: '测试组织', problemId: 19,
      problemCount: 1, status: 'REVIEWING', actionAt: null, dueAt: null }], hasMore: false }, mutate: vi.fn() }
    const html = renderToString(<PersonalHomePage />)
    expect(html).toContain('接下来要做')
    expect(html).toContain('href="/org/42/homeworks/12?problem=19"')
    expect(html).toContain('继续订正')
    expect(html).toContain('测试组织 · 待订正')
    expect(html.indexOf('personal-learning-heading')).toBeLessThan(html.indexOf('personal-submissions-heading'))
  })
  it('待办失败保留其他区域，不误报没有任务', () => {
    fixture.learning = { error: new ApiError({ status: 503, kind: 'http', userMessage: '服务暂时不可用，请稍后重试。' }), mutate: vi.fn() }
    const html = renderToString(<PersonalHomePage />)
    expect(html).toContain('role="alert"')
    expect(html).toContain('比赛安排')
    expect(html).toContain('洛谷')
    expect(html).not.toContain('暂无待处理的学习任务')
  })
  it('本人入口唯一，管理员仍使用账号档案，不进入个人工作区', () => {
    expect(personalHomeHref(319, false)).toBe('/personal')
    expect(personalHomeHref(1, true)).toBe('/profile/user/1')
  })
  it('首屏保留个人身份、练习统计、待办和真实可点击入口，不混入总 Rating', () => {
    const html = renderToString(<PersonalHomePage />).replace(/<!-- -->/g, '')
    expect(html).toContain('个人主页')
    expect(html).toContain('>learner<')
    expect(html).toContain('学习概览')
    expect(html).toContain('成长记录')
    expect(html).toContain('通过题目')
    expect(html).toContain('比赛安排')
    expect(html).toContain('团队邀请')
    expect(html).toContain('href="/personal/submissions/18"')
    expect(html).toContain('继续上次练习')
    expect(html).toContain('href="/personal/problems?platform=luogu&amp;keyword=P1001"')
    expect(html).toContain('洛谷')
    expect(html).toContain('Accepted')
    expect(html.indexOf('id="personal-submissions-heading"')).toBeLessThan(html.indexOf('id="personal-activity-heading"'))
    expect(html).not.toContain('当前名次')
    expect(html).not.toContain('value="undefined"')
  })
  it('最近练习入口优先恢复作业或训练上下文，缺少上下文才回题库', () => {
    expect(lastPracticeHref({ platform: 'carits', problemId: '1001', organizationId: 42, assignmentId: 7, assignmentProblemId: 19 })).toBe('/org/42/homeworks/7?problem=19')
    expect(lastPracticeHref({ platform: 'carits', problemId: '1001', organizationId: 42, trainingSessionId: 8, trainingSessionProblemId: 21 })).toBe('/org/42/training-sessions/8?problem=21&tab=problems')
    expect(lastPracticeHref({ platform: 'luogu', problemId: 'P1001' })).toBe('/personal/problems?platform=luogu&keyword=P1001')
    expect(lastPracticeHref({ platform: 'carits', problemId: '1001', problemResourceId: 77 })).toBe('/personal/problems/77')
  })
  it('首次加载保留标题和编辑操作，只在内容区等待', () => {
    fixture.profile = { isValidating: true, mutate: vi.fn() }
    const html = renderToString(<PersonalHomePage />).replace(/<!-- -->/g, '')
    expect(html).toContain('个人主页')
    expect(html).toContain('编辑资料')
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('比赛安排')
    expect(html).not.toContain('还没有个人练习记录')
  })
  it('统计失败保留安排，不把失败伪装成空记录', () => {
    fixture.profile = { error: new ApiError({ status: 503, kind: 'http', userMessage: '服务暂时不可用，请稍后重试。' }), isValidating: false, mutate: vi.fn() }
    const html = renderToString(<PersonalHomePage />).replace(/<!-- -->/g, '')
    expect(html).toContain('role="alert"')
    expect(html).toContain('重试')
    expect(html).toContain('比赛安排')
    expect(html).not.toContain('还没有个人练习记录')
  })
  it('安排失败不遮盖个人记录，也不误显示为没有邀请', () => {
    fixture.dashboard = { error: new ApiError({ status: 503, kind: 'http', userMessage: '服务暂时不可用，请稍后重试。' }), isValidating: false, mutate: vi.fn() }
    const html = renderToString(<PersonalHomePage />).replace(/<!-- -->/g, '')
    expect(html).toContain('role="alert"')
    expect(html).toContain('洛谷')
    expect(html).toContain('学习活跃')
    expect(html).not.toContain('没有待处理邀请')
  })
  it('重新验证保留现有数据，空记录提供真实下一步', () => {
    const data = overview()
    data.recentSubmissions = []
    fixture.profile = { data, isValidating: true, mutate: vi.fn() }
    const html = renderToString(<PersonalHomePage />).replace(/<!-- -->/g, '')
    expect(html).toContain('>learner<')
    expect(html).toContain('去题库开始第一题')
    expect(html).toContain('href="/personal/problems"')
  })
  it('成长记录无数据不补默认分数，有记录按赛道呈现', () => {
    expect(renderToString(<ProfileGrowth overview={overview()} />)).toContain('暂无计分比赛记录')
    const data = overview()
    data.ratings = [{
      track: 'OI', scope: 'GLOBAL', organizationId: null, organizationName: null, rating: 1520, peakRating: 1520, ratedContestCount: 2, provisional: true,
      history: [1520, 1500].map((rating, index) => ({ contestId: index + 1, contestTitle: '测试比赛', ratingBefore: 1480, ratingAfter: rating, appliedDelta: rating - 1480, rank: 1, fieldSize: 10, at: '2026-10-2' + (5 - index) + 'T01:00:00Z' })),
    }]
    const html = renderToString(<ProfileGrowth overview={data} />)
    expect(html).toContain('Rating 历史')
    expect(html).toContain('role="img"')
    expect(html).toContain('1520')
    expect(html).toContain('OI · 全局')
    expect(html).not.toContain('NaN')
    expect(html).not.toContain('Infinity')
  })
  it('活动只计最近84天，以服务端日期为基准且不受客户端时区影响', () => {
    const days = profileActivityDays([{ date: '2026-01-01', submissionCount: 2 }, { date: '2026-10-25', submissionCount: 3 }], '2026-10-25T23:30:00Z')
    expect(days).toHaveLength(84)
    expect(days.at(-1)).toEqual({ date: '2026-10-25', count: 3 })
    expect(days.filter(day => day.count > 0)).toHaveLength(1)
  })
  it('比赛时间语义明确，未知赛道不透出内部值', () => {
    expect(personalContestState('2026-10-25T01:00:00Z', '2026-10-25T02:00:00Z', Date.parse('2026-10-25T00:00:00Z'))).toBe('即将开始')
    expect(personalContestState('2026-10-25T01:00:00Z', '2026-10-25T02:00:00Z', Date.parse('2026-10-25T01:30:00Z'))).toBe('进行中')
    expect(personalContestState('2026-10-25T01:00:00Z', '2026-10-25T02:00:00Z', Date.parse('2026-10-25T03:00:00Z'))).toBe('已结束')
    expect(ratingTrackLabel('FUTURE_INTERNAL_VALUE')).toBe('赛道待确认')
  })
})
