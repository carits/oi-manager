import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { hashQualityEvidence } from '../src/modules/problem/problem.quality-hash'
import {
  TestSetSlotBusyError,
  acquireTestSetReader,
  captureEvolvingForPromotion,
  ensureInitialTestSetSlots,
  expireTestSetReaders,
  getTestSetSlotState,
  loadTestSetSlotSpec,
  promoteCapturedEvolving,
  promoteCapturedEvolvingFromQuality,
  reconcilePromotionWriters,
  recoverInterruptedTestSetWriters,
  releaseTestSetReader,
  replaceTestSetSlot,
  resolveConfigSpec,
  testSetSlotAbsolutePath,
  transitionJudgeMode,
} from '../src/modules/problem/problem.testset-slot.service'
import { createTestUser } from './helpers/testUser'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { generateTokenFromUser } from './helpers/testToken'
import { isolatedTestTarget } from './helpers/test-database-safety'
const app = createTestApp()
import {
  ContestRejudgeBarrierError,
  ensureContestRejudgeBarrierTx,
} from '../src/modules/contest/contest-command.service'

const root = isolatedTestTarget(process.env, path.resolve(__dirname, '..')).storage.TESTDATA_DIR
const createdDirectories: string[] = []
let fixtureProblemId = 1200000

async function fixture(dataContributionEnabled = true) {
  const owner = await createTestUser({ accountRole: 'platform_admin' })
  const problemId = ++fixtureProblemId
  const directory = path.join(root, String(problemId))
  createdDirectories.push(directory)
  await fs.promises.mkdir(directory, { recursive: true })
  await Promise.all([
    fs.promises.writeFile(path.join(directory, '1.in'), '1 2\n'),
    fs.promises.writeFile(path.join(directory, '1.out'), '3\n'),
    fs.promises.writeFile(path.join(directory, '1.ans'), '3\n'),
    fs.promises.writeFile(path.join(directory, 'checker.cpp'), '// checker\nint main(){}\n'),
  ])
  const config = ['mode: acm', 'checker_type: testlib', 'checker: checker.cpp', 'cases:', '  - input: 1.in', '    output: 1.out', ''].join('\n')
  const problem = await prisma.problem.create({ data: {
    id: problemId, platform: 'carits', problemId: `SLOT-${crypto.randomUUID()}`, title: 'Slot fixture',
    ownerType: 'platform_admin', ownerId: owner.user.id, libraryScope: 'platform', libraryKey: 'platform',
    visibility: 'public', status: 'published', judgeConfig: config, dataContributionEnabled,
  } })
  for (const filename of ['1.in', '1.out', '1.ans']) {
    const content = await fs.promises.readFile(path.join(directory, filename))
    await prisma.testdataFile.create({ data: {
      problemId, filename, size: content.length,
      md5: crypto.createHash('md5').update(content).digest('hex'), sha256: crypto.createHash('sha256').update(content).digest('hex'),
    } })
  }
  await prisma.problemChecker.create({ data: {
    id: crypto.randomUUID(), problemId, fileName: 'checker.cpp',
    fileSize: (await fs.promises.stat(path.join(directory, 'checker.cpp'))).size,
    fileUrl: `/api/problems/${problemId}/checker/checker.cpp/download`, language: 'cpp',
  } })
  await ensureInitialTestSetSlots(problemId, owner.user.id)
  return { owner, problem, directory, config }
}

afterEach(async () => {
  for (const directory of createdDirectories.splice(0)) {
    if (path.dirname(directory) !== root || !/^[1-9]\d*$/.test(path.basename(directory))) throw new Error('测试槽夹具清理路径越界')
    const [realRoot, realDirectory] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(directory)])
    if (realDirectory !== path.join(realRoot, path.basename(directory)) || (await fs.promises.lstat(directory)).isSymbolicLink()) throw new Error('测试槽夹具不可经符号链接清理')
    await fs.promises.rm(directory, { recursive: true, force: true })
  }
})

describe('Stable/Evolving current TestSet slots', () => {
  it('reports the durable queued operation and applies limits only after the Reader releases', async () => {
    const { owner, problem } = await fixture(false)
    const client = createAuthenticatedRequest(app, generateTokenFromUser(owner.user))
    const before = (await client.get(`/api/problems/${problem.id}/judge-config`)).body.data
    const reader = await acquireTestSetReader({ problemId: problem.id, slot: 'STABLE', ownerType: 'CONTEST_PROBLEM', ownerId: crypto.randomUUID() })
    const response = await client.put(`/api/problems/${problem.id}/judge-config`).send({
      problemType: 'default', timeLimit: 2300, memoryLimit: 192, config: { mode: 'acm', checker_type: 'default' },
      expectedUpdatedAt: before.updatedAt, expectedFencingToken: before.expectedFencingToken,
    })
    expect(response.status).toBe(200)
    expect(response.body.data.mutation).toMatchObject({ status: 'queued', operationId: expect.any(String) })
    const writerId = response.body.data.mutation.operationId
    const queued = await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })
    expect(queued.timeLimit).toBe(problem.timeLimit)
    expect(queued.memoryLimit).toBe(problem.memoryLimit)
    const writerRead = await client.get(`/api/problems/${problem.id}/test-set-writers/${writerId}`)
    expect(writerRead.status).toBe(200)
    expect(writerRead.body.data.status).toBe('DRAINING')
    expect(writerRead.body.data).not.toHaveProperty('stagingPath')
    expect(writerRead.body.data).not.toHaveProperty('requestedBy')
    const retry = await client.put(`/api/problems/${problem.id}/judge-config`).send({
      problemType: 'default', timeLimit: 2300, memoryLimit: 192, config: { mode: 'acm', checker_type: 'default' },
      expectedUpdatedAt: before.updatedAt, expectedFencingToken: before.expectedFencingToken,
    })
    expect(retry.body.data.mutation.operationId).toBe(writerId)
    await releaseTestSetReader(reader.reader.id)
    const after = await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })
    expect(after).toMatchObject({ timeLimit: 2300, memoryLimit: 192 })
    expect(after.judgeConfig).toContain('time: 2300ms')
    expect(after.judgeConfig).toContain('memory: 192MB')
    expect((await client.get(`/api/problems/${problem.id}/test-set-writers/${writerId}`)).body.data.status).toBe('SUCCEEDED')
  })

  it('rejects missing/stale configuration baselines and content writes that bypass applied limits', async () => {
    const { owner, problem } = await fixture(false)
    const client = createAuthenticatedRequest(app, generateTokenFromUser(owner.user))
    const missing = await client.put(`/api/problems/${problem.id}/judge-config`).send({ config: { mode: 'acm' } })
    expect(missing.status).toBe(428)
    const stale = await client.put(`/api/problems/${problem.id}/judge-config`).send({ config: { mode: 'acm' }, expectedFencingToken: 999 })
    expect(stale.status).toBe(409)
    const before = await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })
    const bypass = await client.put(`/api/problems/${problem.id}`).send({ timeLimit: 9999, expectedUpdatedAt: before.updatedAt.toISOString() })
    expect(bypass.status).toBe(409)
    expect(bypass.body.code).toBe('JUDGE_SETTINGS_WRITE_REQUIRED')
    expect((await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).timeLimit).toBe(before.timeLimit)
    expect((await client.put(`/api/problems/${problem.id}`).send({ title: '内容独立保存', timeLimit: before.timeLimit, expectedUpdatedAt: before.updatedAt.toISOString() })).status).toBe(200)
  })

  it('rejects a promotion or Writer referenced through a different manageable problem', async () => {
    const first = await fixture(true)
    const second = await fixture(false)
    const client = createAuthenticatedRequest(app, generateTokenFromUser(first.owner.user))
    const capture = await captureEvolvingForPromotion({ problemId: first.problem.id, requestedBy: first.owner.user.id })
    const complete = await client.post(`/api/problems/${second.problem.id}/test-set-promotion-jobs/${capture.jobId}/complete`).send({ qualitySnapshotId: crypto.randomUUID() })
    const listed = await client.get(`/api/problems/${first.problem.id}/test-set-promotion-jobs`)
    expect(listed.status).toBe(200)
    expect(listed.body.data.jobs[0].id).toBe(String(capture.jobId))
    const selected = await client.get(`/api/problems/${first.problem.id}/test-set-promotion-jobs/${capture.jobId}`)
    expect(complete.status).toBe(404)
    expect(complete.body.code).toBe('PROMOTION_NOT_FOUND')
    expect((await prisma.problemTestSetPromotionJob.findUniqueOrThrow({ where: { id: Number(capture.jobId) } })).status).toBe('captured')
    const writer = await prisma.problemTestSetWriter.findFirstOrThrow({ where: { problemId: first.problem.id } })
    expect((await client.get(`/api/problems/${second.problem.id}/test-set-writers/${writer.id}`)).status).toBe(404)
    expect((await client.get(`/api/problems/${first.problem.id}/test-set-writers/${writer.id}`)).status).toBe(200)
  })

  it('rejects quality evidence with a different captured fence, config, programs or graph', async () => {
    const { owner, problem } = await fixture(true)
    const capture = await captureEvolvingForPromotion({ problemId: problem.id, requestedBy: owner.user.id })
    const evolving = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'EVOLVING' } } })
    const configHash = crypto.createHash('sha256').update(evolving.judgeConfig).digest('hex')
    const corpus = await prisma.wrongCorpusRevision.create({ data: { problemId: String(problem.id), revisionNumber: 1, status: 'active' } })
    const programs = { standardVersionId: null, standardSourceSha256: null, validatorVersionId: null, validatorSourceSha256: null, classifierVersionId: null, classifierSourceSha256: null }
    const before = await prisma.problemTestSetWriter.count({ where: { problemId: problem.id, sourceType: 'promotion' } })
    const bytes = await fs.promises.readFile(path.join(testSetSlotAbsolutePath(problem.id, evolving), 'checker.cpp'))
    const asset = { fileName: 'checker.cpp', sha256: crypto.createHash('sha256').update(bytes).digest('hex'), size: bytes.length }
    const checkerHash = hashQualityEvidence({ kind: 'testlib', config: 'checker.cpp', asset })
    const reader = await acquireTestSetReader({ problemId: problem.id, slot: 'STABLE', ownerType: 'CONTEST_PROBLEM', ownerId: crypto.randomUUID() })
    for (const mismatch of ['fence', 'config', 'program', 'graph', 'verification', 'checker', 'valid']) {
      const inputHash = crypto.randomUUID()
      const evaluation = await prisma.qualityEvaluationJob.create({ data: {
        problemId: problem.id, slot: 'EVOLVING', graphHash: capture.graphHash, corpusRevisionId: corpus.id,
        qualityRuleVersion: 'test', ruleConfig: {}, inputHash, featureSchemaHash: 'test', solutionProfileSchemaHash: 'test', checkerHash,
        judgeConfigHash: mismatch === 'config' ? 'different-config' : configHash, status: 'SUCCEEDED', verificationStatus: mismatch === 'verification' ? 'pending' : 'complete', ...(mismatch === 'verification' ? {} : { verificationReport: { outcome: 'passed' } }), createdBy: owner.user.id,
        inputSnapshot: { problemId: problem.id, promotionJobId: Number(capture.jobId), testSet: { slot: 'EVOLVING', graphHash: capture.graphHash, fencingToken: capture.fencingToken + (mismatch === 'fence' ? 1 : 0), judgeConfigHash: configHash }, programs: { ...programs, ...(mismatch === 'program' ? { standardVersionId: 'another-version' } : {}) }, ...(mismatch === 'checker' ? {} : { checker: { kind: 'testlib', hash: checkerHash, asset } }) },
      } })
      const certificate = await prisma.testSetQualitySnapshot.create({ data: {
        problemId: problem.id, slot: 'EVOLVING', graphHash: mismatch === 'graph' ? 'another-graph' : capture.graphHash, corpusRevisionId: corpus.id, evaluationJobId: evaluation.id, qualityRuleVersion: 'test', inputHash,
        correctnessScore: 30, discriminationScore: 25, coverageScore: 15, diversityScore: 10, subtaskQualityScore: 10, stabilityScore: 10, overallScore: 100, confidenceScore: 100, confidenceLevel: 'HIGH', maturityLevel: 'VALIDATED', qualityStatus: 'READY',
        evidence: { gates: { validatorReady: true, standardReady: true, checkerReady: true, acceptedReplayPassed: true } },
      } })
      const args = { problemId: problem.id, jobId: capture.jobId, qualitySnapshotId: String(certificate.id), requestedBy: owner.user.id }
      if (mismatch === 'valid') {
        const writer = await promoteCapturedEvolvingFromQuality(args)
        expect(writer.status).toBe('DRAINING')
        expect((await promoteCapturedEvolvingFromQuality(args)).id).toBe(writer.id)
        expect(await prisma.problemTestSetWriter.count({ where: { problemId: problem.id, sourceType: 'promotion' } })).toBe(before + 1)
      } else {
        await expect(promoteCapturedEvolvingFromQuality(args)).rejects.toThrow()
        expect((await prisma.problemTestSetPromotionJob.findUniqueOrThrow({ where: { id: Number(capture.jobId) } })).status).toBe('captured')
        expect(await prisma.problemTestSetWriter.count({ where: { problemId: problem.id, sourceType: 'promotion' } })).toBe(before)
      }
    }
    await releaseTestSetReader(reader.reader.id)
  })

  it('keeps at most one Stable and one Evolving slot and no history identity', async () => {
    const { problem } = await fixture(true)
    const slots = await getTestSetSlotState(problem.id)
    expect(slots.map(item => item.slot)).toEqual(['STABLE', 'EVOLVING'])
    expect(new Set(slots.map(item => `${item.problemId}:${item.slot}`)).size).toBe(2)
    expect(slots.every(item => !('revisionId' in item))).toBe(true)
    for (const slot of await prisma.problemTestSetSlot.findMany({ where: { problemId: problem.id } })) {
      expect(fs.existsSync(testSetSlotAbsolutePath(problem.id, slot))).toBe(true)
    }
  })


  it('keeps the Stable compatibility config unchanged when Evolving advances', async () => {
    const { problem, config, owner } = await fixture(true)
    const stableConfig = (await prisma.problem.findUniqueOrThrow({
      where: { id: problem.id },
      select: { judgeConfig: true },
    })).judgeConfig
    const evolving = await prisma.problemTestSetSlot.findUniqueOrThrow({
      where: { problemId_slot: { problemId: problem.id, slot: 'EVOLVING' } },
    })
    const spec = (await loadTestSetSlotSpec(problem.id, 'EVOLVING'))!
    spec.cases![0].time = '2s'
    await replaceTestSetSlot({
      problemId: problem.id, slot: 'EVOLVING', source: 'contribution', sourceId: crypto.randomUUID(),
      requestedBy: owner.user.id, baseConfigText: config, spec, expectedFencingToken: evolving.fencingToken,
    })
    expect((await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).judgeConfig).toBe(stableConfig)
    expect((await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'EVOLVING' } } })).judgeConfig).not.toBe(stableConfig)
  })
  it('closes the reader gate before waiting and keeps Stable/Evolving independent', async () => {
    const { problem, config } = await fixture(true)
    const stable = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } } })
    const reader = await acquireTestSetReader({ problemId: problem.id, slot: 'STABLE', ownerType: 'CONTEST_PROBLEM', ownerId: crypto.randomUUID() })
    const spec = await loadTestSetSlotSpec(problem.id, 'STABLE')
    const writer = await replaceTestSetSlot({
      problemId: problem.id, slot: 'STABLE', source: 'admin_edit', sourceId: crypto.randomUUID(),
      baseConfigText: config, spec: spec!, expectedFencingToken: stable.fencingToken,
    })
    expect(writer.status).toBe('DRAINING')
    await expect(acquireTestSetReader({ problemId: problem.id, slot: 'STABLE', ownerType: 'JUDGE_RUN', ownerId: crypto.randomUUID() })).rejects.toBeInstanceOf(TestSetSlotBusyError)
    const evolvingReader = await acquireTestSetReader({ problemId: problem.id, slot: 'EVOLVING', ownerType: 'JUDGE_RUN', ownerId: crypto.randomUUID() })
    await releaseTestSetReader(evolvingReader.reader.id)
    await releaseTestSetReader(reader.reader.id)
    expect((await prisma.problemTestSetWriter.findUniqueOrThrow({ where: { id: writer.id } })).status).toBe('SUCCEEDED')
    expect((await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } } })).fencingToken).toBe(stable.fencingToken + 1)
  })

  it('expires abandoned readers and lets the queued writer finish', async () => {
    const { problem, config } = await fixture(false)
    const slot = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } } })
    await acquireTestSetReader({ problemId: problem.id, slot: 'STABLE', ownerType: 'DATA_EXPORT', ownerId: crypto.randomUUID(), expiresAt: new Date(Date.now() - 1_000) })
    const writer = await replaceTestSetSlot({ problemId: problem.id, slot: 'STABLE', source: 'admin_edit', sourceId: crypto.randomUUID(), baseConfigText: config, spec: (await loadTestSetSlotSpec(problem.id, 'STABLE'))!, expectedFencingToken: slot.fencingToken })
    expect(writer.status).toBe('DRAINING')
    expect(await expireTestSetReaders()).toEqual({ expired: 1 })
    expect((await prisma.problemTestSetWriter.findUniqueOrThrow({ where: { id: writer.id } })).status).toBe('SUCCEEDED')
  })

  it('recovers an interrupted applying writer without opening the reader gate', async () => {
    const { problem, config } = await fixture(false)
    const slot = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } } })
    const reader = await acquireTestSetReader({ problemId: problem.id, slot: 'STABLE', ownerType: 'CONTEST_PROBLEM', ownerId: crypto.randomUUID() })
    const writer = await replaceTestSetSlot({ problemId: problem.id, slot: 'STABLE', source: 'admin_edit', sourceId: crypto.randomUUID(), baseConfigText: config, spec: (await loadTestSetSlotSpec(problem.id, 'STABLE'))!, expectedFencingToken: slot.fencingToken })
    await prisma.problemTestSetWriter.update({ where: { id: writer.id }, data: { status: 'APPLYING', startedAt: new Date(Date.now() - 5 * 60_000), applyOperationId: crypto.randomUUID(), applyLeaseExpiresAt: new Date(Date.now() - 1_000) } })
    expect(await recoverInterruptedTestSetWriters()).toEqual({ scanned: 1, recovered: 1, failed: 0 })
    expect((await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } } })).writerGateClosed).toBe(true)
    await releaseTestSetReader(reader.reader.id)
    expect((await prisma.problemTestSetWriter.findUniqueOrThrow({ where: { id: writer.id } })).status).toBe('SUCCEEDED')
  })

  it('promotes the captured Evolving snapshot, not a later Evolving replacement', async () => {
    const { problem, config, owner } = await fixture(true)
    const stableReader = await acquireTestSetReader({ problemId: problem.id, slot: 'STABLE', ownerType: 'CONTEST_PROBLEM', ownerId: crypto.randomUUID() })
    const captured = await captureEvolvingForPromotion({ problemId: problem.id, requestedBy: owner.user.id })
    const evolving = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'EVOLVING' } } })
    const later = (await loadTestSetSlotSpec(problem.id, 'EVOLVING'))!
    later.cases![0].time = '2s'
    await replaceTestSetSlot({ problemId: problem.id, slot: 'EVOLVING', source: 'contribution', sourceId: crypto.randomUUID(), requestedBy: owner.user.id, baseConfigText: config, spec: later, expectedFencingToken: evolving.fencingToken })
    const laterEvolving = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'EVOLVING' } } })
    expect(laterEvolving.graphHash).not.toBe(captured.graphHash)

    await expect(promoteCapturedEvolving({ jobId: captured.jobId, validationReport: { outcome: 'failed' }, validatorPassed: false, standardPassed: true, acceptedReplayPassed: true })).rejects.toThrow('未全部通过')
    const writer = await promoteCapturedEvolving({ jobId: captured.jobId, validationReport: { outcome: 'passed' }, validatorPassed: true, standardPassed: true, acceptedReplayPassed: true, requestedBy: owner.user.id })
    expect(writer.status).toBe('DRAINING')
    await releaseTestSetReader(stableReader.reader.id)
    await reconcilePromotionWriters()
    const [stable, job] = await Promise.all([
      prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } } }),
      prisma.problemTestSetPromotionJob.findUniqueOrThrow({ where: { id: Number(captured.jobId) } }),
    ])
    expect(stable.graphHash).toBe(captured.graphHash)
    expect(stable.graphHash).not.toBe(laterEvolving.graphHash)
    expect(job.status).toBe('succeeded')
  })

  it('re-establishes a Contest barrier only while the captured Stable slot is unchanged', async () => {
    const { problem, config } = await fixture(false)
    const stable = await prisma.problemTestSetSlot.findUniqueOrThrow({
      where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } },
    })
    const contest = await prisma.contest.create({
      data: {
        title: 'Stable barrier fixture',
        contestDate: new Date(),
        status: 'finished',
      },
    })
    const contestProblem = await prisma.contestProblem.create({
      data: {
        contestId: contest.id,
        canonicalProblemId: problem.id,
        testSetSlot: 'STABLE',
        testSetGraphHash: stable.graphHash,
        testSetJudgeConfigHash: stable.judgeConfigHash,
        testSetFencingToken: stable.fencingToken,
        orderIndex: 0,
      },
    })

    await prisma.$transaction(tx => ensureContestRejudgeBarrierTx(tx, contest.id))
    const held = await prisma.contestProblem.findUniqueOrThrow({ where: { id: contestProblem.id } })
    expect(held.testSetReaderId).toBeTruthy()
    expect((await prisma.problemTestSetSlot.findUniqueOrThrow({
      where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } },
    })).activeReaderCount).toBe(1)

    await releaseTestSetReader(held.testSetReaderId!)
    await prisma.contestProblem.update({
      where: { id: contestProblem.id },
      data: { testSetReaderId: null },
    })
    await replaceTestSetSlot({
      problemId: problem.id,
      slot: 'STABLE',
      source: 'admin_edit',
      sourceId: crypto.randomUUID(),
      baseConfigText: config,
      spec: (await loadTestSetSlotSpec(problem.id, 'STABLE'))!,
      expectedFencingToken: stable.fencingToken,
    })

    await expect(prisma.$transaction(tx => ensureContestRejudgeBarrierTx(tx, contest.id)))
      .rejects.toBeInstanceOf(ContestRejudgeBarrierError)
    expect((await prisma.contestProblem.findUniqueOrThrow({
      where: { id: contestProblem.id },
    })).testSetReaderId).toBeNull()
    expect((await prisma.problemTestSetSlot.findUniqueOrThrow({
      where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } },
    })).activeReaderCount).toBe(0)
  })

  it('changes judge mode by replacing the selected slot in place', async () => {
    const { problem, owner } = await fixture(false)
    const stable = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } } })
    const writer = await transitionJudgeMode({ problemId: problem.id, targetMode: 'oi', slot: 'STABLE', expectedFencingToken: stable.fencingToken, updatedBy: owner.user.id })
    expect(writer.status).toBe('SUCCEEDED')
    const rows = await prisma.problemTestSetSlot.findMany({ where: { problemId: problem.id } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ slot: 'STABLE', mode: 'oi', source: 'mode_transition', fencingToken: stable.fencingToken + 1 })
  })

  it('normalizes legacy string subtask ids without creating a revision', async () => {
    const { problem } = await fixture(false)
    const spec = await resolveConfigSpec(problem.id, ['mode: oi', 'subtasks:', '  - id: all', '    score: 100', '    scoring: sum', '    cases: [1]', ''].join('\n'))
    expect(spec.subtasks?.[0]).toMatchObject({ id: 1, score: 100, if: [] })
    expect(spec.subtasks?.[0].groups[0]).toMatchObject({ key: 'official-1', type: 'sum' })
  })
})