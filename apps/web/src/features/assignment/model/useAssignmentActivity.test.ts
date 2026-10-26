// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAssignmentSubmissionActivity } from '../api/assignmentApi'
import { useAssignmentActivity } from './useAssignmentActivity'

vi.mock('../api/assignmentApi', () => ({ getAssignmentSubmissionActivity: vi.fn() }))
const query = vi.mocked(getAssignmentSubmissionActivity)
const value = (pending: number, awaitingProjection: number, version: string) => ({ pending, awaitingProjection, version: version.repeat(64) })
const disposers = new Set<() => void>()
function renderHook<T>(callback: (props: { id: string }) => T, options = { initialProps: { id: '1' } }) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  let current!: T
  function Harness(props: { id: string }) { current = callback(props); return null }
  const rerender = (props: { id: string }) => act(() => { root.render(createElement(Harness, props)) })
  const unmount = () => { if (!disposers.delete(unmount)) return; act(() => root.unmount()); container.remove() }
  disposers.add(unmount)
  rerender(options.initialProps)
  return { result: { get current() { return current } }, rerender, unmount }
}
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); vi.useFakeTimers(); query.mockReset() })
afterEach(() => { for (const dispose of disposers) dispose(); vi.clearAllTimers(); vi.useRealTimers() })
const flush = async () => { await act(async () => { await Promise.resolve() }) }

describe('作业评测轻量跟踪', () => {
  it('跟踪排队、结果投影至终态后停止，快速完成也会刷新', async () => {
    query.mockResolvedValueOnce(value(1, 0, 'a')).mockResolvedValueOnce(value(0, 1, 'b')).mockResolvedValue(value(0, 0, 'c'))
    const changed = vi.fn()
    const { result, unmount } = renderHook(() => useAssignmentActivity('1', 'student', false, changed))
    await flush()
    expect(result.current.state).toBe('judging')
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(result.current.state).toBe('projecting')
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(result.current.state).toBe('settled')
    expect(changed).toHaveBeenCalledTimes(3)
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(query).toHaveBeenCalledTimes(3)
    unmount()
  })
  it('第一次查询已终态时仍刷新，避免快速评测早于首次轮询', async () => {
    query.mockResolvedValue(value(0, 0, 'a'))
    const changed = vi.fn()
    const { unmount } = renderHook(() => useAssignmentActivity('1', 'student', false, changed))
    await flush()
    expect(changed).toHaveBeenCalledTimes(1)
    unmount()
  })
  it('网络失败退避重试，恢复后不丢弃跟踪', async () => {
    query.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(value(0, 0, 'a'))
    const { result, unmount } = renderHook(() => useAssignmentActivity('1', 'student', false, vi.fn()))
    await flush()
    expect(result.current.state).toBe('retrying')
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(result.current.state).toBe('settled')
    unmount()
  })
  it('教师空闲检查有期限，暂停后允许显式继续', async () => {
    query.mockResolvedValue(value(0, 0, 'a'))
    const { result, unmount } = renderHook(() => useAssignmentActivity('1', 'teacher', true, vi.fn()))
    await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000) })
    expect(result.current.state).toBe('paused')
    const count = query.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(query).toHaveBeenCalledTimes(count)
    await act(async () => { result.current.resume() })
    await flush()
    expect(result.current.state).toBe('settled')
    unmount()
  })
  it('切换账号或作业后中止旧请求并忽略其迟到结果', async () => {
    let finish!: (result: ReturnType<typeof value>) => void
    query.mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValue(value(0, 0, 'b'))
    const changed = vi.fn()
    const { result, rerender, unmount } = renderHook(({ id }) => useAssignmentActivity(id, id, false, changed), { initialProps: { id: '1' } })
    const oldSignal = query.mock.calls[0][1]!
    rerender({ id: '2' })
    await flush()
    expect(oldSignal.aborted).toBe(true)
    await act(async () => { finish(value(1, 0, 'a')) })
    expect(result.current.state).toBe('settled')
    expect(result.current.version).toBe('b'.repeat(64))
    expect(changed).toHaveBeenCalledTimes(1)
    unmount()
  })
})
