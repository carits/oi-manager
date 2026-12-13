import { describe, expect, it, vi } from 'vitest'
import { ContributionContracts, DataContributionWorkAcceptBodySchema, DataContributionWorkCreateBodySchema } from '@oi-manager/contracts'
import { prisma } from '../src/prisma'
import { candidateDataContributionSource, dataContributionScore, dataDifficultyMultiplier, createDataContributionWork, acceptDataContributionWork } from '../src/modules/contribution/application/data-contribution-v2.service'

vi.mock('../src/modules/problem/problem.judge-readiness.service', () => ({ getSlotJudgeReadiness: vi.fn(async () => ({ ready: true })) }))

describe('data contribution v2 policy', () => {
  it('uses confirmed difficulty bands and a neutral multiplier for drafts or unknown levels', () => {
    expect(dataDifficultyMultiplier('PENDING', 'D14')).toMatchObject({ numerator: 1, denominator: 1 })
    expect(dataDifficultyMultiplier('CONFIRMED', 'D4')).toMatchObject({ numerator: 1, denominator: 1 })
    expect(dataDifficultyMultiplier('CONFIRMED', 'D5')).toMatchObject({ numerator: 5, denominator: 4 })
    expect(dataDifficultyMultiplier('CONFIRMED', 'D9')).toMatchObject({ numerator: 3, denominator: 2 })
    expect(dataDifficultyMultiplier('CONFIRMED', 'D12')).toMatchObject({ numerator: 2, denominator: 1 })
    expect(dataDifficultyMultiplier('CONFIRMED', 'D15')).toMatchObject({ numerator: 1, denominator: 1 })
  })

  it('applies base, enhanced and hack values deterministically (1 / 2 / 2)', () => {
    const d = dataDifficultyMultiplier('CONFIRMED', 'D9')
    expect(dataContributionScore('BASE', d)).toBe(6)
    expect(dataContributionScore('ENHANCED', d)).toBe(12)
    expect(dataContributionScore('HACK', d)).toBe(12)
  })

  it('maps promoted candidate sources to the V2 contribution kinds', () => {
    expect(candidateDataContributionSource('direct_data')).toBe('CANDIDATE')
    expect(candidateDataContributionSource('generator')).toBe('GENERATOR')
    expect(candidateDataContributionSource('hack')).toBe('HACK')
    expect(candidateDataContributionSource('admin_import')).toBe('ADMIN_IMPORT')
  })

  it('requires immutable input/output digests and an explicit source', () => {
    const valid = { problemId: 1, inputSha256: 'a'.repeat(64), outputSha256: 'b'.repeat(64), sourceKind: 'UPLOAD', sourceRef: 'batch-1' }
    expect(DataContributionWorkCreateBodySchema.parse(valid)).toMatchObject(valid)
    expect(DataContributionWorkCreateBodySchema.safeParse({ ...valid, inputSha256: 'not-a-digest' }).success).toBe(false)
    expect(DataContributionWorkCreateBodySchema.safeParse({ ...valid, sourceKind: 'UNKNOWN' }).success).toBe(false)
  })

  it('只接收工作编号，拒绝客户端伪造就绪与通过结论', () => {
    expect(DataContributionWorkAcceptBodySchema.parse({})).toEqual({})
    expect(DataContributionWorkAcceptBodySchema.safeParse({ graphHash: 'c'.repeat(64), fencingToken: 3, judgeReady: true }).success).toBe(false)
    expect(ContributionContracts.dataWorkEvaluation.body.safeParse({ verificationVerdict: 'PASSED' }).success).toBe(false)
  })

  it('keeps the task API constrained to the supported contribution kinds', () => {
    expect(ContributionContracts.tasks.query.parse({ page: '1', pageSize: '20' })).toMatchObject({ page: 1, pageSize: 20 })
    expect(ContributionContracts.dataWorkCreate.body.parse({ problemId: 1, inputSha256: 'a'.repeat(64), outputSha256: 'b'.repeat(64), sourceKind: 'ADMIN_IMPORT', sourceRef: 'ops' })).toBeTruthy()
  })
})


vi.mock('../src/modules/problem/problem.judge-readiness.service', () => ({ getSlotJudgeReadiness: vi.fn(async () => ({ ready: true })) }))

describe('data contribution v2 PostgreSQL facts', () => {
  it('deduplicates an accepted input and records a stable-evidence event without Carits', async () => {
    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2)}`
    const inputSha256 = 'd'.repeat(64)
    const outputSha256 = 'e'.repeat(64)
    const graphHash = 'f'.repeat(64)
    const user = await prisma.user.create({ data: { username: `v2_${suffix}`, passwordHash: 'test', role: 'user', status: 'active' } })
    const problem = await prisma.problem.create({ data: {
      platform: 'carits', problemId: `v2_${suffix}`, title: 'V2 policy test', ownerId: user.id,
      status: 'draft', visibility: 'private', libraryScope: 'platform', libraryKey: 'platform', problemType: 'default',
    } })
    await prisma.problemTestSetSlot.create({ data: {
      problemId: problem.id, slot: 'STABLE', mode: 'acm', source: 'test', judgeConfig: '{}', judgeConfigHash: '1'.repeat(64),
      graphHash, materializedPath: `/tmp/v2-${suffix}`, fencingToken: 1, writerGateClosed: false,
    } })
    const operation = await prisma.testdataOperation.create({ data: { problemId: problem.id, kind: 'IMPORT', state: 'SUCCEEDED', actorUserId: String(user.id), requestHash: suffix, source: 'test', metadata: { source: 'official', files: [{ filename: '1.in', sha256: inputSha256 }, { filename: '1.out', sha256: outputSha256 }] } } })
    const inputObject = await prisma.testdataObject.create({ data: { problemId: problem.id, sha256: inputSha256, size: 1, storageKey: 'objects/' + inputSha256 } })
    const outputObject = await prisma.testdataObject.create({ data: { problemId: problem.id, sha256: outputSha256, size: 1, storageKey: 'objects/' + outputSha256 } })
    await prisma.problemTestSetSlotCase.create({ data: { id: suffix, problemId: problem.id, slot: 'STABLE', inputObjectId: inputObject.id, outputObjectId: outputObject.id, inputName: '1.in', outputName: '1.out', orderIndex: 0 } })
    try {
      const first = await prisma.$transaction(tx => createDataContributionWork(tx, {
        problemId: problem.id, inputSha256, outputSha256, contributorUserId: user.id,
        sourceKind: 'UPLOAD', sourceRef: operation.id,
      }))
      const accepted = await prisma.$transaction(tx => acceptDataContributionWork(tx, first.work.id))
      const duplicate = await prisma.$transaction(tx => createDataContributionWork(tx, {
        problemId: problem.id, inputSha256, outputSha256, contributorUserId: user.id,
        sourceKind: 'UPLOAD', sourceRef: `duplicate-${suffix}`,
      }))
      expect(accepted.status).toBe('ACCEPTED')
      expect(duplicate.duplicateOf).toBe(first.work.id)
      const event = await prisma.contributionEvent.findFirst({ where: { sourceType: 'data_contribution_work', sourceId: first.work.id } })
      expect(event).toMatchObject({ score: 4, status: 'accepted' })
      expect((event?.evidence as Record<string, unknown>).rewardCarits).toBe('0')
    } finally {
      await prisma.contributionEvent.deleteMany({ where: { actorUserId: user.id } })
      await prisma.dataContributionWork.deleteMany({ where: { problemId: problem.id } })
      await prisma.dataContributionFillState.deleteMany({ where: { problemId: problem.id } })
      await prisma.problemTestSetSlot.deleteMany({ where: { problemId: problem.id } })
      await prisma.problem.delete({ where: { id: problem.id } })
      await prisma.user.delete({ where: { id: user.id } })
    }
  })
})
