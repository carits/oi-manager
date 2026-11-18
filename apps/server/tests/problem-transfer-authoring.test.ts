import crypto from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestUser } from './helpers/testUser'
import { captureAuthoringAssets, materializeAuthoring } from '../src/modules/problem/problem-transfer-authoring'
import { captureTransferManifest, hashBytes } from '../src/modules/problem/problem-transfer-manifest'
import { hashQualityEvidence } from '../src/modules/problem/problem.quality-hash'
import { transferProofMatchesHome, transferTrialRuns } from '../src/modules/problem/problem-platform-data-policy.service'
import { semanticReportPassed } from '../src/modules/problem/problem-platform-semantic-policy'
import { assertTransferSourceUnused } from '../src/modules/problem/problem-transfer-guards'
import { previewTransfer, createTransfer, actOnTransfer, transferDetail } from '../src/modules/problem/problem-transfer.service'
import { runProblemTransfer } from '../src/modules/problem/problem-transfer-worker'
import { requestExportGrant, decideExportGrant } from '../src/modules/problem/problem-transfer-grants'

async function personalProblem() {
  const { user } = await createTestUser()
  return prisma.problem.create({
    data: {
      platform: 'carits',
      problemId: crypto.randomUUID(),
      title: '独立资产测试',
      libraryScope: 'personal',
      libraryKey: 'personal:' + user.id,
      personalOwnerUserId: user.id,
      ownerId: user.id,
    },
  })
}

describe('转移的创作资产闭包', () => {
  it('同一固定节点重连可复用通过回执，目标节点、归属代次、数据卷变化时需要重新执行', () => {
    const expected = { homeJudgeId: 'judge-A', homeEpoch: '1', dataVolumeId: 'A1' }
    const completed = { ...expected, connectionId: 'previous-session', processBootId: 'previous-boot' }
    expect(transferProofMatchesHome(expected, completed)).toBe(true)
    for (const changed of [{ homeJudgeId: 'judge-B' }, { homeEpoch: '2' }, { dataVolumeId: 'A2' }])
      expect(transferProofMatchesHome({ ...expected, ...changed }, completed)).toBe(false)
    expect(transferProofMatchesHome(expected, null)).toBe(false)
  })
  afterEach(() => vi.unstubAllEnvs())
  it('题解投稿归作者持有，进行中的投稿阻断迁出，迁出屏障也阻止新建及重新打开投稿', async () => {
    const source = await personalProblem()
    const data = {
      problemId: source.id,
      authorUserId: source.ownerId!,
      title: '投稿',
      type: 'EXPLANATION' as const,
      contentMarkdown: '作者草稿',
      sourceType: 'ORIGINAL' as const,
      licenseDeclarationVersion: 1,
      licenseAcceptedAt: new Date(),
      statementSnapshotHash: '1'.repeat(64),
      targetTestSetGraphHash: '2'.repeat(64),
    }
    const draft = await prisma.solutionContribution.create({ data })
    await expect(assertTransferSourceUnused(prisma, source)).rejects.toMatchObject({ code: 'TRANSFER_SOURCE_IN_USE' })
    await prisma.solutionContribution.update({ where: { id: draft.id }, data: { status: 'REJECTED' } })
    await assertTransferSourceUnused(prisma, source)
    for (const gate of ['OI_PROBLEM_TRANSFERS_ENABLED','OI_PROBLEM_MOVES_ENABLED','OI_PERSONAL_LIBRARY_ENABLED']) vi.stubEnv(gate, '1')
    const recipient = await createTestUser(), moderator = await createTestUser({accountRole:'platform_admin'})
    const author = await prisma.user.findUniqueOrThrow({where:{id:source.ownerId}})
    const owner = {userId:author.id,username:author.username,accountRole:'user' as const}
    const receiver = {userId:recipient.userId,username:recipient.user.username,accountRole:recipient.accountRole}
    const intent = {sourceProblemId:source.id, targetScope:'personal' as const, targetUserId:recipient.userId,mode:'MOVE' as const,profile:'AUTHORING_FULL' as const}
    const grant = await requestExportGrant(owner,source.id,{...intent, actorUserId:owner.userId,expectedAssetRevision:source.assetRevision,rightsBasis:'original',
      rightsEvidence:'作者允许本题创作资产完整迁至指定个人库。',expiresAt:new Date(Date.now()+86400000).toISOString()})
    await decideExportGrant({userId:moderator.userId,username:moderator.user.username,accountRole:moderator.accountRole},source.id,grant.id,'review')
    const preview = await previewTransfer(owner,intent)
    expect(preview.blockers).toEqual([])
    const task = await createTransfer(owner,{...intent,clientRequestId:crypto.randomUUID(),manifestHash:preview.manifestHash})
    await runProblemTransfer(task.id)
    await actOnTransfer(receiver,task.id,'accept',(await transferDetail(receiver,task.id)).revision)
    await runProblemTransfer(task.id)
    expect((await actOnTransfer(receiver,task.id,'commit',(await transferDetail(receiver,task.id)).revision)).status).toBe('COMPLETED')
    await expect(prisma.solutionContribution.create({ data })).rejects.toThrow(/PROBLEM_TRANSFER_FENCED/)
    await expect(prisma.solutionContribution.update({ where: { id: draft.id }, data: { status: 'DRAFT' } })).rejects.toThrow(
      /PROBLEM_TRANSFER_FENCED/,
    )
  },60000)
  it('保留计分图，另行执行样例，样例错误可以独立阻断验证', () => {
    const sample = { input: '1.in', output: '1.out', source: 'sample' as const },
      official = { input: '2.in', output: '2.out' }
    const request = {
      taskType: 'quality_evaluation_verification' as const,
      problemId: '9',
      testdataPath: '/dataset',
      problemConfig: {
        type: 'default' as const,
        mode: 'oi' as const,
        subtasks: [{ id: 1, score: 100, time: '1s', cases: [sample, official] }],
      },
      standard: { language: 'cpp17', source: 'program' },
      validator: { language: 'cpp17', source: 'validator' },
      knownSubtaskIds: [1],
      cases: [
        { ...sample, key: 'sample', expectedSubtaskIds: [] },
        { ...official, key: 'official', source: 'official' as const, expectedSubtaskIds: [1] },
      ],
    }
    const [formal, feedback] = transferTrialRuns(request)
    expect(formal.request.problemConfig).toEqual(request.problemConfig)
    expect(feedback.kind).toBe('samples')
    expect(feedback.request.problemConfig).toMatchObject({
      mode: 'acm',
      cases: [{ input: '1.in', output: '1.out', time: '1s' }],
    })
    expect(feedback.request.problemConfig.subtasks).toBeUndefined()
    expect(feedback.request.problemConfig.cases?.[0].source).toBeUndefined()
    expect(
      semanticReportPassed(feedback.request, {
        outcome: 'critical',
        standard: { passed: false, verdict: 'Wrong Answer', score: 0 },
        checker: { passed: true },
        validator: { passed: 1, failed: 0 },
        classifier: { required: false, passed: 0, failed: 0 },
        cases: [{ key: 'sample', validatorPassed: true, classifierPassed: null }],
      }),
    ).toBe(false)
  })
  it('草稿、版本和预检用例独立建档，重试复用本地标识，来源审核不能代替目标运行', async () => {
    const source = await personalProblem(),
      target = await personalProblem()
    const createdBy = String(source.ownerId)
    const options = { targetUserId: target.ownerId, acceptedBy: target.ownerId }
    const program = await prisma.problemJudgeProgram.create({
      data: {
        problemId: source.id,
        kind: 'generator',
        name: '生成器',
        language: 'python3',
        status: 'active',
        createdBy,
      },
    })
    const fixtures = [{ seed: '1', args: ['2'] }]
    const fixture = await prisma.problemJudgeProgramFixtureSet.create({
      data: {
        problemId: source.id,
        programId: program.id,
        revision: 1,
        fixtures,
        fixtureHash: hashQualityEvidence(fixtures),
        createdBy,
      },
    })
    const code = 'print(1)'
    const version = await prisma.problemJudgeProgramVersion.create({
      data: {
        problemId: String(source.id),
        programId: program.id,
        versionNumber: 1,
        source: code,
        sourceSha256: hashBytes(Buffer.from(code)),
        language: 'python3',
        protocol: 'generator',
        fixtureSetId: fixture.id,
        compileStatus: 'passed',
        lifecycleStatus: 'active',
        verifiedAt: new Date(),
        createdBy,
      },
    })
    await prisma.problemJudgeProgram.update({ where: { id: program.id }, data: { currentVersionId: String(version.id) } })
    await prisma.problemJudgeProgramDraft.create({
      data: {
        id: crypto.randomUUID(),
        problemId: source.id,
        programId: program.id,
        userId: createdBy,
        kind: 'generator',
        name: '备用版本',
        language: 'python3',
        protocol: 'generator',
        fixtures,
        source: 'print(2)',
      },
    })
    const blockers: string[] = []
    const frozen = await captureAuthoringAssets(source, true, blockers)
    expect(blockers).toEqual([])
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await prisma.$transaction((tx) => materializeAuthoring(tx, options, target.id, frozen))).toEqual(['生成器'])
    }
    const copied = await prisma.problemJudgeProgram.findFirstOrThrow({
      where: { problemId: target.id },
      include: { Versions: true, FixtureSets: true },
    })
    expect(copied.id).not.toBe(program.id)
    expect(copied.currentVersionId).toBeNull()
    expect(copied.Versions).toHaveLength(1)
    expect(copied.FixtureSets).toHaveLength(1)
    expect(copied.FixtureSets[0].id).not.toBe(fixture.id)
    expect(copied.Versions[0]).toMatchObject({
      source: code,
      fixtureSetId: copied.FixtureSets[0].id,
      verifiedAt: null,
      activatedAt: null,
      compileStatus: 'pending',
      lifecycleStatus: 'draft',
    })
    expect(await prisma.problemJudgeProgramDraft.findFirst({ where: { problemId: target.id } })).toMatchObject({
      programId: copied.id,
      source: 'print(2)',
      userId: String(target.ownerId),
    })
    expect(await prisma.problemJudgeProgramReview.count({ where: { versionId: copied.Versions[0].id } })).toBe(0)
    await prisma.problemJudgeProgramFixtureSet.update({ where: { id: copied.FixtureSets[0].id }, data: { fixtures: [] } })
    await expect(
      prisma.$transaction((tx) => materializeAuthoring(tx, options, target.id, frozen, true)),
    ).rejects.toMatchObject({ code: 'TRANSFER_AUTHORING_CHANGED' })
  })

  it('未入槽样例、松散文件和顺序进入冻结快照，无法证明归属的对象会阻断交付', async () => {
    const source = await personalProblem()
    async function file(filename: string, value: string) {
      const sha256 = hashBytes(Buffer.from(value)),
        size = Buffer.byteLength(value)
      const object = await prisma.testdataObject.create({ data: { problemId: source.id, sha256, size, storageKey: sha256 } })
      const row = await prisma.testdataFile.create({ data: { problemId: source.id, sha256, size, filename } })
      return { object, row }
    }
    const input = await file('1.in', '10'),
      output = await file('1.out', '20'),
      loose = await file('2.txt', 'unused')
    await prisma.problemTestcase.create({
      data: {
        problemId: source.id,
        inputFileId: input.row.id,
        outputFileId: output.row.id,
        inputSha256: input.row.sha256,
        outputSha256: output.row.sha256,
        source: 'sample',
        enabled: false,
        orderIndex: 5,
      },
    })
    const frozen = await captureTransferManifest(source, 'AUTHORING_FULL')
    expect(frozen.blockers).toEqual([])
    expect(frozen.manifest.slots).toHaveLength(0)
    expect(frozen.manifest.pairs).toEqual([
      expect.objectContaining({ source: 'sample', inventory: expect.objectContaining({ enabled: false, orderIndex: 5 }) }),
    ])
    expect(frozen.manifest.looseFiles).toEqual([{ key: 'loose:' + loose.row.id, filename: '2.txt' }])
    expect(frozen.entries.map((e) => e.digest).sort()).toEqual(
      [input.object.sha256, output.object.sha256, loose.object.sha256].sort(),
    )
    await prisma.testdataObject.create({
      data: { problemId: source.id, sha256: hashBytes(Buffer.from('8')), size: 1, storageKey: 'orphan' },
    })
    expect((await captureTransferManifest(source, 'AUTHORING_FULL')).blockers).toContain(
      '存在无文件名的历史对象，需核实归属及用途后转移',
    )
  })
})
