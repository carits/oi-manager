import { describe, expect, it } from 'vitest'
import { executionProfileBlocker, judgeExecutionRequirements, parseJudgeExecutionProfile } from './execution'
import { parseJudgeCapacityReport } from './capacity'
const mib = 1024n ** 2n
const profile = {
  schemaVersion: 1, sandboxVersion: 'v1.12.1', problemTypes: ['default', 'interactive', 'communication', 'submit_answer'],
  languages: ['cpp17', 'python3'], maxConcurrent: 1, maxParallelCommands: 3, maxProcesses: 64,
  maxCpuTimeMs: 120000, maxWallTimeMs: 360000, maxMemoryBytes: String(512n * mib),
  maxTaskMemoryBytes: String(1024n * mib), maxOutputBytes: String(64n * mib),
  memoryLimitBytes: String(1536n * mib), memoryAvailableBytes: String(1400n * mib), memoryReserveBytes: String(256n * mib),
  scratchAvailableBytes: String(2048n * mib), scratchReserveBytes: String(1024n * mib),
}
describe('执行能力实测契约', () => {
  it('白名单解析和缺证据撤销，不接受伪造并发或超大资源', () => {
    expect(parseJudgeExecutionProfile({ ...profile, adminOverride: true })).toEqual(profile)
    for (const change of [{ maxConcurrent: 2 }, { memoryAvailableBytes: String(1600n * mib) },
      { maxMemoryBytes: String(2048n * mib) }, { maxProcesses: 0 }, { languages: ['cpp17', 'cpp17'] },
      { problemTypes: ['objective'] }, { memoryLimitBytes: 1024 }, { sandboxVersion: '' }])
      expect(() => parseJudgeExecutionProfile({ ...profile, ...change })).toThrow('EXECUTION_PROFILE_INVALID')
    const capacity = { connectionId: 'c', processBootId: 'b', dataVolumeId: 'v', dataMount: '/data', reportSeq: '1',
      totalBytes: '100', availableBytes: '90', datasetUsedBytes: '10', availableInodes: '100', healthy: true, writable: true, unsettledReservations: [] }
    expect(parseJudgeCapacityReport({ ...capacity, execution: profile }).execution).toEqual(profile)
    expect(parseJudgeCapacityReport({ ...capacity, execution: null }).execution).toBeNull()
    expect(parseJudgeCapacityReport(capacity)).not.toHaveProperty('execution')
  })
  it('提取编译、题目和测试点最大资源，不因失败回退到默认值', () => {
    const need = judgeExecutionRequirements({ time: '2s', memory: '256MB', cases: [{ time: '90s', memory: '512MB' }] }, ['cpp17'])
    expect(need).toMatchObject({ cpuTimeMs: 90000, wallTimeMs: 270000, memoryBytes: 512n * mib, taskMemoryBytes: 512n * mib })
    expect(judgeExecutionRequirements({ type: 'standard' }).problemType).toBe('default')
    for (const config of [{ type: 'objective' }, { memory: 'bad' }, { time: -1 }, { memory: '2s' }, { num_processes: 40, type: 'communication' }])
      expect(() => judgeExecutionRequirements(config)).toThrow()
  })
  it('通信与交互按并发进程和测试点峰值计算聚合内存', () => {
    expect(judgeExecutionRequirements({ type: 'interactive', memory: '256MB' }).taskMemoryBytes).toBe(768n * mib)
    const communication = judgeExecutionRequirements({ type: 'communication', memory: '128MB', cases: [{ memory: '512MB' }] })
    expect(communication.parallelCommands).toBe(3)
    expect(communication.taskMemoryBytes).toBe(2048n * mib)
    expect(communication.memoryBytes).toBe(1024n * mib)
    const interactive = judgeExecutionRequirements({ type: 'interactive', time: '90s', memory: '512MB' })
    expect(interactive.cpuTimeMs).toBe(180000)
    expect(interactive.taskMemoryBytes).toBe(1536n * mib)
    expect(executionProfileBlocker(parseJudgeExecutionProfile(profile), communication)).toBe('EXECUTION_LIMIT_UNSUPPORTED')
  })
  it('类型、语言和静态上限各自阻止执行；不能以 READY 替代', () => {
    const current = parseJudgeExecutionProfile(profile), need = judgeExecutionRequirements({}, ['cpp17'])
    expect(executionProfileBlocker(current, need)).toBeNull()
    expect(executionProfileBlocker({ ...current, problemTypes: ['submit_answer'] }, need)).toBe('PROBLEM_TYPE_UNSUPPORTED')
    expect(executionProfileBlocker(current, { ...need, languages: ['rust'] })).toBe('EXECUTION_LANGUAGE_UNSUPPORTED')
    for (const change of [{ cpuTimeMs: 120001 }, { wallTimeMs: 360001 }, { memoryBytes: 513n * mib },
      { taskMemoryBytes: 1025n * mib }, { outputBytes: 65n * mib }, { parallelCommands: 4 }])
      expect(executionProfileBlocker(current, { ...need, ...change })).toBe('EXECUTION_LIMIT_UNSUPPORTED')
  })
  it('动态内存、临时盘和并发不足均保持等待', () => {
    const current = parseJudgeExecutionProfile(profile), need = judgeExecutionRequirements({}, ['cpp17'])
    expect(executionProfileBlocker(current, need, 1)).toBe('EXECUTION_CAPACITY_BUSY')
    expect(executionProfileBlocker({ ...current, memoryAvailableBytes: String(700n * mib) }, need)).toBe('EXECUTION_CAPACITY_BUSY')
    expect(executionProfileBlocker({ ...current, scratchAvailableBytes: current.scratchReserveBytes }, need)).toBe('EXECUTION_CAPACITY_BUSY')
  })
})
