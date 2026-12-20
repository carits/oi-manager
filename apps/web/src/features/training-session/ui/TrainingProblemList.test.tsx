// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TrainingProblemList } from './TrainingProblemList'

const getGroupContent = vi.hoisted(() => vi.fn())
vi.mock('../api/trainingSessionApi', () => ({
  getTrainingGroupContent: getGroupContent,
}))

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  getGroupContent.mockResolvedValue({
    items: [
      {
        sessionProblemId: 'sp-1',
        orderIndex: 0,
        title: '整数查找',
        alias: null,
        source: { platform: 'carits', problemId: '1000' },
      },
    ],
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('TrainingProblemList 统计口径与未开始阶段状态', () => {
  it('未开始阶段隐藏状态与统计列，不残留「正在读取状态」', async () => {
    await act(async () => {
      root.render(
        <TrainingProblemList
          sessionId="5"
          stageId="4"
          groupId="7"
          stageLifecycle="PENDING"
          manager
          contentRevision={1}
          progress={undefined}
          progressError=""
          onRetryProgress={vi.fn()}
          onSelect={vi.fn()}
        />,
      )
    })

    const text = host.textContent || ''
    expect(text).toContain('整数查找')
    expect(text).not.toContain('正在读取状态')
    expect(text).not.toContain('提交统计')
  })

  it('ACM 赛制展示 VJudge 风格「提交统计」（通过 / 提交）', async () => {
    await act(async () => {
      root.render(
        <TrainingProblemList
          sessionId="5"
          stageId="4"
          groupId="7"
          stageLifecycle="RUNNING"
          manager
          contentRevision={1}
          progress={{
            format: 'ACM',
            total: 71,
            problems: [{ sessionProblemId: 'sp-1', currentFullCount: 3, stageSubmittedCount: 8, averageScore: null }],
            viewerCells: null,
          } as never}
          progressError=""
          onRetryProgress={vi.fn()}
          onSelect={vi.fn()}
        />,
      )
    })

    const text = host.textContent || ''
    expect(text).toContain('提交统计')
    expect(text).toContain('3/8')
    expect(text).not.toContain('平均')
    expect(text).not.toContain('本阶段提交')
  })

  it('OI 赛制与 ACM 一致：展示「提交统计」（通过 / 提交），0 提交时留空', async () => {
    await act(async () => {
      root.render(
        <TrainingProblemList
          sessionId="5"
          stageId="4"
          groupId="7"
          stageLifecycle="ENDED"
          manager
          contentRevision={1}
          progress={{
            format: 'OI',
            total: 71,
            problems: [{ sessionProblemId: 'sp-1', currentFullCount: 65, stageSubmittedCount: 71, averageScore: 94.2 }],
            viewerCells: null,
          } as never}
          progressError=""
          onRetryProgress={vi.fn()}
          onSelect={vi.fn()}
        />,
      )
    })

    const text = host.textContent || ''
    expect(text).toContain('提交统计')
    expect(text).toContain('65/71')
    expect(text).not.toContain('平均')
    expect(text).not.toContain('本阶段提交')
  })

  it('学生端 IOI 赛制只在状态栏展示分数，不显示独立成绩列', async () => {
    await act(async () => {
      root.render(
        <TrainingProblemList
          sessionId="5"
          stageId="4"
          groupId="7"
          stageLifecycle="RUNNING"
          manager={false}
          contentRevision={1}
          progress={{
            format: 'IOI',
            total: 71,
            problems: [{ sessionProblemId: 'sp-1', currentFullCount: 1, stageSubmittedCount: 1, averageScore: 100 }],
            viewerCells: [{ sessionProblemId: 'sp-1', totalSubmissionCount: 1, countedSubmissionId: 1, score: 100, state: 'FULL', latestStatus: 'FINALIZED', latestResult: 'Accepted' }],
          } as never}
          progressError=""
          onRetryProgress={vi.fn()}
          onSelect={vi.fn()}
        />,
      )
    })

    const text = host.textContent || ''
    expect(text).toContain('状态')
    expect(text).toContain('100 / 100')
    expect(text).not.toContain('成绩')
  })
})
