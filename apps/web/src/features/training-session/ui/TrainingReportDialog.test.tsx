// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/Button'
const api = vi.hoisted(() => ({ getTrainingReport: vi.fn() }))
vi.mock('../api/trainingSessionApi', () => api)
vi.mock('@/components/ui/Dialogs', () => ({ DetailDialog: ({ children }: { children: React.ReactNode }) => <section>{children}</section> }))
vi.mock('./TrainingProgressMatrix', () => ({ TrainingProgressMatrix: ({ ranking, onPageChange, onOpenCell }: {
  ranking: { groupName: string; page: number }
  onPageChange: (page: number) => void
  onOpenCell: (entry: { user: { id: string } }, problem: { sessionProblemId: string }) => void
}) => <div>
  <p>明细：{ranking.groupName} · 第 {ranking.page} 页</p>
  <Button onClick={() => onPageChange(2)}>第二页</Button>
  <Button onClick={() => onOpenCell({ user: { id: '1' } }, { sessionProblemId: '4' })}>查看提交</Button>
</div> }))
import { TrainingReportDialog } from './TrainingReportDialog'

let host: HTMLDivElement
let root: Root
const groups = [
  { stageId: '1', stageName: '第一阶段', groupId: '11', groupName: '甲组', format: 'ACM', participantCount: 101, problemCount: 1 },
  { stageId: '2', stageName: '第二阶段', groupId: '22', groupName: '乙组', format: 'IOI', participantCount: 1, problemCount: 1 },
]
const report = (groupId = '11', page = 1) => ({ rounds: [{}, {}], groups, ranking: { ...groups.find(group => group.groupId === groupId), page, entries: [], problems: [] } })
const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  api.getTrainingReport.mockImplementation(async (_id, query) => report(query.groupId, query.page))
})
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

describe('教师报告范围与分页交互', () => {
  it('可以切换另一阶段的组，再查看第二页和对应提交', async () => {
    const onOpenCell = vi.fn()
    await act(async () => root.render(<TrainingReportDialog sessionId="7" onClose={vi.fn()} onOpenCell={onOpenCell} onSelectProblem={vi.fn()} />))
    await flush()
    expect(host.textContent).toContain('2 个阶段 · 2 个分组')
    const select = host.querySelector('select')!
    await act(async () => { select.value = '22'; select.dispatchEvent(new Event('change', { bubbles: true })) })
    await flush()
    expect(host.textContent).toContain('明细：乙组')
    await act(async () => (Array.from(host.querySelectorAll('button')).find(button => button.textContent === '第二页')!).click())
    await flush()
    expect(api.getTrainingReport).toHaveBeenLastCalledWith('7', expect.objectContaining({ stageId: '2', groupId: '22', page: 2 }))
    await act(async () => (Array.from(host.querySelectorAll('button')).find(button => button.textContent === '查看提交')!).click())
    expect(onOpenCell.mock.calls[0][0]).toMatchObject({ groupId: '22', page: 2 })
  })
  it('范围切换的迟到响应不能覆盖当前选择', async () => {
    let resolveOld: (value: unknown) => void = () => {}
    await act(async () => root.render(<TrainingReportDialog sessionId="7" onClose={vi.fn()} onOpenCell={vi.fn()} onSelectProblem={vi.fn()} />))
    await flush()
    api.getTrainingReport.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
    const select = host.querySelector('select')!
    await act(async () => { select.value = '22'; select.dispatchEvent(new Event('change', { bubbles: true })) })
    await act(async () => { select.value = '11'; select.dispatchEvent(new Event('change', { bubbles: true })) })
    await flush()
    await act(async () => resolveOld(report('22')))
    expect(host.textContent).toContain('明细：甲组')
    expect(host.textContent).not.toContain('明细：乙组')
  })
  it('加载失败显示错误而不是空报告', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    api.getTrainingReport.mockRejectedValue(new Error('network'))
    await act(async () => root.render(<TrainingReportDialog sessionId="7" onClose={vi.fn()} onOpenCell={vi.fn()} onSelectProblem={vi.fn()} />))
    await flush()
    expect(host.textContent).not.toContain('还没有阶段报告')
    expect(host.querySelector('button')).not.toBeNull()
    expect(logged).toHaveBeenCalled()
    logged.mockRestore()
  })
})
