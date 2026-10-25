import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ count: vi.fn() }))
vi.mock('../src/prisma', () => ({ prisma: { problemTestcase: { count: mocks.count } } }))
vi.mock('../src/modules/problem/problem.testset-slot.service', () => ({
  TestSetSlotFenceConflict: class extends Error {},
  ensureInitialTestSetSlots: vi.fn(), loadTestSetGraph: vi.fn(), loadTestSetSlotSpec: vi.fn(),
  replaceTestSetSlot: vi.fn(), resolveGraphDraft: vi.fn(),
}))
vi.mock('../src/modules/problem/problem.subtask-readiness.service', () => ({ resolveSubtaskReadiness: vi.fn() }))

import { replaceTestGraph } from '../src/modules/problem/problem.test-graph.service'

function graph(testcaseId: string) {
  return { expectedFencingToken: 1, subtasks: [{ id: 1, score: 100, if: [], groups: [
    { key: 'official-1', name: '官方测试组', kind: 'official', score: 100, type: 'min', cases: [{ testcaseId }] },
    { key: 'hack-gate', name: 'Hack 得分门槛', kind: 'hack_gate', score: 0, type: 'min', cases: [] },
  ] }] }
}

describe('测试图传输编号转换（完全模拟，不连接数据库）', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.count.mockResolvedValue(0)
  })

  it('将十进制字符串转换成整数后按当前题目校验归属', async () => {
    const result = await replaceTestGraph(3013, graph('28810'))
    expect(mocks.count).toHaveBeenCalledWith({ where: { problemId: 3013, id: { in: [28810] } } })
    expect(result).toMatchObject({ ok: false, code: 'INVALID_TEST_GRAPH' })
    expect(result.issues).toContain('存在不属于当前题目的 Testcase')
  })

  it('同一测试点跨计分组引用时只查询一次，不遗漏题目归属条件', async () => {
    const input = graph('28810')
    input.subtasks[0].groups[0].score = 50
    input.subtasks[0].groups.splice(1, 0, {
      ...input.subtasks[0].groups[0], key: 'official-2', name: '第二组',
    })
    await replaceTestGraph(3013, input)
    expect(mocks.count).toHaveBeenCalledWith({ where: { problemId: 3013, id: { in: [28810] } } })
  })

  it('非数字测试点编号在查询之前被拒绝', async () => {
    const result = await replaceTestGraph(3013, graph('invalid'))
    expect(result).toMatchObject({ ok: false, code: 'INVALID_TEST_GRAPH' })
    expect(mocks.count).not.toHaveBeenCalled()
  })
})
