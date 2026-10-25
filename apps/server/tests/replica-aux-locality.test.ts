import crypto from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  replicated: true, emptySelection: false,
  query: vi.fn(), canRead: vi.fn(), mutationLock: vi.fn(), acquire: vi.fn(), release: vi.fn(), releaseSnapshot: vi.fn(),
  loadSpec: vi.fn(), capture: vi.fn(), buildManifest: vi.fn(), persistManifest: vi.fn(), portable: vi.fn(),
  reserve: vi.fn(), settle: vi.fn(), getBlob: vi.fn(),
  tx: {
    candidateEvaluationRun: { findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), aggregate: vi.fn() },
    problemDataGenerationJob: { count: vi.fn() },
    testcaseCandidate: { findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    problemTestSetSlot: { findUnique: vi.fn() },
    wrongBehaviorCluster: { findMany: vi.fn() }, wrongSolutionSample: { findMany: vi.fn() },
    submission: { findUnique: vi.fn(), findMany: vi.fn() }, blobObject: { findUnique: vi.fn() },
    qualityEvaluationJob: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    problemJudgeProgramVersion: { findMany: vi.fn() }, problemJudgeProgram: { findMany: vi.fn() },
    wrongCorpusRevision: { findFirst: vi.fn() },
    problemTestSetSlotCase: { findMany: vi.fn() }, problemTestSetSlotGroupCase: { findMany: vi.fn() },
    problemTestSetSlotSubtask: { findMany: vi.fn() }, problemTestSetSlotGroup: { findMany: vi.fn() },
    problemTestSetSlotDependency: { findMany: vi.fn() }, problemFeatureDefinition: { findMany: vi.fn() },
    judgeRun: { count: vi.fn() }, problemHackAttempt: { count: vi.fn() },
    testSetQualityIncident: { findMany: vi.fn() }, problemSolutionProfile: { findMany: vi.fn() },
    testdataObject: { findMany: vi.fn() }, testSetQualitySnapshot: { findFirst: vi.fn() },
  },
}))

vi.mock('../src/prisma', () => ({ prisma: { ...mocks.tx, $transaction: async (callback: (tx: unknown) => unknown) => callback({ ...mocks.tx, $queryRaw: mocks.query }) } }))
vi.mock('../src/modules/problem/problem.testset-slot.service', () => ({
  acquireProblemMutationLock: mocks.mutationLock,
  acquireTestSetReaderTx: mocks.acquire, acquireTestSetReader: mocks.acquire,
  releaseTestSetReaderTx: mocks.release, releaseTestSetReader: mocks.releaseSnapshot,
  loadTestSetSlotSpec: mocks.loadSpec, loadPromotionCapture: mocks.capture,
  buildDatasetManifest: mocks.buildManifest,
  testSetSlotAbsolutePath: (problemId: number, slot: { materializedPath: string }) => `/canonical/${problemId}/${slot.materializedPath}`,
}))
vi.mock('../src/modules/judge/application/judge-data-replica.service', () => ({
  replicatedJudgeData: () => mocks.replicated,
  judgeLocalDataMode: () => false,
  replicaFreshAfter: () => new Date('2026-10-08T00:00:00Z'),
  judgeCanReadDataset: mocks.canRead, persistDatasetManifest: mocks.persistManifest,
}))
vi.mock('../src/modules/judge/application/judge-portable-config', () => ({ portableProblemConfig: mocks.portable }))
vi.mock('../src/modules/storage/blob-store', () => ({
  getTestdataBlobStore: () => ({ get: mocks.getBlob }), problemBlobKey: (id: string, key: string) => `${id}/${key}`,
}))
vi.mock('../src/modules/storage/content-blob.service', () => ({ putReferencedBlob: vi.fn() }))
vi.mock('../src/modules/problem/problem.evaluation-budget.service', () => ({
  EVALUATION_LIMITS: { generator: { executions: 100, cpuMs: 10000 }, direct: { executions: 100, cpuMs: 10000 } },
  reserveEvaluationCreditsInTransaction: mocks.reserve, settleEvaluationCreditsInTransaction: mocks.settle, usageCredits: vi.fn(),
}))
vi.mock('../src/modules/problem/problem.candidate-selector.service', () => ({ maybeAutoSelectCandidate: vi.fn() }))
vi.mock('../src/modules/authorization/capabilities', () => ({ hasOrganizationCapability: vi.fn() }))
vi.mock('../src/modules/problem/problem.access', () => ({ canModifyProblem: vi.fn(), canViewProblem: vi.fn(), isPlatformManager: vi.fn() }))

import { claimCandidateEvaluationRun } from '../src/modules/problem/problem.candidate-evaluation.service'
import { claimQualityVerificationJob, enqueueQualityEvaluationForSlot } from '../src/modules/problem/problem.quality.service'

const digest = (value: string) => crypto.createHash('sha256').update(value).digest('hex')
const manifestHash = 'a'.repeat(64)
const capturedHash = 'c'.repeat(64)
const slotFixture = () => ({
  problemId: 101, slot: 'EVOLVING', mode: 'acm', graphHash: 'graph', judgeConfig: 'mode: acm',
  judgeConfigHash: digest('mode: acm'), fencingToken: 7, datasetManifestHash: manifestHash,
  materializedPath: 'slots/evolving', writerGateClosed: false, updatedAt: new Date('2026-10-08'),
})
const runFixture = () => ({
  id: 'candidate-run', candidateId: 'candidate', problemId: 101, corpusRevisionId: 'corpus', stage: 'l1',
  status: 'queued', budgetTaskId: 'budget', budgetCredits: 100, attempts: 0,
})
const candidateFixture = () => ({
  id: 'candidate', problemId: 101, source: 'input', affectedSubtaskIds: '[1]',
  baseSlot: 'EVOLVING', baseGraphHash: 'graph', baseFencingToken: 7,
  InputObject: { storageKey: 'objects/input' }, OutputObject: { storageKey: 'objects/output' },
})
const physicalCase = () => ({ testcaseId: 'case', inputObjectId: 'input', outputObjectId: 'output', inputName: '1.in', outputName: '1.out', source: 'official' })
const versionsFixture = () => ['standard', 'validator'].map(id => ({
  id, language: 'cpp17', source: 'int main(){}', sourceSha256: digest('int main(){}'),
  compileStatus: 'passed', lifecycleStatus: 'active', protocol: `oj.${id}/v1`,
}))
const qualityFixture = () => ({
  id: 'quality-job', problemId: 101, slot: 'EVOLVING', graphHash: 'graph',
  standardVersionId: 'standard', validatorVersionId: 'validator', classifierVersionId: null,
  inputSnapshot: {
    promotionJobId: undefined as string | undefined,
    testSet: {
      slot: 'EVOLVING', mode: 'acm', graphHash: 'graph', judgeConfig: 'mode: acm',
      judgeConfigHash: digest('mode: acm'), fencingToken: 7, materializedPath: 'slots/evolving',
      datasetManifestHash: manifestHash as string | null | undefined,
      portableJudgeConfig: undefined as Record<string, unknown> | undefined,
    },
    programs: { standardSourceSha256: digest('int main(){}'), validatorSourceSha256: digest('int main(){}'), classifierSourceSha256: null },
    checker: { configured: true }, subtasks: [], cases: [physicalCase()],
  },
})
const captureFixture = () => ({
  job: { id: 'promotion', createdAt: new Date('2026-10-08') }, problemId: 101,
  graphHash: 'captured-graph', fencingToken: 3, judgeConfig: 'mode: acm',
  materializedPath: '.promotion/promotion', spec: { mode: 'acm', cases: [physicalCase()] },
  programs: { standardVersionId: 'standard', standardSourceSha256: digest('int main(){}'), validatorVersionId: 'validator', validatorSourceSha256: digest('int main(){}') },
})

function queryText(query: TemplateStringsArray | { sql: string }): string {
  return Array.isArray(query) ? query.join('?') : (query as { sql: string }).sql
}

function selectionSql(table: string) {
  const call = mocks.query.mock.calls.find(args => queryText(args[0]).includes(table))
  if (!call) throw new Error('没有执行领取查询')
  return queryText(call[0])
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.replicated = true; mocks.emptySelection = false
  mocks.query.mockImplementation(async (query: TemplateStringsArray | { sql: string }) => {
    const sql = queryText(query)
    if (mocks.emptySelection) return []
    if (sql.includes('"CandidateEvaluationRun"')) return [{ id: 'candidate-run' }]
    if (sql.includes('"QualityEvaluationJob"')) return [{ id: 'quality-job' }]
    return []
  })
  mocks.canRead.mockResolvedValue(true)
  mocks.tx.problemTestSetSlot.findUnique.mockResolvedValue(slotFixture())
  mocks.acquire.mockResolvedValue({ reader: { id: 'reader' }, slot: slotFixture() })
  mocks.tx.candidateEvaluationRun.findMany.mockResolvedValue([])
  mocks.tx.candidateEvaluationRun.count.mockResolvedValue(0)
  mocks.tx.problemDataGenerationJob.count.mockResolvedValue(0)
  mocks.tx.candidateEvaluationRun.findUnique.mockResolvedValue(runFixture())
  mocks.tx.candidateEvaluationRun.updateMany.mockResolvedValue({ count: 1 })
  mocks.tx.candidateEvaluationRun.aggregate.mockResolvedValue({ _sum: { executionCount: 0, cpuMilliseconds: 0 } })
  mocks.tx.testcaseCandidate.findUnique.mockResolvedValue(candidateFixture())
  mocks.loadSpec.mockResolvedValue({ mode: 'oi', subtasks: [{ id: 1, groups: [{ cases: [physicalCase()] }] }] })
  mocks.tx.wrongBehaviorCluster.findMany.mockResolvedValue([{ id: 'cluster', partition: 'evaluation', representativeSampleId: 'sample', subtaskIds: '[1]', weight: 1 }])
  mocks.tx.wrongSolutionSample.findMany.mockResolvedValue([{ id: 'sample', language: 'cpp17', submissionId: 1, sourceObjectId: null }])
  mocks.tx.submission.findUnique.mockResolvedValue({ code: 'int main(){}' })
  mocks.getBlob.mockResolvedValue(Buffer.from('data'))
  mocks.portable.mockImplementation(async config => ({ ...config, checker: { code: 'snapshot', language: 'cpp17' } }))
  mocks.tx.qualityEvaluationJob.findUnique.mockResolvedValue(qualityFixture())
  mocks.tx.qualityEvaluationJob.updateMany.mockResolvedValue({ count: 1 })
  mocks.tx.problemJudgeProgramVersion.findMany.mockResolvedValue(versionsFixture())
  mocks.capture.mockResolvedValue(captureFixture())
})

describe('Candidate 领取前数据局部性', () => {
  it('SQL 在领取候选前过滤当前 Evolving、READY、连接新鲜度和 Drain', async () => {
    mocks.emptySelection = true
    expect(await claimCandidateEvaluationRun('judge')).toBeNull()
    const sql = selectionSql('"CandidateEvaluationRun"')
    for (const fragment of ['EXISTS', 'slot."datasetManifestHash"', "slot.slot = 'EVOLVING'", "replica.status = 'READY'", 'replica."heartbeatAt"', 'node."lastSeenAt"', 'node.draining = false', 'node."allowEvolving"', 'FOR UPDATE OF run SKIP LOCKED']) expect(sql).toContain(fragment)
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(mocks.tx.candidateEvaluationRun.updateMany).not.toHaveBeenCalled()
  })
  it('SQL 选中后节点失去 READY，不获取 Reader、不改变基准或消耗预算/attempt', async () => {
    mocks.canRead.mockResolvedValue(false)
    expect(await claimCandidateEvaluationRun('judge')).toBeNull()
    expect(mocks.mutationLock).toHaveBeenCalled()
    expect(mocks.canRead).toHaveBeenCalledWith(expect.anything(), 'judge', 101, 'EVOLVING', manifestHash)
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(mocks.tx.testcaseCandidate.findUnique).not.toHaveBeenCalled()
    expect(mocks.tx.testcaseCandidate.update).not.toHaveBeenCalled()
    expect(mocks.tx.candidateEvaluationRun.aggregate).not.toHaveBeenCalled()
    expect(mocks.tx.candidateEvaluationRun.updateMany).not.toHaveBeenCalled()
    expect(mocks.reserve).not.toHaveBeenCalled(); expect(mocks.settle).not.toHaveBeenCalled()
  })
  it('Writer gate 已关闭时不创建 Reader', async () => {
    mocks.tx.problemTestSetSlot.findUnique.mockResolvedValue({ ...slotFixture(), writerGateClosed: true })
    expect(await claimCandidateEvaluationRun('judge')).toBeNull()
    expect(mocks.acquire).not.toHaveBeenCalled()
  })
  it('READY 后使用受保护槽配置，发送 hash/slot 和空 testdataPath，只增加一次 attempt', async () => {
    const task = await claimCandidateEvaluationRun('judge')
    expect(task).toMatchObject({ datasetManifestHash: manifestHash, datasetSlot: 'EVOLVING', testdataPath: '', candidateInputBase64: Buffer.from('data').toString('base64'), problemConfig: { checker: { code: 'snapshot' } } })
    expect(mocks.portable).toHaveBeenCalledWith({ mode: 'acm' }, '/canonical/101/slots/evolving')
    expect(mocks.tx.candidateEvaluationRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ attempts: { increment: 1 }, testSetReaderId: 'reader' }) }))
    expect(mocks.canRead.mock.invocationCallOrder[0]).toBeLessThan(mocks.acquire.mock.invocationCallOrder[0])
  })
  it('便携程序资产失败发生在 attempt 领取之前', async () => {
    mocks.portable.mockRejectedValue(new Error('JUDGE_ASSET_SNAPSHOT_INVALID'))
    await expect(claimCandidateEvaluationRun('judge')).rejects.toThrow('JUDGE_ASSET_SNAPSHOT_INVALID')
    expect(mocks.tx.candidateEvaluationRun.updateMany).not.toHaveBeenCalled()
  })
  it('v1 legacy 不要求 READY 或 hash，继续使用本地路径', async () => {
    mocks.replicated = false
    mocks.canRead.mockResolvedValue(false)
    mocks.portable.mockRejectedValue(new Error('远程资产工具不应在 legacy 模式执行'))
    mocks.acquire.mockResolvedValue({ reader: { id: 'reader' }, slot: { ...slotFixture(), datasetManifestHash: null } })
    const task = await claimCandidateEvaluationRun('judge')
    expect(task).toMatchObject({ testdataPath: '/canonical/101/slots/evolving', problemConfig: { mode: 'acm' } })
    expect(task).not.toHaveProperty('datasetManifestHash')
    expect(task).not.toHaveProperty('datasetSlot')
    expect(mocks.canRead).not.toHaveBeenCalled(); expect(mocks.portable).not.toHaveBeenCalled()
    expect(selectionSql('"CandidateEvaluationRun"')).not.toContain('ProblemTestSetReplica')
  })
})

describe('Quality 语义验证领取前数据局部性', () => {
  it('SQL 使用不可变输入 Manifest，普通槽还要匹配当前值，capture 不猜当前 hash', async () => {
    mocks.emptySelection = true
    expect(await claimQualityVerificationJob('judge')).toBeNull()
    const sql = selectionSql('"QualityEvaluationJob"')
    for (const fragment of ["job.\"inputSnapshot\"->'testSet'->>'datasetManifestHash'", "job.\"inputSnapshot\"->>'promotionJobId' IS NOT NULL", 'node.draining = false', 'node."allowStable"', 'node."allowEvolving"', 'FOR UPDATE OF job SKIP LOCKED']) expect(sql).toContain(fragment)
    expect(mocks.acquire).not.toHaveBeenCalled()
  })
  it('无 READY 不领取、不获取 Reader，不把数据等待写成 infra 错误', async () => {
    mocks.canRead.mockResolvedValue(false)
    expect(await claimQualityVerificationJob('judge')).toBeNull()
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(mocks.tx.qualityEvaluationJob.update).not.toHaveBeenCalled()
    expect(mocks.tx.qualityEvaluationJob.updateMany.mock.calls.some(([query]) => query.data.verificationAttempts)).toBe(false)
    expect(mocks.tx.problemJudgeProgramVersion.findMany).not.toHaveBeenCalled()
  })
  it('缺少固定 Manifest 或当前槽已变化时，不借用当前 hash', async () => {
    const job = qualityFixture(); job.inputSnapshot.testSet.datasetManifestHash = null
    mocks.tx.qualityEvaluationJob.findUnique.mockResolvedValue(job)
    expect(await claimQualityVerificationJob('judge')).toBeNull()
    expect(mocks.canRead).not.toHaveBeenCalled(); expect(mocks.acquire).not.toHaveBeenCalled()
    mocks.tx.qualityEvaluationJob.findUnique.mockResolvedValue(qualityFixture())
    mocks.tx.problemTestSetSlot.findUnique.mockResolvedValue({ ...slotFixture(), datasetManifestHash: 'b'.repeat(64) })
    expect(await claimQualityVerificationJob('judge')).toBeNull()
    expect(mocks.acquire).not.toHaveBeenCalled()
  })
  it('READY 正常槽携带固定身份并使用 portable 配置', async () => {
    expect(await claimQualityVerificationJob('judge')).toMatchObject({ datasetManifestHash: manifestHash, datasetSlot: 'EVOLVING', testdataPath: '', cases: [{ input: '1.in', output: '1.out' }] })
    expect(mocks.portable).toHaveBeenCalledWith({ mode: 'acm' }, '/canonical/101/slots/evolving')
    expect(mocks.canRead.mock.invocationCallOrder[0]).toBeLessThan(mocks.acquire.mock.invocationCallOrder[0])
  })
  it('promotion 使用旧捕获 hash 和目录，不获取当前 Reader；退休程序仍按捕获验证', async () => {
    const job = qualityFixture()
    job.inputSnapshot.promotionJobId = 'promotion'
    job.graphHash = 'captured-graph'
    Object.assign(job.inputSnapshot.testSet, { graphHash: 'captured-graph', fencingToken: 3, materializedPath: '.promotion/promotion', datasetManifestHash: capturedHash })
    mocks.tx.qualityEvaluationJob.findUnique.mockResolvedValue(job)
    mocks.tx.problemJudgeProgramVersion.findMany.mockResolvedValue(versionsFixture().map(version => ({ ...version, lifecycleStatus: 'retired' })))
    expect(await claimQualityVerificationJob('judge')).toMatchObject({ datasetManifestHash: capturedHash, datasetSlot: 'EVOLVING', testdataPath: '' })
    expect(mocks.canRead).toHaveBeenCalledWith(expect.anything(), 'judge', 101, 'EVOLVING', capturedHash)
    expect(mocks.tx.problemTestSetSlot.findUnique).not.toHaveBeenCalled()
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(mocks.portable).toHaveBeenCalledWith({ mode: 'acm' }, '/canonical/101/.promotion/promotion')
  })
  it('capture 校验失败保留原 not_ready 逻辑且不增加验证次数', async () => {
    const job = qualityFixture(); job.inputSnapshot.promotionJobId = 'promotion'
    mocks.tx.qualityEvaluationJob.findUnique.mockResolvedValue(job)
    expect(await claimQualityVerificationJob('judge')).toBeNull()
    expect(mocks.tx.qualityEvaluationJob.update).toHaveBeenCalledWith(expect.objectContaining({ data: { verificationStatus: 'complete', verificationReport: { outcome: 'not_ready', code: 'PROMOTION_CAPTURE_INVALID' } } }))
    expect(mocks.acquire).not.toHaveBeenCalled()
  })
  it('优先使用固定源码快照，不在派发时改读变化文件', async () => {
    const job = qualityFixture()
    job.inputSnapshot.testSet.portableJudgeConfig = { mode: 'acm', checker: { code: 'pinned-source', language: 'cpp17' } }
    mocks.tx.qualityEvaluationJob.findUnique.mockResolvedValue(job)
    await claimQualityVerificationJob('judge')
    expect(mocks.portable).toHaveBeenCalledWith(job.inputSnapshot.testSet.portableJudgeConfig, '/canonical/101/slots/evolving')
  })
  it('legacy 模式保留原路径，不要求复制能力', async () => {
    mocks.replicated = false
    mocks.canRead.mockResolvedValue(false)
    mocks.portable.mockRejectedValue(new Error('远程资产工具不应在 legacy 模式执行'))
    const job = qualityFixture(); job.inputSnapshot.testSet.datasetManifestHash = undefined
    mocks.tx.qualityEvaluationJob.findUnique.mockResolvedValue(job)
    const task = await claimQualityVerificationJob('judge')
    expect(task).toMatchObject({ testdataPath: '/canonical/101/slots/evolving', problemConfig: { mode: 'acm' } })
    expect(task).not.toHaveProperty('datasetManifestHash')
    expect(task).not.toHaveProperty('datasetSlot')
    expect(mocks.canRead).not.toHaveBeenCalled(); expect(mocks.portable).not.toHaveBeenCalled()
    expect(selectionSql('"QualityEvaluationJob"')).not.toContain('ProblemTestSetReplica')
  })
  it('同机 legacy promotion 无 Manifest 仍使用捕获目录，不改读当前槽', async () => {
    mocks.replicated = false
    const job = qualityFixture(); job.inputSnapshot.promotionJobId = 'promotion'; job.graphHash = 'captured-graph'
    Object.assign(job.inputSnapshot.testSet, { graphHash: 'captured-graph', fencingToken: 3, materializedPath: '.promotion/promotion', datasetManifestHash: undefined })
    mocks.tx.qualityEvaluationJob.findUnique.mockResolvedValue(job)
    expect(await claimQualityVerificationJob('judge')).toMatchObject({ testdataPath: '/canonical/101/.promotion/promotion', problemConfig: { mode: 'acm' } })
    expect(mocks.tx.problemTestSetSlot.findUnique).not.toHaveBeenCalled()
    expect(mocks.canRead).not.toHaveBeenCalled(); expect(mocks.portable).not.toHaveBeenCalled()
    expect(mocks.acquire).not.toHaveBeenCalled()
  })
  it('并发领取 CAS 失败释放已取得 Reader，不泄漏屏障', async () => {
    mocks.tx.qualityEvaluationJob.updateMany.mockResolvedValue({ count: 0 })
    expect(await claimQualityVerificationJob('judge')).toBeNull()
    expect(mocks.release).toHaveBeenCalledWith(expect.anything(), 'reader')
  })
})

describe('Quality 捕获清单固化', () => {
  beforeEach(() => {
    mocks.tx.wrongCorpusRevision.findFirst.mockResolvedValue({ id: 'corpus', revisionNumber: 1, corpusHash: 'corpus-hash', sampleCount: 0 })
    for (const model of [mocks.tx.problemTestSetSlotCase, mocks.tx.problemTestSetSlotGroupCase, mocks.tx.problemTestSetSlotSubtask, mocks.tx.problemTestSetSlotGroup, mocks.tx.problemTestSetSlotDependency, mocks.tx.wrongBehaviorCluster, mocks.tx.problemFeatureDefinition, mocks.tx.testcaseCandidate, mocks.tx.submission, mocks.tx.testSetQualityIncident, mocks.tx.problemSolutionProfile]) model.findMany.mockResolvedValue([])
    mocks.tx.problemJudgeProgram.findMany.mockResolvedValue([])
    mocks.tx.judgeRun.count.mockResolvedValue(0); mocks.tx.problemHackAttempt.count.mockResolvedValue(0)
    mocks.tx.testdataObject.findMany.mockResolvedValue([])
    mocks.tx.testSetQualitySnapshot.findFirst.mockResolvedValue(null)
    mocks.tx.qualityEvaluationJob.findUnique.mockResolvedValue(null)
    mocks.tx.qualityEvaluationJob.create.mockResolvedValue({ id: 'new-job', status: 'QUEUED' })
    const manifest = { manifestHash: capturedHash, problemId: 101, slot: 'EVOLVING' }
    mocks.buildManifest.mockResolvedValue(manifest)
  })
  it('新 promotion 快照由捕获 spec 生成并保存 Manifest，不覆盖 schema 或已有输入', async () => {
    expect(await enqueueQualityEvaluationForSlot({ problemId: 101, createdBy: 101, promotionJobId: 'promotion' })).toMatchObject({ queued: true, jobId: 'new-job' })
    expect(mocks.buildManifest).toHaveBeenCalledWith(101, 'EVOLVING', captureFixture().spec, digest('mode: acm'), 'captured-graph')
    expect(mocks.persistManifest).toHaveBeenCalledWith({ manifestHash: capturedHash, problemId: 101, slot: 'EVOLVING' })
    const snapshot = mocks.tx.qualityEvaluationJob.create.mock.calls[0][0].data.inputSnapshot
    expect(snapshot.testSet).toMatchObject({ datasetManifestHash: capturedHash, graphHash: 'captured-graph', fencingToken: 3, materializedPath: '.promotion/promotion', portableJudgeConfig: { checker: { code: 'snapshot' } } })
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(mocks.portable).toHaveBeenCalledWith({ mode: 'acm' }, '/canonical/101/.promotion/promotion')
  })
  it('legacy 捕获沿用原路径和校验，不引入复制清单或源码资产要求', async () => {
    mocks.replicated = false
    expect(await enqueueQualityEvaluationForSlot({ problemId: 101, createdBy: 101, promotionJobId: 'promotion' })).toMatchObject({ queued: true })
    expect(mocks.buildManifest).not.toHaveBeenCalled()
    expect(mocks.persistManifest).not.toHaveBeenCalled()
    expect(mocks.portable).not.toHaveBeenCalled()
    const testSet = mocks.tx.qualityEvaluationJob.create.mock.calls[0][0].data.inputSnapshot.testSet
    expect(testSet).not.toHaveProperty('datasetManifestHash')
    expect(testSet).not.toHaveProperty('portableJudgeConfig')
    expect(Object.keys(testSet)).toEqual(['slot', 'mode', 'updatedAt', 'graphHash', 'judgeConfigHash', 'judgeConfig', 'materializedPath', 'fencingToken'])
  })
  it('同机 legacy 普通槽不把新增列写入固定输入，保留原输入结构和幂等性', async () => {
    mocks.replicated = false
    expect(await enqueueQualityEvaluationForSlot({ problemId: 101, createdBy: 101, slot: 'EVOLVING' })).toMatchObject({ queued: true })
    const testSet = mocks.tx.qualityEvaluationJob.create.mock.calls[0][0].data.inputSnapshot.testSet
    expect(testSet).not.toHaveProperty('datasetManifestHash')
    expect(testSet).not.toHaveProperty('portableJudgeConfig')
    expect(mocks.portable).not.toHaveBeenCalled(); expect(mocks.buildManifest).not.toHaveBeenCalled()
    expect(mocks.persistManifest).not.toHaveBeenCalled()
    expect(mocks.releaseSnapshot).toHaveBeenCalledWith('reader')
  })
})
