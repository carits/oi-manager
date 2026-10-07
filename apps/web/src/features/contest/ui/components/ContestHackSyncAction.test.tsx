import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ContestTestSetUpdatePreview } from '@oi-manager/contracts'
import { ContestHackSyncAction } from './ContestHackSyncAction'

const state = vi.hoisted(() => ({ preview: null as ContestTestSetUpdatePreview | null }))
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => [initial === null ? state.preview : initial, vi.fn()],
}))
vi.mock('../../api/contestApi', () => ({
  previewContestTestSetUpdate: vi.fn(),
  applyContestTestSetUpdate: vi.fn(),
}))
vi.mock('@/components/ui/Toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}))

const preview: ContestTestSetUpdatePreview = {
  contestProblemId: 'contest-problem', problemId: 'problem', problemTitle: '题目',
  currentGraphHash: 'old', currentFencingToken: 1,
  stableGraphHash: 'new', stableFencingToken: 2,
  pending: true, frozen: false, frozenReason: null, submissionCount: 0,
}
const render = () => renderToStaticMarkup(
  <ContestHackSyncAction contestId="contest" contestProblemId="contest-problem" />,
)

describe('比赛测试数据更新入口', () => {
  it.each(['比赛已经开始', '比赛已经存在提交记录', '比赛已持有数据读取屏障'])(
    '数据已固定时不显示通知或更新操作：%s', reason => {
      state.preview = { ...preview, frozen: true, frozenReason: reason }
      expect(render()).toBe('')
    },
  )
  it('尚未读取或没有更新时不显示内容', () => {
    state.preview = null
    expect(render()).toBe('')
    state.preview = { ...preview, pending: false }
    expect(render()).toBe('')
  })
  it('有更新且允许刷新时保留管理员更新操作', () => {
    state.preview = preview
    const html = render()
    expect(html).toContain('题库有新的正式测试数据')
    expect(html).toContain('使用最新测试数据')
    expect(html).not.toContain('本活动使用的测试数据已固定')
    expect(html).not.toContain('当前活动不会自动更换')
  })
})
