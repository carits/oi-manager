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
    expect(text).not.toContain('满分')
    expect(text).not.toContain('通过')
  })

  it('ACM 赛制与比赛格式一致：展示「通过」与「统计」（AC / 提交），不展示平均分', async () => {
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
            problems: [{ sessionProblemId: 'sp-1', currentFullCount: 55, stageSubmittedCount: 10, averageScore: null }],
            viewerCells: null,
          } as never}
          progressError=""
          onRetryProgress={vi.fn()}
          onSelect={vi.fn()}
        />,
      )
    })

    const text = host.textContent || ''
    expect(text).toContain('通过')
    expect(text).toContain('AC 55 / 71')
    expect(text).toContain('统计')
    expect(text).toContain('提交 10 / 71')
    expect(text).not.toContain('平均')
    expect(text).not.toContain('本阶段提交')
  })

  it('OI 赛制与比赛格式一致：展示「满分」与「统计」（提交人数），不展示平均分', async () => {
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
    expect(text).toContain('满分')
    expect(text).toContain('满分 65 / 71')
    expect(text).toContain('统计')
    expect(text).toContain('提交 71 / 71')
    expect(text).not.toContain('平均')
    expect(text).not.toContain('本阶段提交')
  })
})
