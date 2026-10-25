import { describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import type { JudgeDatasetTaskPin } from '@carits/oi-manager-judge-protocol'
import { datasetClaimAuditId, originalDatasetClaimEnded, recordDatasetExecutionClaim } from '../src/modules/judge/application/judge-task-pin-recovery.service'
const home = { homeJudgeId: 'judge-a', homeEpoch: '1', connectionId: 'session', processBootId: 'boot', dataVolumeId: 'volume' }
const pin: JudgeDatasetTaskPin = { leaseId: '11111111-1111-1111-1111-111111111111', problemId: '101', slot: 'STABLE',
  manifestHash: 'a'.repeat(64), ownerStopped: true, sandboxGenerationId: 'b'.repeat(64), pinDigest: 'c'.repeat(64),
  binding: { taskType: 'submission', taskId: '42', judgeAttemptId: '43', fencingToken: 'fence', home } }
function fixture() {
  const audit = { action: 'JUDGE_DATASET_EXECUTION_CLAIM', metadata: { problemId: pin.problemId, slot: pin.slot, manifestHash: pin.manifestHash, binding: pin.binding } }
  const attempt = { state: 'SUCCEEDED', fencingToken: 'fence', homeIdentity: home,
    JudgeRun: { testSetSlot: 'STABLE', testSetManifestHash: pin.manifestHash, Submission: { id: 42, problemInternalId: '101' } } }
  const mocks = {
    platformAuditLog: { findFirst: vi.fn().mockResolvedValue(audit), create: vi.fn() },
    problemTestSetReader: { count: vi.fn().mockResolvedValue(0) },
    judgeAttempt: { findUnique: vi.fn().mockResolvedValue(attempt) },
    problemHackAttempt: { findUnique: vi.fn() }, candidateEvaluationRun: { findUnique: vi.fn() }, qualityEvaluationJob: { findUnique: vi.fn() },
  }
  return { audit, attempt, mocks, tx: mocks as unknown as Prisma.TransactionClient }
}
describe('原持久领取与停止授权', () => {
  it('原终态提交精确匹配才允许控制面授权', async () => {
    const f = fixture()
    expect(await originalDatasetClaimEnded(f.tx, pin)).toBe(true)
    expect(f.mocks.platformAuditLog.findFirst).toHaveBeenCalledWith({ where: { action: 'JUDGE_DATASET_EXECUTION_CLAIM', targetType: 'JudgeExecutionClaim', targetId: datasetClaimAuditId(pin.binding!) } })
  })
  it.each(['RUNNING', 'FINALIZING', 'QUEUED'])('状态 %s 或租约过期不能授权', async state => {
    const f = fixture(); f.attempt.state = state
    expect(await originalDatasetClaimEnded(f.tx, pin)).toBe(false)
  })
  it('PID/沙箱声明、裸 lease 或新 fence 都不能替代原审计记录', async () => {
    const f = fixture(); f.mocks.platformAuditLog.findFirst.mockResolvedValue(null)
    expect(await originalDatasetClaimEnded(f.tx, pin)).toBe(false)
    const g = fixture(); g.attempt.fencingToken = 'new-fence'
    expect(await originalDatasetClaimEnded(g.tx, pin)).toBe(false)
    expect(await originalDatasetClaimEnded(g.tx, { ...pin, binding: undefined })).toBe(false)
  })
  it('原 Home/session、题目或清单不匹配即拒绝', async () => {
    for (const mutate of [
      (f: ReturnType<typeof fixture>) => { f.attempt.homeIdentity = { ...home, processBootId: 'new-boot' } },
      (f: ReturnType<typeof fixture>) => { f.attempt.JudgeRun.Submission.problemInternalId = 'other' },
      (f: ReturnType<typeof fixture>) => { f.attempt.JudgeRun.testSetManifestHash = 'd'.repeat(64) },
    ]) { const f = fixture(); mutate(f); expect(await originalDatasetClaimEnded(f.tx, pin)).toBe(false) }
  })
  it('活跃 Reader 即使到期也阻断，owner 未停止阻断', async () => {
    const f = fixture(); f.mocks.problemTestSetReader.count.mockResolvedValue(1)
    expect(await originalDatasetClaimEnded(f.tx, pin)).toBe(false)
    expect(await originalDatasetClaimEnded(f.tx, { ...pin, ownerStopped: false })).toBe(false)
  })
  it('派发原事实幂等；相同 fence 不得改题或清单', async () => {
    const f = fixture()
    const claim = { problemId: pin.problemId, slot: pin.slot, manifestHash: pin.manifestHash, binding: pin.binding! }
    await recordDatasetExecutionClaim(f.tx, claim)
    expect(f.mocks.platformAuditLog.create).not.toHaveBeenCalled()
    await expect(recordDatasetExecutionClaim(f.tx, { ...claim, manifestHash: 'd'.repeat(64) })).rejects.toThrow('DATASET_CLAIM_CONFLICT')
    f.mocks.platformAuditLog.findFirst.mockResolvedValue(null)
    await recordDatasetExecutionClaim(f.tx, claim)
    expect(f.mocks.platformAuditLog.create).toHaveBeenCalledOnce()
  })
  it.each([
    ['hack', 'accepted', 'homeIdentity', 'problemHackAttempt'],
    ['candidate_evaluation', 'succeeded', 'homeIdentity', 'candidateEvaluationRun'],
    ['quality_evaluation_verification', 'complete', 'verificationHomeIdentity', 'qualityEvaluationJob'],
  ] as const)('辅助 %s 只接受原领取审计及终态，清空 fence 不丢原事实', async (taskType, status, homeKey, delegate) => {
    const f = fixture()
    const binding = { ...pin.binding!, taskType, judgeAttemptId: undefined }
    const taskPin = { ...pin, binding }
    f.audit.metadata.binding = binding
    f.mocks[delegate].findUnique.mockResolvedValue({ problemId: taskType === 'candidate_evaluation' ? '101' : 101, status, verificationStatus: status,
      baseSlot: 'STABLE', slot: 'STABLE', fencingToken: null, verificationFencingToken: null, finishedAt: new Date(), [homeKey]: home })
    expect(await originalDatasetClaimEnded(f.tx, taskPin)).toBe(true)
    f.mocks[delegate].findUnique.mockResolvedValue({ problemId: taskType === 'candidate_evaluation' ? '101' : 101, status: 'running', verificationStatus: 'running', [homeKey]: home })
    expect(await originalDatasetClaimEnded(f.tx, taskPin)).toBe(false)
  })
})
