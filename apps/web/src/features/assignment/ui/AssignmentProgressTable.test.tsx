// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssignmentProgressRecipient } from '@oi-manager/contracts'
import type { AssignmentProblem } from '../model/types'
import { AssignmentProgressTable, assignmentCellStatus } from './AssignmentProgressTable'
const problem = { id: 31, targetScore: 80, maxScore: 100, completionPolicy: 'TARGET_SCORE', Problem: { problemId: '1004' } } as AssignmentProblem
const recipient: AssignmentProgressRecipient = { id: 8, user: { id: 20, username: 'student6', displayName: '周同学', avatar: null }, score: 60, rawScore: 60, adjustment: 0, completedProblems: 0, lateProblems: 1, correctionProblems: 1, progress: [] }
const disposers: Array<() => void> = []
function mount(disabled = false) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host), select = vi.fn(), open = vi.fn()
  act(() => root.render(<AssignmentProgressTable recipients={[recipient]} problems={[problem]} totalProblems={9} selectedIds={[]} disabled={disabled} onSelect={select} onOpenCell={open} />))
  disposers.push(() => { act(() => root.unmount()); host.remove() })
  return { host, select, open }
}
afterEach(() => { disposers.splice(0).forEach(fn => fn()) })
describe('批改矩阵呈现与原操作', () => {
  it('勾选保留可访问姓名，单元格选择仍传递当前收件人', () => {
    const view = mount()
    const checkbox = view.host.querySelector<HTMLInputElement>('input[type=checkbox]')!
    expect(checkbox.labels?.[0].textContent).toBe('选择 周同学')
    act(() => checkbox.click())
    expect(view.select).toHaveBeenCalledWith([8])
    act(() => view.host.querySelector('button')!.click())
    expect(view.open).toHaveBeenCalledWith(recipient, expect.objectContaining({ assignmentProblemId: 31, learningStatus: 'NOT_STARTED' }))
  })
  it('加载或刷新时不允许改变勾选', () => {
    const view = mount(true)
    expect(view.host.querySelector<HTMLInputElement>('input')?.disabled).toBe(true)
    act(() => view.host.querySelector<HTMLInputElement>('input')!.click())
    expect(view.select).not.toHaveBeenCalled()
  })
  it('目标与满分明确区分，成绩汇总逐行展示', () => {
    const { host } = mount()
    expect(host.textContent).toContain('目标 80 / 满分 100')
    expect(host.textContent).toContain('0/9 完成')
    expect(host.querySelector('[role=region]')?.getAttribute('tabindex')).toBe('0')
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('周同学，1004，未开始')
  })
  it('保留人工、AC、分数和已提交状态语义', () => {
    const cell = { assignmentProblemId: 31, learningStatus: 'IN_PROGRESS', timelinessStatus: 'ON_TIME', correctionStatus: 'NONE', manualCompletionVersion: 0 }
    expect(assignmentCellStatus(cell, { ...problem, completionPolicy: 'MANUAL' })).toBe('等待学生提交')
    expect(assignmentCellStatus({ ...cell, attemptCount: 1, bestVerdict: 'Accepted' }, problem)).toBe('AC')
    expect(assignmentCellStatus({ ...cell, attemptCount: 1, finalScore: 0 }, problem)).toBe('0 分')
    expect(assignmentCellStatus({ ...cell, attemptCount: 1 }, problem)).toBe('已提交')
  })
})
