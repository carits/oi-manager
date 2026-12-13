import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ProblemHackPanel } from './ProblemHackPanel'
import { summarizeContributionTasks } from '@/features/contribution/ui/ContributionTasks'
import type { ContributionTask } from '@oi-manager/contracts'

vi.mock('@/components/ui/Toast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  }),
}))

vi.mock('@/components/navigation/UnsavedChangesProvider', () => ({
  useUnsavedChanges: () => ({ requestNavigation: vi.fn() }),
}))

vi.mock('@/features/auth', () => ({
  useAuth: () => ({ sessionKey: 'user:1', user: { userId: 1 } }),
}))

describe('数据贡献与 Hack 贡献者界面分层契约', () => {
  it('贡献者面板展示普通数据贡献与 Hack 反例统一双入口及我的贡献记录，不混入管理员依赖矩阵', () => {
    const html = renderToStaticMarkup(
      <ProblemHackPanel
        problemId="42"
        accountId="1"
        acceptedCount={3}
        languages={['cpp17', 'python3']}
        mode="acm"
        hackEnabled
      />,
    )
    expect(html).toContain('为这道题贡献测试数据')
    expect(html).toContain('普通数据贡献')
    expect(html).toContain('推荐')
    expect(html).toContain('Hack 反例')
    expect(html).toContain('进阶')
    expect(html).toContain('我的贡献记录')
    expect(html).not.toContain('查看评测依赖')
    expect(html).not.toContain('本题全部 Hack 记录')
  })

  it('未开启 Hack 时仅展示普通数据贡献入口', () => {
    const html = renderToStaticMarkup(
      <ProblemHackPanel
        problemId="42"
        accountId="1"
        acceptedCount={0}
        languages={['cpp17']}
        mode="acm"
        hackEnabled={false}
      />,
    )
    expect(html).toContain('普通数据贡献')
    expect(html).not.toContain('Hack 反例')
  })

  it('我的贡献统计分别汇总提交任务数、有效 Hack 数与正式采用数', () => {
    const tasks: ContributionTask[] = [
      {
        id: '1',
        kind: 'hack',
        createdAt: '2026-12-12T00:00:00.000Z',
        finishedAt: '2026-12-12T00:01:00.000Z',
        technicalStatus: 'accepted',
        organizationName: '第一中学',
        problem: null,
        checks: [],
        data: [{ status: 'PROMOTED', adoptedAt: '2026-12-12T00:01:00.000Z', usage: 'evolving' }],
        recognition: [],
        rewards: [],
      },
      {
        id: '2',
        kind: 'generation',
        createdAt: '2026-12-13T00:00:00.000Z',
        finishedAt: '2026-12-13T00:01:00.000Z',
        technicalStatus: 'completed',
        organizationName: null,
        problem: null,
        checks: [],
        data: [{ status: 'PROMOTED', adoptedAt: '2026-12-13T00:01:00.000Z', usage: 'formal' }],
        recognition: [{ status: 'accepted', score: 8 }],
        rewards: [],
      },
    ]
    expect(summarizeContributionTasks(tasks, 12)).toEqual({
      total: 12,
      validHacks: 1,
      formallyAdopted: 1,
    })
  })
})
