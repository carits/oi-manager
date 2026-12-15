// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrainingWorkspace } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { TrainingStageEditorDialog } from './TrainingStageEditorDialog'
import { TrainingSubmissionDialog } from './TrainingSubmissionDialog'

const fixtures = vi.hoisted(() => ({
  teams: vi.fn(), candidates: vi.fn(), create: vi.fn(), update: vi.fn(), submissions: vi.fn(), updateQuery: vi.fn(),
  toast: { error: vi.fn() },
}))
vi.mock('../api/trainingSessionApi', () => ({
  listAllManagedTrainingTeams: fixtures.teams,
  listTrainingParticipantCandidates: fixtures.candidates,
  createTrainingStage: fixtures.create,
  updateTrainingStage: fixtures.update,
  getTrainingSubmissions: fixtures.submissions,
}))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => fixtures.toast }))
vi.mock('@/hooks/useUrlQuery', () => ({ useUrlQuery: () => ({
  searchParams: new URLSearchParams('trainingProblem=11&trainingUser=12&trainingKeyword=other&trainingPage=7&trainingLanguage=cpp17'),
  updateQuery: fixtures.updateQuery,
}) }))
vi.mock('@/features/activity-content', () => ({
  ActivitySubmissionTable: () => <div>提交列表</div>,
  ActivitySubmissionFilters: () => null,
}))
vi.mock('@/features/submission', () => ({ SubmissionDetailModal: ({ submissionId }: { submissionId: number }) => <p>提交详情 #{submissionId}</p> }))
vi.mock('./TrainingStageEditor', () => ({ TrainingStageEditor: ({ mode, stageName, notice, onStageNameChange, onExpandReadOnlyRoster }: {
  mode?: string; stageName: string; notice: string; onStageNameChange: (value: string) => void; onExpandReadOnlyRoster?: () => void
}) => <div>
  <p data-mode={mode}>{stageName}</p><p>{notice}</p>
  <Button onClick={() => onStageNameChange('修改后的阶段')}>改名</Button>
  <Button onClick={() => onExpandReadOnlyRoster?.()}>展开只读名单</Button>
</div> }))

let host: HTMLDivElement
let root: Root
const onClose = vi.fn()
const run = vi.fn(async (_key: string, work: () => Promise<unknown>) => { await work(); return true })
const workspace = (revision: number) => ({ manager: true, session: {
  statusRevision: revision, organizationId: '3', Problems: [], Rounds: [
    { id: '1', name: '原始阶段', lifecycle: 'PENDING', orderIndex: 0, Groups: [], Assignments: [] },
  ],
} }) as unknown as TrainingWorkspace
const renderStage = (revision: number) => act(async () => {
  root.render(<TrainingStageEditorDialog sessionId="7" stageId="1" workspace={workspace(revision)} saving={false} run={run} onClose={onClose} />)
})
const button = (text: string) => Array.from(host.querySelectorAll('button')).find(item => item.textContent === text)!
beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  fixtures.teams.mockResolvedValue([])
  fixtures.candidates.mockResolvedValue({ ok: true, data: { items: [] } })
  fixtures.submissions.mockResolvedValue({ submissions: [], page: 1, pageCount: 1, capabilities: {} })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

describe('训练工作区弹窗', () => {
  it('刷新不覆盖未保存的输入，版本变化后阻止覆盖并保留放弃确认', async () => {
    await renderStage(4)
    await act(async () => button('改名').click())
    await renderStage(5)
    expect(host.textContent).toContain('修改后的阶段')
    expect(host.textContent).toContain('当前输入已保留')
    expect(button('保存').disabled).toBe(true)
    expect(fixtures.teams).toHaveBeenCalledTimes(1)
    await act(async () => button('取消').click())
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => button('放弃修改').click())
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(run).not.toHaveBeenCalled()
  })
  it('只按打开时版本更新原阶段，不新建阶段', async () => {
    await renderStage(4)
    await act(async () => button('改名').click())
    await act(async () => button('保存').click())
    expect(fixtures.update).toHaveBeenCalledWith('7', '1', expect.objectContaining({
      expectedRevision: 4, stage: expect.objectContaining({ name: '修改后的阶段' }),
    }))
    expect(fixtures.create).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('查看已结束阶段直接进入只读模式，不预拉团队列表，展开名单才按需补充姓名', async () => {
    const endedWorkspace = {
      manager: true,
      session: {
        statusRevision: 4,
        organizationId: '3',
        Problems: [],
        Rounds: [{
          id: 'ended-1',
          name: '第一阶段',
          lifecycle: 'ENDED',
          orderIndex: 0,
          timeLimitSeconds: 604800,
          Groups: [{
            id: 'g1',
            name: '全校学生',
            format: 'OI',
            status: 'active',
            orderIndex: 0,
            Members: [{ id: 'm1', status: 'confirmed', Participant: { userId: 'u1', User: { username: 'stu01' } } }],
          }],
          Assignments: [],
        }],
      },
    } as unknown as TrainingWorkspace

    await act(async () => {
      root.render(<TrainingStageEditorDialog sessionId="7" stageId="ended-1" workspace={endedWorkspace} saving={false} run={run} onClose={onClose} />)
    })

    expect(host.textContent).toContain('查看阶段')
    expect(host.textContent).toContain('第一阶段')
    expect(host.querySelector('[data-mode="view"]')).not.toBeNull()
    expect(fixtures.teams).not.toHaveBeenCalled()
    expect(fixtures.candidates).not.toHaveBeenCalled()
    expect(button('保存')).toBeUndefined()

    await act(async () => button('展开只读名单').click())
    expect(fixtures.candidates).toHaveBeenCalledTimes(1)
    expect(fixtures.candidates).toHaveBeenCalledWith(expect.objectContaining({ selectedUserIds: ['u1'] }))
    expect(fixtures.teams).not.toHaveBeenCalled()
  })
  it('排名弹窗隔离主列表筛选和分页，打开单条详情时关闭列表', async () => {
    const props = { sessionId: '7', stageId: '1', groupId: '3', onClose, onOpen: vi.fn(), onUpdated: vi.fn() }
    await act(async () => root.render(<TrainingSubmissionDialog {...props} target={{
      scopeKey: 'scope', kind: 'ranking', userId: '8', problemId: '9', problemTitle: '题目', userName: '学生',
    }} />))
    expect(fixtures.submissions).toHaveBeenCalledWith('7', expect.objectContaining({
      userId: '8', sessionProblemId: '9', historyScope: 'through-stage', page: 1, keyword: undefined, language: undefined,
    }))
    expect(host.textContent).toContain('提交列表')
    await act(async () => root.render(<TrainingSubmissionDialog {...props} target={{ scopeKey: 'scope', kind: 'detail', id: 27 }} />))
    expect(host.textContent).toContain('提交详情 #27')
    expect(host.textContent).not.toContain('提交列表')
    expect(fixtures.updateQuery).not.toHaveBeenCalled()
  })
})
