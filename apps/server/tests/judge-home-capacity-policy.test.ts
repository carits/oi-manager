import { describe, it, expect } from 'vitest'
import { createJudgeDatasetManifest, parseJudgeCapacityReport, capacityInteger } from '@carits/oi-manager-judge-protocol'
import { capacityWindow, chooseProblemHome, wholeProblemPeak, GIB, type HomeCapacityNode } from '../src/modules/judge/application/judge-home-capacity.policy'
const now = new Date('2026-10-08T10:00:00Z')
function node(judgeId: string, changes: Partial<HomeCapacityNode> = {}): HomeCapacityNode {
  return {
    judgeId, enabled: true, connected: true, draining: false, acceptNewProblems: true, allowStable: true, allowEvolving: true,
    connectionId: 'session-' + judgeId, reportedConnectionId: 'session-' + judgeId,
    processBootId: 'boot-' + judgeId, reportedProcessBootId: 'boot-' + judgeId,
    protocolVersion: 3, capabilities: ['single_home_capacity_v1'], expectedDataVolumeId: judgeId, reportedDataVolumeId: judgeId,
    expectedDataMount: '/data', reportedDataMount: '/data', capacityReportedAt: now, capacityWritable: true, capacityHealthy: true,
    datasetBudgetBytes: 70n * GIB, physicalReserveBytes: 5n * GIB, runtimeScratchReserveBytes: 2n * GIB,
    effectiveJudgeSlots: 1, reportedTotalBytes: 100n * GIB, reportedAvailableBytes: 90n * GIB,
    reportedDatasetUsedBytes: 10n * GIB, reportedAvailableInodes: 1000n, reservedBytes: 0n, assignedProblemCount: 10,
    ...changes,
  }
}
describe('V3 容量分配纯规则', () => {
  it('C-01/C-02 按字节水位选择大盘，不按 judgeId 或题数先后', () => {
    const small = node('a-small', { reportedDatasetUsedBytes: 40n * GIB })
    const large = node('z-large', { reportedTotalBytes: 200n * GIB, datasetBudgetBytes: 140n * GIB })
    expect(chooseProblemHome('p', 10n * GIB, [small, large], now)?.judgeId).toBe('z-large')
  })
  it('C-03 同题两槽和多个逻辑引用按 SHA 并集计算', async () => {
    const common = { schemaVersion: 1, problemId: 'p', graphHash: 'a'.repeat(64), judgeConfigHash: 'b'.repeat(64) }
    const stable = await createJudgeDatasetManifest({ ...common, slot: 'STABLE', files: [
      { logicalName: 'a.in', objectSha256: 'c'.repeat(64), size: 10, role: 'input' },
      { logicalName: 'b.in', objectSha256: 'c'.repeat(64), size: 10, role: 'input' },
    ] })
    const evolving = await createJudgeDatasetManifest({ ...common, slot: 'EVOLVING', files: [
      { logicalName: 'a.out', objectSha256: 'c'.repeat(64), size: 10, role: 'output' },
      { logicalName: 'b.out', objectSha256: 'd'.repeat(64), size: 20, role: 'output' },
    ] })
    expect(wholeProblemPeak([stable, evolving])).toMatchObject({ missingBytes: 30n, largestMissingObjectBytes: 20n })
  })
  it('C-05 超过 JS 安全整数的单 byte 边界仍精确', () => {
    const huge = 9007199254740993n
    const result = capacityWindow({ total: huge * 2n, available: huge, used: huge, reserved: 1n,
      budget: huge + 101n, runtimeReserve: 1n, physicalReserve: 0n })
    expect(result.existingProblemBytes).toBe(100n)
    const candidate = node('one-byte', { reportedTotalBytes: 100n * GIB, datasetBudgetBytes: 10n * GIB,
      reportedDatasetUsedBytes: 8n * GIB, reservedBytes: GIB / 2n - 1n })
    expect(chooseProblemHome('p', 1n, [candidate], now)).not.toBeNull()
    expect(chooseProblemHome('p', 2n, [candidate], now)).toBeNull()
  })
  it('物理可用 F 不再次扣实际占用 U', () => {
    expect(capacityWindow({ total: 100n * GIB, available: 20n * GIB, used: 50n * GIB, reserved: 0n,
      budget: 70n * GIB, runtimeReserve: 2n * GIB, physicalReserve: 5n * GIB }).existingProblemBytes).toBe(10n * GIB)
  })
  it('C-07 过期、未来报告、卷错、未批准槽位禁止选点', () => {
    for (const changes of [
      { capacityReportedAt: new Date(now.getTime() - 60_001) }, { capacityReportedAt: new Date(now.getTime() + 1) },
      { reportedDataVolumeId: 'wrong' }, { reportedDataMount: '/' }, { effectiveJudgeSlots: null },
      { runtimeScratchReserveBytes: null }, { capacityWritable: false }, { protocolVersion: 2 },
      { reportedConnectionId: 'old-session' }, { reportedProcessBootId: 'old-boot' },
      { datasetBudgetBytes: 101n * GIB }, { reportedAvailableBytes: 101n * GIB },
    ]) expect(chooseProblemHome('p', 1n, [node('bad', changes)], now)).toBeNull()
  })
  it('无效节点容量只隔离该节点，不阻断其他合格节点分配', () => {
    expect(chooseProblemHome('p', GIB, [node('bad', { datasetBudgetBytes: 101n * GIB }), node('good')], now)?.judgeId).toBe('good')
  })
  it('C-09 保留 15% 更新预算，新题不能侵占', () => {
    const window = capacityWindow({ total: 100n * GIB, available: 40n * GIB, used: 60n * GIB,
      reserved: 0n, budget: 70n * GIB, runtimeReserve: 2n * GIB, physicalReserve: 5n * GIB })
    expect(window.newProblemBytes).toBe(0n)
    expect(window.existingProblemBytes).toBe(10n * GIB)
  })
  it('C-10 5 个百分点内按核定槽位打平，但硬容量优先', () => {
    const one = node('one', { effectiveJudgeSlots: 1 })
    const four = node('four', { effectiveJudgeSlots: 4, reportedDatasetUsedBytes: 12n * GIB })
    expect(chooseProblemHome('p', GIB, [one, four], now)?.judgeId).toBe('four')
    expect(chooseProblemHome('p', GIB, [one, { ...four, datasetBudgetBytes: GIB }], now)?.judgeId).toBe('one')
  })
  it('近似以外不能被更多槽位反向抢占，输入次序不影响确定性', () => {
    const low = node('low')
    const high = node('high', { reportedDatasetUsedBytes: 20n * GIB, effectiveJudgeSlots: 64 })
    expect(chooseProblemHome('p', GIB, [high, low], now)?.judgeId).toBe('low')
    expect(chooseProblemHome('p', GIB, [node('a'), node('b')], now)?.judgeId)
      .toBe(chooseProblemHome('p', GIB, [node('b'), node('a')], now)?.judgeId)
  })
  it('C-11 整题超出所有单节点容量不拆题', () => {
    expect(chooseProblemHome('p', 500n * GIB, [node('a'), node('b')], now)).toBeNull()
  })
  it('容量协议拒绝 number、负数、前导零和 BigInt 溢出', () => {
    for (const value of [123, '-1', '01', '1.5', '9223372036854775808']) expect(() => capacityInteger(value)).toThrow()
    expect(capacityInteger('9007199254740993')).toBe(9007199254740993n)
    expect(() => parseJudgeCapacityReport({ totalBytes: '100', availableBytes: '101', datasetUsedBytes: '0', reportSeq: '1' })).toThrow()
  })
})
