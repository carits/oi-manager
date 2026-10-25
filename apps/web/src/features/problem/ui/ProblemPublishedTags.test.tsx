import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ProblemPublishedTags } from './ProblemPublishedTags'

vi.mock('@/features/auth', () => ({ useAuth: () => ({ sessionKey: 'reader' }) }))
vi.mock('./ProblemDifficultyPanel', () => ({ ProblemDifficultyPanel: ({ problemId }: { problemId: string }) => <section aria-label="共享难度入口" data-problem={problemId} /> }))
vi.mock('./ProblemTagProposalForm', () => ({ ProblemTagProposalForm: () => <div>标签候选表单</div> }))
vi.mock('../api/problemTagsApi', () => ({ listProblemTags: vi.fn() }))

describe('题目标签阅读入口', () => {
  it('无管理表单也挂载一次难度入口，且不依赖标签候选权限加载', () => {
    const html = renderToStaticMarkup(<ProblemPublishedTags problemId="42" />)
    expect(html.match(/aria-label="共享难度入口"/g)).toHaveLength(1)
    expect(html).toContain('data-problem="42"')
    expect(html).not.toContain('标签候选表单')
  })
})
