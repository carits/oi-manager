// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TrainingWorkspace } from '@oi-manager/contracts'
import { TrainingStageDetail } from './TrainingStageDetail'

const api = vi.hoisted(() => ({ getTrainingPeerProgress: vi.fn(), listTrainingParticipantCandidates: vi.fn() }))
vi.mock('../api/trainingSessionApi', () => api)
vi.mock('@/features/activity-content', async () => import('@/features/activity-content/model'))

const onView = vi.fn()
let root: Root
let host: HTMLDivElement
beforeEach(() => {
  vi.resetAllMocks()
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove() })
const button = (text: string) => Array.from(host.querySelectorAll('button')).find(el => el.textContent === text)!
const render = async (ids: string[]) => {
  const session = { id: '1', Rounds: [{
    id: '2', name: '第一阶段', timeLimitSeconds: 604800,
    Groups: ids.map((id, i) => ({
      id, name: id + '组', status: 'active', orderIndex: i, format: i ? 'ACM' : 'OI',
      Members: Array.from({ length: 71 }, (_, j) => ({ id: String(j), status: 'confirmed', Participant: { userId: String(j + 1), User: { username: 'student' + j } } })),
    })),
    Assignments: ids.map((id, i) => ({
      id, groupId: id, sessionProblemId: '3', active: true, alias: i ? '查找' : '整数查找',
      SessionProblem: { titleSnapshot: '整数查找', Problem: { title: '新名称' } },
    })),
  }] } as unknown as TrainingWorkspace['session']
  await act(async () => root.render(<TrainingStageDetail stage={session.Rounds[0]} session={session} onView={onView} onClose={vi.fn()} />))
}

it('单组先显示题目与全组统计，展开才查询名单', async () => {
  api.getTrainingPeerProgress.mockResolvedValue({ stageId: '2', groupId: '甲', problems: [{ sessionProblemId: '3', stageSubmittedCount: 50, currentFullCount: 0 }] })
  api.listTrainingParticipantCandidates.mockResolvedValue({ ok: true, data: { items: [{ userId: '1', displayName: '同学甲' }] } })
  await render(['甲'])
  expect(host.textContent).toContain('7 天')
  expect(host.textContent).toContain('71 人')
  expect(host.textContent?.match(/整数查找/g)).toHaveLength(1)
  expect(host.textContent).not.toContain('新名称')
  expect([...host.querySelectorAll('td')].map(el => el.textContent)).toEqual(['50', '0'])
  expect(host.querySelector('[aria-label="切换分组"]')).toBeNull()
  expect(api.listTrainingParticipantCandidates).not.toHaveBeenCalled()
  await act(async () => {
    const details = host.querySelector('details')!
    details.open = true
    details.dispatchEvent(new Event('toggle'))
  })
  expect(host.textContent).toContain('同学甲')
  expect(host.querySelectorAll('li')).toHaveLength(71)
  await act(async () => button('A · 整数查找').click())
  expect(onView).toHaveBeenCalledWith('甲', '3')
})

it('成绩失败不显示零，切换分组后只打开所选组排名', async () => {
  api.getTrainingPeerProgress.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ stageId: '2', groupId: '甲', problems: [] }).mockResolvedValueOnce({ stageId: '2', groupId: '乙', problems: [] })
  await render(['甲', '乙'])
  expect(host.querySelector('td')?.textContent).toBe('—')
  await act(async () => button('重试').click())
  expect(host.textContent).not.toContain('重试')
  await act(async () => button('乙组').click())
  expect(host.textContent).toContain('当前通过人数')
  expect(host.textContent).toContain('原题名')
  await act(async () => button('查看本组排名').click())
  expect(onView).toHaveBeenCalledWith('乙')
})
