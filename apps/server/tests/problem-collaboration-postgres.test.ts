import { randomUUID, createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import path from 'node:path'
import { recordActivatedProgramContribution, processContributionRewardDeliveries, revokeContribution } from '../src/modules/contribution/application/contribution-reward.service'
import { executionProfileFixture } from './judge-execution-profile.fixture'
import { createJudgeProgram, compileJudgeProgramVersion, preflightJudgeProgramVersion, claimJudgeProgramVerificationJob, finalizeJudgeProgramVerificationJob, updateJudgeProgram } from '../src/modules/problem/problem.judge-program.service'
import { createDataGenerationJob, claimDataGenerationJob, finalizeDataGenerationJob } from '../src/modules/problem/problem.data-generation.service'
import { fileService } from '../src/lib/storage'
import { downloadPublicFile } from '../src/modules/file/application/file-route.service'
import { ingestTestdataObject, replaceTestSetSlot, loadTestSetSlotSpec } from '../src/modules/problem/problem.testset-slot.service'
import { putReferencedBlob } from '../src/modules/storage/content-blob.service'
import { claimCandidateEvaluationRun, finalizeCandidateEvaluationRun } from '../src/modules/problem/problem.candidate-evaluation.service'
import { updateCandidatePolicy } from '../src/modules/problem/application/problem-candidate.service'
import { releaseEvaluationCreditsInTransaction } from '../src/modules/problem/problem.evaluation-budget.service'
import { releaseTestSetReaderTx } from '../src/modules/problem/problem.testset-slot.service'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../src/prisma'
import { createProblemContributorGrant, decideProblemJudgeProgramReview, requireProblemCapability, revokeProblemContributorGrant, submitProblemJudgeProgramReview } from '../src/modules/problem/problem-contributor-access'
import { canExecuteContributorJob } from '../src/modules/problem/problem-contributor-background'
import { autoGenerateProblemTags } from '../src/modules/problem/problem-tags-auto.service'
import { invalidateAutomaticProblemTags } from '../src/modules/problem/problem-tags-freshness'
import { previewAutomaticTagRepair, applyAutomaticTagRepair } from '../src/modules/problem/problem-tags-repair.service'
import { setContextTeachingTag, readContextualLearningTags, listContextualLearningTagHistory } from '../src/modules/problem/contextual-learning-tags.service'
import { listMyContributionTasks, getMyContributionTask } from '../src/modules/contribution/application/contribution-task.service'
const stamp = randomUUID()
let owner: JwtPayload, reviewer: JwtPayload, contributor: JwtPayload, outsider: JwtPayload
let problemId: number, versionId: number, programId: number
beforeAll(async () => {
  const target = new URL(process.env.DATABASE_URL || '')
  expect(['127.0.0.1', 'localhost']).toContain(target.hostname)
  expect(decodeURIComponent(target.username)).toBe('oi')
  expect(target.pathname).toBe('/oi_manager_collaboration_empty_20261025')
  expect(target.searchParams.get('schema')).toBe('e2e')
  expect(path.resolve(process.env.TESTDATA_DIR || '')).toBe(path.resolve(__dirname, '../test-results/collaboration-data'))
  const actual = await prisma.$queryRaw<Array<{ database: string; account: string; schema: string }>>`SELECT current_database() AS database,current_user AS account,current_schema() AS schema`
  expect(actual[0]).toEqual({ database: 'oi_manager_collaboration_empty_20261025', account: 'oi', schema: 'e2e' })
  // 只处理本专项在已核验隔离库留下的中断夹具；不删除业务记录、不触及其他测试或生产队列。
  const interrupted = await prisma.problemDataGenerationJob.findMany({ where: { status: { in: ['queued', 'running', 'finalizing'] }, Problem: { title: '真实沙箱草稿', Owner: { username: { startsWith: 'owner-' } } } } })
  for (const job of interrupted) await prisma.$transaction(async tx => {
    await tx.problemDataGenerationJob.update({ where: { id: job.id }, data: { status: 'cancelled', finishedAt: new Date(), judgeId: null, testSetReaderId: null } })
    if (job.testSetReaderId) await releaseTestSetReaderTx(tx, job.testSetReaderId)
    const reservation = await tx.evaluationCreditReservation.findUnique({ where: { taskType_taskId: { taskType: 'candidate_generation', taskId: String(job.id) } } })
    if (reservation) await releaseEvaluationCreditsInTransaction(tx, { taskType: 'candidate_generation', taskId: String(job.id), reserved: job.reservedCredits, reason: '隔离专项中断夹具收口' })
  })
  const users = await Promise.all(['owner', 'reviewer', 'contributor', 'outsider'].map((kind, index) => prisma.user.create({ data: {
    username: `${kind}-${stamp}`, passwordHash: '不可登录的隔离测试夹具', role: index < 2 ? 'platform_admin' : 'user',
  } })))
  ;[owner, reviewer, contributor, outsider] = users.map(user => ({ userId: user.id, username: user.username, accountRole: user.role as JwtPayload['accountRole'] }))
  const problem = await prisma.problem.create({ data: { platform: 'carits', problemId: stamp, title: '隔离草稿', description: '求最小成本。', ownerId: owner.userId, visibility: 'private' } })
  problemId = problem.id
  const program = await prisma.problemJudgeProgram.create({ data: { problemId, kind: 'standard', name: stamp, language: 'cpp17', createdBy: String(contributor.userId) } })
  programId = program.id
  const version = await prisma.problemJudgeProgramVersion.create({ data: { programId, problemId: String(problemId), versionNumber: 1, language: 'cpp17', source: 'int main(){}', sourceSha256: '隔离夹具', compileStatus: 'passed', lifecycleStatus: 'verified', createdBy: String(contributor.userId) } })
  versionId = version.id
})
afterAll(async () => { await prisma.$disconnect() })
describe('隔离 PostgreSQL 的真实业务并发与审计', () => {
  it.skipIf(!process.env.COLLABORATION_JUDGE_REPOSITORY)('无正式数据的草稿实际编译、验证、审核和启用；错误程序不通过', async () => {
    const judgeRoot = path.resolve(process.env.COLLABORATION_JUDGE_REPOSITORY!)
    const p = await prisma.problem.create({ data: { platform: 'carits', problemId: randomUUID(), title: '真实沙箱草稿', ownerId: owner.userId, visibility: 'private', judgeConfig: 'mode: acm\ntime: 1s\nmemory: 256MB\n' } })
    await createProblemContributorGrant({ user: owner, problemId: String(p.id), targetUserId: contributor.userId, preset: 'asset_contributor' })
    const session = { judgeId: `collaboration-${stamp}`, connectionId: randomUUID(), processBootId: randomUUID(), languages: ['cpp17'] }
    const now = new Date(), gib = 1024n ** 3n
    // 仅为隔离库的准入夹具；真实编译执行交给独立 Judge runner，不代表线上节点资源测量。
    await prisma.judgeNode.create({ data: { judgeId: session.judgeId, connected: true, connectionId: session.connectionId, processBootId: session.processBootId,
      protocolVersion: 3, capabilities: ['single_home_capacity_v1', 'execution_profile_v1'], lastSeenAt: now,
      executionProfile: JSON.parse(JSON.stringify(executionProfileFixture)), expectedDataVolumeId: stamp, expectedDataMount: '/isolated', reportedDataVolumeId: stamp, reportedDataMount: '/isolated',
      reportedConnectionId: session.connectionId, reportedProcessBootId: session.processBootId, datasetBudgetBytes: 70n * gib, physicalReserveBytes: 5n * gib, runtimeScratchReserveBytes: 2n * gib,
      effectiveJudgeSlots: 1, budgetApprovedAt: now, budgetApprovedBy: String(owner.userId), capacityReportSeq: 1n, capacityReportedAt: now,
      reportedTotalBytes: 100n * gib, reportedAvailableBytes: 90n * gib, reportedDatasetUsedBytes: 0n, reportedAvailableInodes: 1000n, capacityWritable: true, capacityHealthy: true,
    } })
    await prisma.problemJudgeHome.create({ data: { problemId: p.id, judgeId: session.judgeId, assignedBy: String(owner.userId), reason: '隔离草稿程序真实沙箱验收' } })
    const previous = { home: process.env.JUDGE_HOME_MODE, admission: process.env.JUDGE_TASK_ADMISSION_MODE, data: process.env.JUDGE_DATA_MODE }
    process.env.JUDGE_HOME_MODE = 'strict'; process.env.JUDGE_TASK_ADMISSION_MODE = 'enforce'; process.env.JUDGE_DATA_MODE = 'replicated'
    const execute = async () => {
      await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { capacityReportedAt: new Date() } })
      const request = await claimJudgeProgramVerificationJob(session.judgeId, session)
      expect(request).not.toBeNull()
      const result: any = await new Promise((resolve, reject) => {
        const child = execFile(process.execPath, ['-e', `const fs=require('fs'),p=require('path'); const root=process.argv[1]; (async()=>{const sandbox=require(p.join(root,'dist/sandbox/client.js'));if(!await sandbox.initializeSandbox())throw Error('沙箱未就绪');try {const result=await require(p.join(root,'dist/judge-program-verification.js')).verifyJudgeProgram(JSON.parse(fs.readFileSync(0,'utf8')));console.log('COLLAB_RESULT='+JSON.stringify(result));}finally{await require(p.join(root,'dist/compiled-program-cache.js')).disposeHackCompileCache()}})().catch(e=>{console.error(e.message);process.exitCode=1})`, judgeRoot], {
          cwd: judgeRoot, timeout: 45000, maxBuffer: 1024 * 1024,
          env: { PATH: process.env.PATH, ENV_FILE: '/nonexistent-collaboration-isolation', JUDGE_TOKEN: randomUUID(), BACKEND_URL: 'ws://127.0.0.1:3102', SANDBOX_HOST: 'http://127.0.0.1:5050', JUDGE_HOME_MODE: 'observe', JUDGE_DATA_MODE: 'legacy_local', CHECKER_INCLUDE_DIR: path.join(judgeRoot, 'checker-includes'), MAX_CONCURRENT: '1' },
        }, (error, stdout) => {
          if (error) return reject(error)
          const line = stdout.split('\n').find(value => value.startsWith('COLLAB_RESULT='))
          if (!line) return reject(new Error('Judge 未返回验收结果'))
          resolve(JSON.parse(line.slice('COLLAB_RESULT='.length)))
        })
        child.stdin!.end(JSON.stringify(request))
      })
      expect(result.outcome).not.toBe('infrastructure_error')
      expect(await finalizeJudgeProgramVerificationJob(session.judgeId, { ...result, home: request!.home }, session)).toEqual({ stale: false, requeued: false })
      return result
    }
    try {
      const samples = [
        { name: '正确求和', kind: 'standard', source: '#include <iostream>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}', fixtures: [{ name: '求和', stdin: '2 3\n', expectedStdout: '5\n' }], passed: true },
        { name: '错误求和', kind: 'standard', source: '#include <iostream>\nint main(){std::cout<<0<<"\\n";}', fixtures: [{ name: '求和', stdin: '2 3\n', expectedStdout: '5\n' }], passed: false },
        { name: '输入校验', kind: 'validator', source: '#include "testlib.h"\nint main(int argc,char** argv){registerValidation(argc,argv);inf.readInt(1,100);inf.readSpace();inf.readInt(1,100);inf.readEoln();inf.readEof();}', fixtures: [{ name: '合法', stdin: '2 3\n', expectedExitCode: 0 }, { name: '越界', stdin: '-1 3\n', expectedExitCode: 1 }], passed: true },
      ]
      for (const sample of samples) {
        const created = await createJudgeProgram({ user: contributor, problemId: String(p.id), language: 'cpp17', ...sample })
        const input = { user: contributor, problemId: String(p.id), programId: String(created.program.id), versionId: String(created.version.id) }
        await compileJudgeProgramVersion(input); expect((await execute()).outcome).toBe('success')
        await preflightJudgeProgramVersion(input); expect((await execute()).outcome).toBe(sample.passed ? 'success' : 'program_error')
        if (!sample.passed) {
          await expect(submitProblemJudgeProgramReview(contributor, input.problemId, input.programId, input.versionId)).rejects.toMatchObject({ statusCode: 409 })
          continue
        }
        const review = await submitProblemJudgeProgramReview(contributor, input.problemId, input.programId, input.versionId)
        await decideProblemJudgeProgramReview(owner, input.problemId, review.id, 'approved', '真实沙箱验证通过')
        expect((await prisma.problemJudgeProgram.findUniqueOrThrow({ where: { id: created.program.id } })).currentVersionId).toBeNull()
        await updateJudgeProgram({ ...input, user: owner, currentVersionId: input.versionId })
        expect((await prisma.problemJudgeProgram.findUniqueOrThrow({ where: { id: created.program.id } })).currentVersionId).toBe(input.versionId)
      }
      expect(await prisma.problemTestSetSlot.count({ where: { problemId: p.id } })).toBe(0)
      const contribution = { user: contributor, problemId: p.id, body: { contribution: true, sourceMode: 'input', cases: [{ name: '直接贡献', inputData: '7 8\n' }] } }
      await expect(createDataGenerationJob(contribution)).rejects.toMatchObject({ statusCode: 409, code: 'TESTDATA_NOT_READY' })
      expect(await prisma.problemTestSetSlot.count({ where: { problemId: p.id } })).toBe(0)
      // 仅在隔离库模拟维护者已应用配置；贡献请求本身不得初始化数据槽。
      await prisma.problemTestSetSlot.create({ data: { problemId: p.id, slot: 'EVOLVING', mode: 'acm', source: 'isolated_maintainer_fixture', judgeConfig: p.judgeConfig!, judgeConfigHash: stamp, graphHash: stamp, datasetManifestHash: stamp, materializedPath: 'isolated-unused' } })
      const job = await createDataGenerationJob(contribution)
      expect(await prisma.evaluationCreditReservation.findUnique({ where: { taskType_taskId: { taskType: 'candidate_generation', taskId: job.id } } })).toMatchObject({ userId: contributor.userId, platformReserved: 400 })
      await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { capacityReportedAt: new Date() } })
      const request = await claimDataGenerationJob(session.judgeId, session)
      expect(request?.jobId).toBe(String(job.id))
      const result: any = await new Promise((resolve, reject) => {
        const child = execFile(process.execPath, ['-e', `const fs=require('fs'),p=require('path');const root=process.argv[1];(async()=>{const sandbox=require(p.join(root,'dist/sandbox/client.js'));if(!await sandbox.initializeSandbox())throw Error('沙箱未就绪');try{console.log('COLLAB_RESULT='+JSON.stringify(await require(p.join(root,'dist/data-generation.js')).generateTestdata(JSON.parse(fs.readFileSync(0,'utf8')))));}finally{await require(p.join(root,'dist/compiled-program-cache.js')).disposeHackCompileCache()}})().catch(e=>{console.error(e.message);process.exitCode=1})`, judgeRoot], {
          cwd: judgeRoot, timeout: 45000, maxBuffer: 1024 * 1024,
          env: { PATH: process.env.PATH, ENV_FILE: '/nonexistent-collaboration-isolation', JUDGE_TOKEN: randomUUID(), BACKEND_URL: 'ws://127.0.0.1:3102', SANDBOX_HOST: 'http://127.0.0.1:5050', JUDGE_HOME_MODE: 'observe', JUDGE_DATA_MODE: 'legacy_local', CHECKER_INCLUDE_DIR: path.join(judgeRoot, 'checker-includes'), MAX_CONCURRENT: '1' },
        }, (error, stdout) => {
          if (error) return reject(error)
          const line = stdout.split('\n').find(value => value.startsWith('COLLAB_RESULT='))
          if (!line) return reject(new Error('Judge 未返回数据贡献结果'))
          resolve(JSON.parse(line.slice('COLLAB_RESULT='.length)))
        })
        child.stdin!.end(JSON.stringify(request))
      })
      expect(result.cases).toContainEqual(expect.objectContaining({ status: 'validated', inputData: '7 8\n', outputData: '15\n' }))
      expect(await finalizeDataGenerationJob(session.judgeId, { ...result, home: request!.home }, session)).toEqual({ stale: false })
      expect(await prisma.problemDataGenerationJob.findUnique({ where: { id: Number(job.id) } })).toMatchObject({ status: 'completed' })
      expect(await prisma.testcaseCandidate.findFirst({ where: { problemId: p.id, createdBy: String(contributor.userId) } })).toMatchObject({ status: 'ADMITTED', inputSize: 4, outputSize: 3 })
      expect(await prisma.evaluationCreditReservation.findUnique({ where: { taskType_taskId: { taskType: 'candidate_generation', taskId: job.id } } })).toMatchObject({ status: 'settled' })
      // 使用既有 OI 评估与 Selector；不手改候选资格、不走紧急发布。历史错误语料仅作为隔离前置夹具。
      // 首段严格 Home 准入已验；以下只覆盖受支持的本地数据业务链，不代替生产复制分发验收。
      process.env.JUDGE_HOME_MODE = 'observe'
      process.env.JUDGE_DATA_MODE = 'legacy_local'
      const officialCases = []
      for (const [index, value] of [1, 2, 3].entries()) {
        const input = await ingestTestdataObject(p.id, Buffer.from(`${value} ${value}\n`))
        const output = await ingestTestdataObject(p.id, Buffer.from(`${value * 2}\n`))
        officialCases.push({ inputName: `base${index}.in`, outputName: `base${index}.out`, inputObjectId: input.id, outputObjectId: output.id, source: 'official' })
      }
      const beforeConfig = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: p.id, slot: 'EVOLVING' } } })
      const configured = await replaceTestSetSlot({ problemId: p.id, slot: 'EVOLVING', source: 'admin_edit', requestedBy: String(owner.userId), expectedFencingToken: beforeConfig.fencingToken,
        baseConfigText: 'mode: oi\ntime: 1s\nmemory: 256MB\n', spec: { mode: 'oi', subtasks: [{ id: 1, score: 100, if: [], groups: [
          { key: 'official', name: '正式数据', kind: 'official', score: 100, type: 'min', cases: officialCases },
          { key: 'hack', name: '补充数据', kind: 'hack_gate', score: 100, type: 'min', cases: [] },
        ] }] } })
      expect(configured.status).toBe('SUCCEEDED')
      const classifier = await createJudgeProgram({ user: contributor, problemId: String(p.id), name: '单子任务分类', kind: 'classifier', language: 'cpp17', source: '#include <iostream>\nint main(){std::cout<<"{\\"subtasks\\":[1]}";}', fixtures: [{ name: '分类', stdin: '7 8\n', expectedSubtasks: [1] }] })
      const classifierInput = { user: contributor, problemId: String(p.id), programId: String(classifier.program.id), versionId: String(classifier.version.id) }
      await compileJudgeProgramVersion(classifierInput); expect((await execute()).outcome).toBe('success')
      await preflightJudgeProgramVersion(classifierInput); expect((await execute()).outcome).toBe('success')
      const classifierReview = await submitProblemJudgeProgramReview(contributor, String(p.id), classifierInput.programId, classifierInput.versionId)
      await decideProblemJudgeProgramReview(owner, String(p.id), classifierReview.id, 'approved', '分类验证通过')
      await updateJudgeProgram({ ...classifierInput, user: owner, currentVersionId: classifierInput.versionId })
      const corpus = await prisma.wrongCorpusRevision.create({ data: { problemId: String(p.id), revisionNumber: 1, status: 'active', corpusHash: `ready:${stamp}`, sampleCount: 5, clusterCount: 3, evaluationCount: 2, holdoutCount: 1 } })
      const representatives: string[] = []
      for (let index = 0; index < 5; index++) {
        const sampleId = randomUUID(), condition = ['a==9', 'b==8', 'a+b==17'][index % 3]
        const source = `#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<((${condition})?0:a+b)+${index}- ${index}<<"\\n";}`
        const blob = await putReferencedBlob({ content: source, ownerType: 'wrong_solution_sample', ownerId: sampleId, role: 'source' })
        await prisma.wrongSolutionSample.create({ data: { id: sampleId, problemId: String(p.id), source: 'isolated_history_fixture', language: 'cpp17', sourceSha256: createHash('sha256').update(source).digest('hex'), sourceObjectId: String(blob.id), executionFingerprint: sampleId, status: 'active', subtaskIds: '[1]' } })
        if (index < 3) representatives.push(sampleId)
      }
      for (const [index, representativeSampleId] of representatives.entries()) await prisma.wrongBehaviorCluster.create({ data: {
        id: randomUUID(), problemId: String(p.id), corpusRevisionId: String(corpus.id), representativeSampleId, behaviorHash: `${stamp}:${index}`, subtaskIds: '[1]', frequency: index < 2 ? 2 : 1, partition: index === 2 ? 'holdout' : 'evaluation',
      } })
      await updateCandidatePolicy(owner, String(p.id), { expectedRevision: 1, selectorMode: 'auto' })
      const oiJob = await createDataGenerationJob({ ...contribution, body: { ...contribution.body, cases: [{ name: '分类数据', inputData: '9 8\n' }] } })
      const runJudge = async (module: string, method: string, request: unknown): Promise<any> => new Promise((resolve, reject) => {
        const child = execFile(process.execPath, ['-e', `const fs=require('fs'),p=require('path');const[root,module,method]=process.argv.slice(1);(async()=>{const sandbox=require(p.join(root,'dist/sandbox/client.js'));if(!await sandbox.initializeSandbox())throw Error('沙箱未就绪');try{console.log('COLLAB_RESULT='+JSON.stringify(await require(p.join(root,'dist',module))[method](JSON.parse(fs.readFileSync(0,'utf8')))));}finally{await require(p.join(root,'dist/compiled-program-cache.js')).disposeHackCompileCache()}})().catch(e=>{console.error(e.message);process.exitCode=1})`, judgeRoot, module, method], {
          cwd: judgeRoot, timeout: 60000, maxBuffer: 1024 * 1024,
          env: { PATH: process.env.PATH, ENV_FILE: '/nonexistent-collaboration-isolation', JUDGE_TOKEN: randomUUID(), BACKEND_URL: 'ws://127.0.0.1:3102', SANDBOX_HOST: 'http://127.0.0.1:5050', JUDGE_HOME_MODE: 'observe', JUDGE_DATA_MODE: 'legacy_local', CHECKER_INCLUDE_DIR: path.join(judgeRoot, 'checker-includes'), MAX_CONCURRENT: '1' },
        }, (error, stdout) => {
          if (error) return reject(error)
          const line = stdout.split('\n').find(value => value.startsWith('COLLAB_RESULT='))
          if (!line) return reject(new Error('Judge 未返回闭环结果'))
          resolve(JSON.parse(line.slice('COLLAB_RESULT='.length)))
        }); child.stdin!.end(JSON.stringify(request))
      })
      await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { capacityReportedAt: new Date(), lastSeenAt: new Date() } })
      const oiRequest = await claimDataGenerationJob(session.judgeId, session)
      expect(oiRequest?.jobId).toBe(String(oiJob.id))
      const oiResult = await runJudge('data-generation.js', 'generateTestdata', oiRequest)
      expect(oiResult.cases).toContainEqual(expect.objectContaining({ status: 'validated', affectedSubtaskIds: [1] }))
      await finalizeDataGenerationJob(session.judgeId, { ...oiResult, home: oiRequest!.home }, session)
      for (let stage = 0; stage < 2; stage++) {
        await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { capacityReportedAt: new Date(), lastSeenAt: new Date() } })
        const evaluation = await claimCandidateEvaluationRun(session.judgeId, session)
        expect(evaluation).not.toBeNull()
        const evaluated = await runJudge('candidate-evaluation.js', 'evaluateCandidate', evaluation)
        expect(evaluated.retryable).not.toBe(true)
        expect(evaluated.unstableSampleIds).toEqual([])
        await finalizeCandidateEvaluationRun(session.judgeId, { ...evaluated, home: evaluation!.home }, session)
      }
      const adopted = await prisma.testcaseCandidate.findFirstOrThrow({ where: { problemId: p.id, affectedSubtaskIds: '[1]' } })
      expect(adopted.status).toBe('PROMOTED')
      expect((await loadTestSetSlotSpec(p.id, 'EVOLVING'))?.subtasks?.[0].groups.find(group => group.kind === 'hack_gate')?.cases).toHaveLength(1)
      expect(await prisma.canonicalSelectionRun.findFirst({ where: { problemId: String(p.id), status: 'promoted' } })).not.toBeNull()
    } finally {
      for (const [key, value] of [['JUDGE_HOME_MODE', previous.home], ['JUDGE_TASK_ADMISSION_MODE', previous.admission], ['JUDGE_DATA_MODE', previous.data]] as const) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
    }
  }, 180000)
  it('反复并发通过和拒绝，恰好一个成功，另一个冲突且不覆盖意见', async () => {
    const previousEvents = await prisma.contributionEvent.count({ where: { actorUserId: contributor.userId } })
    for (let attempt = 0; attempt < 20; attempt++) {
      const version = attempt === 0 ? { id: versionId } : await prisma.problemJudgeProgramVersion.create({ data: { programId, problemId: String(problemId), versionNumber: attempt + 1, language: 'cpp17', source: 'int main(){}', sourceSha256: '隔离夹具', compileStatus: 'passed', lifecycleStatus: 'verified', createdBy: String(contributor.userId) } })
      const review = await prisma.problemJudgeProgramReview.create({ data: { problemId, programId, versionId: version.id, requestedBy: contributor.userId } })
      const outcomes = await Promise.allSettled([
        decideProblemJudgeProgramReview(owner, String(problemId), review.id, 'approved', '并发检查通过'),
        decideProblemJudgeProgramReview(reviewer, String(problemId), review.id, 'rejected', '并发检查退回'),
      ])
      const successful = outcomes.filter(item => item.status === 'fulfilled')
      const failed = outcomes.filter(item => item.status === 'rejected')
      expect(successful).toHaveLength(1); expect(failed).toHaveLength(1)
      expect((failed[0] as PromiseRejectedResult).reason).toMatchObject({ statusCode: 409 })
      const stored = await prisma.problemJudgeProgramReview.findUniqueOrThrow({ where: { id: review.id } })
      expect(stored).toEqual((successful[0] as PromiseFulfilledResult<unknown>).value)
      expect(stored.reviewNote).toBe(stored.status === 'approved' ? '并发检查通过' : '并发检查退回')
      expect((await prisma.problemJudgeProgram.findUniqueOrThrow({ where: { id: programId } })).currentVersionId).toBeNull()
    }
    expect(await prisma.contributionEvent.count({ where: { actorUserId: contributor.userId } })).toBe(previousEvents)
  })
  it('显式草稿授权与后台执行均随撤权失效，公开贡献开关不能代替授权', async () => {
    await expect(requireProblemCapability(outsider, String(problemId), 'data.submit')).rejects.toMatchObject({ statusCode: 404 })
    const grant = await createProblemContributorGrant({ user: owner, problemId: String(problemId), targetUserId: contributor.userId, preset: 'asset_contributor' })
    expect((await requireProblemCapability(contributor, String(problemId), 'program.draft.create')).grant?.id).toBe(grant.id)
    expect(await prisma.problemTestSetSlot.count({ where: { problemId } })).toBe(0)
    const authority = { grantId: grant.id, grantRevision: grant.revision }
    expect(await canExecuteContributorJob(prisma, contributor.userId, problemId, 'program.verify', authority)).toBe(true)
    await revokeProblemContributorGrant(owner, String(problemId), grant.id, grant.revision, '隔离测试撤权')
    expect(await canExecuteContributorJob(prisma, contributor.userId, problemId, 'program.verify', authority)).toBe(false)
    await prisma.problem.update({ where: { id: problemId }, data: { dataContributionEnabled: true } })
    await expect(requireProblemCapability(contributor, String(problemId), 'data.submit')).rejects.toMatchObject({ statusCode: 404 })
    const tasks = await listMyContributionTasks(String(contributor.userId), { page: 1, pageSize: 100, problemId: String(problemId) })
    expect(tasks.total).toBe(20)
    expect(tasks.items.every(item => item.kind === 'program' && item.problem === null)).toBe(true)
    expect((await getMyContributionTask(String(contributor.userId), 'program', String(versionId)))?.programSource).toBe('int main(){}')
  })
  it('自动依据变更同事务撤下，人工决定不覆盖，过期预览冲突', async () => {
    await prisma.problem.update({ where: { id: problemId }, data: { status: 'published', visibility: 'public' } })
    const taxonomy = await prisma.problemTagTaxonomy.create({ data: { version: `test-${stamp}`, definitionSnapshot: {}, status: 'ACTIVE', createdBy: owner.userId, updatedBy: owner.userId } })
    const tag = await prisma.problemTag.upsert({ where: { code: 'Q.OPTIMIZE' }, create: { taxonomyId: taxonomy.id, code: 'Q.OPTIMIZE', name: '最优化', dimension: 'Q', definition: '明确最优化目标', inclusionCriteria: '任务目标明确', exclusionCriteria: '约束和固定术语不适用', status: 'ACTIVE', createdBy: owner.userId, updatedBy: owner.userId }, update: { taxonomyId: taxonomy.id } })
    await autoGenerateProblemTags(owner, problemId)
    expect(await prisma.problemTagAssignment.count({ where: { problemId, status: 'APPROVED' } })).toBe(1)
    const preview = await previewAutomaticTagRepair(owner, problemId)
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Problem" WHERE id=${problemId} FOR UPDATE`
      await tx.problem.update({ where: { id: problemId }, data: { description: '输出两个数的最大公约数。' } })
      await invalidateAutomaticProblemTags(tx, problemId, owner.userId)
    })
    expect(await prisma.problemTagAssignment.count({ where: { problemId, status: 'APPROVED' } })).toBe(0)
    await expect(applyAutomaticTagRepair(owner, problemId, preview.digest)).rejects.toMatchObject({ statusCode: 409 })
    const row = await prisma.problemTagAssignment.findUniqueOrThrow({ where: { problemId_tagId_scopeKey: { problemId, tagId: tag.id, scopeKey: 'problem' } } })
    expect(await prisma.problemTagEvaluationRecord.count({ where: { assignmentId: row.id, decision: 'DEPRECATED' } })).toBe(1)
    await prisma.problemTagAssignment.update({ where: { id: row.id }, data: { status: 'APPROVED', source: 'MANUAL', reviewedBy: reviewer.userId, reviewedAt: new Date() } })
    const human = await previewAutomaticTagRepair(owner, problemId)
    expect(human.changes).toContainEqual(expect.objectContaining({ action: 'skip', code: 'Q.OPTIMIZE' }))
    await applyAutomaticTagRepair(owner, problemId, human.digest)
    expect((await prisma.problemTagAssignment.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('APPROVED')
    await prisma.problem.update({ where: { id: problemId }, data: { description: '求最大收益。' } })
    const fresh = await previewAutomaticTagRepair(owner, problemId)
    await applyAutomaticTagRepair(owner, problemId, fresh.digest)
    expect((await prisma.problemTagAssignment.findUniqueOrThrow({ where: { id: row.id } })).source).toBe('MANUAL')
  })
  it('单人题单直接设置、修改、移除用途，重放不重复记账，旧版本冲突', async () => {
    const taxonomy = await prisma.problemTagTaxonomy.findFirstOrThrow({ where: { version: `test-${stamp}` } })
    const tag = await prisma.problemTag.create({ data: { taxonomyId: taxonomy.id, code: `L.TEST-${stamp}`, name: '巩固练习', dimension: 'L', definition: '教学安排', inclusionCriteria: '当前目标', exclusionCriteria: '非公共知识', status: 'ACTIVE', createdBy: owner.userId, updatedBy: owner.userId } })
    const list = await prisma.problemList.create({ data: { title: '单人隔离题单', ownerId: String(contributor.userId), ownerType: 'user', scope: 'personal', visibility: 'private' } })
    const section = await prisma.problemListSection.create({ data: { problemListId: list.id, title: '第一章' } })
    const entry = await prisma.problemListEntry.create({ data: { id: randomUUID(), sectionId: section.id, problemId } })
    const scope = { problemId, problemListEntryId: entry.id }
    const request = { action: 'set' as const, scope, tagId: tag.id, role: 'PRIMARY' as const, evidence: { learningGoal: '巩固任务目标识别' }, idempotencyKey: randomUUID() }
    await expect(setContextTeachingTag(outsider, request)).rejects.toMatchObject({ statusCode: 404 })
    const first = await setContextTeachingTag(contributor, request)
    expect(first).toMatchObject({ status: 'APPROVED', source: 'TEACHER_SET', reviewedBy: null, reviewedAt: null })
    expect((await setContextTeachingTag(contributor, request)).id).toBe(first.id)
    expect(await prisma.problemTagEvaluationRecord.count({ where: { assignmentId: first.id } })).toBe(1)
    expect((await readContextualLearningTags(contributor, scope)).tags).toContainEqual(expect.objectContaining({ teacherSet: true, name: '巩固练习' }))
    const changed = await setContextTeachingTag(contributor, { ...request, expectedUpdatedAt: first.updatedAt.toISOString(), evidence: { learningGoal: '复习明确目标' }, idempotencyKey: randomUUID() })
    await expect(setContextTeachingTag(contributor, { ...request, expectedUpdatedAt: first.updatedAt.toISOString(), idempotencyKey: randomUUID() })).rejects.toMatchObject({ statusCode: 409 })
    const removal = { action: 'remove' as const, scope, assignmentId: first.id, expectedUpdatedAt: changed.updatedAt.toISOString(), idempotencyKey: randomUUID() }
    expect((await setContextTeachingTag(contributor, removal)).status).toBe('REJECTED')
    await setContextTeachingTag(contributor, removal)
    expect((await readContextualLearningTags(contributor, scope)).tags).toHaveLength(0)
    expect((await listContextualLearningTagHistory(contributor, scope)).map(row => row.decision)).toEqual(['REMOVED', 'SET', 'SET'])
  })
  it('单人训练维护者设置用途，参与者仍受阶段开放与编辑权限限制', async () => {
    const taxonomy = await prisma.problemTagTaxonomy.findFirstOrThrow({ where: { version: `test-${stamp}` } })
    const tag = await prisma.problemTag.create({ data: { taxonomyId: taxonomy.id, code: `L.TRAIN-${stamp}`, name: '复习巩固', dimension: 'L', definition: '阶段教学安排', inclusionCriteria: '阶段目标', exclusionCriteria: '非公共知识', status: 'ACTIVE', createdBy: owner.userId, updatedBy: owner.userId } })
    const team = await prisma.team.create({ data: { name: '隔离个人团队', scope: 'personal', isPublic: false } })
    const session = await prisma.trainingSession.create({ data: { title: '单人隔离训练', teamId: team.id, createdBy: String(contributor.userId) } })
    const sessionProblem = await prisma.trainingSessionProblem.create({ data: { sessionId: session.id, problemId, titleSnapshot: '隔离题目' } })
    const round = await prisma.trainingSessionRound.create({ data: { sessionId: session.id, name: '第一阶段', orderIndex: 0 } })
    const group = await prisma.trainingSessionGroup.create({ data: { roundId: round.id, name: '第一组' } })
    await prisma.trainingRoundProblemAssignment.create({ data: { roundId: round.id, groupId: group.id, sessionProblemId: sessionProblem.id, orderIndex: 0 } })
    const participant = await prisma.trainingSessionParticipant.create({ data: { sessionId: session.id, userId: outsider.userId } })
    await prisma.trainingRoundMember.create({ data: { roundId: round.id, groupId: group.id, participantId: participant.id, status: 'confirmed' } })
    const scope = { problemId, trainingRoundId: round.id }
    const request = { action: 'set' as const, scope, tagId: tag.id, role: 'PRIMARY' as const, evidence: { learningGoal: '复习当前阶段的任务目标' }, idempotencyKey: randomUUID() }
    const first = await setContextTeachingTag(contributor, request)
    expect(first).toMatchObject({ source: 'TEACHER_SET', reviewedBy: null })
    await expect(readContextualLearningTags(outsider, scope)).rejects.toMatchObject({ statusCode: 404 })
    await prisma.trainingSessionRound.update({ where: { id: round.id }, data: { lifecycle: 'RUNNING' } })
    expect((await readContextualLearningTags(outsider, scope)).tags).toContainEqual(expect.objectContaining({ teacherSet: true, name: '复习巩固' }))
    await expect(setContextTeachingTag(outsider, { ...request, idempotencyKey: randomUUID() })).rejects.toMatchObject({ statusCode: 403 })
    expect(await prisma.problemTagAssignment.count({ where: { problemId, tagId: tag.id, scopeKey: 'problem' } })).toBe(0)
    await prisma.trainingSessionParticipant.update({ where: { id: participant.id }, data: { accessRevokedAt: new Date() } })
    await expect(readContextualLearningTags(outsider, scope)).rejects.toMatchObject({ statusCode: 404 })
    await setContextTeachingTag(contributor, { action: 'remove', scope, assignmentId: first.id, expectedUpdatedAt: first.updatedAt.toISOString(), idempotencyKey: randomUUID() })
    expect((await readContextualLearningTags(contributor, scope)).tags).toHaveLength(0)
    expect((await listContextualLearningTagHistory(contributor, scope)).map(row => row.decision)).toEqual(['REMOVED', 'SET'])
  })
  it('草稿附件仅显式授权可读，隐藏数据与匿名公开标记不能绕过授权', async () => {
    const draft = await prisma.problem.create({ data: { platform: 'carits', problemId: randomUUID(), title: '附件隔离草稿', ownerId: owner.userId, visibility: 'private' } })
    const grant = await createProblemContributorGrant({ user: owner, problemId: String(draft.id), targetUserId: contributor.userId, preset: 'asset_contributor' })
    const createFile = (category: string) => prisma.file.create({ data: { relativePath: '隔离元数据夹具', fileName: randomUUID(), originalName: '附件.txt', mimeType: 'text/plain', fileSize: 1, ownerType: 'problem', ownerId: String(draft.id), category, isPublic: true } })
    const attachment = await createFile('attachment')
    const hidden = await createFile('testdata')
    const unreferenced = await createFile('attachment')
    await prisma.problemAttachment.create({ data: { problemId: draft.id, fileName: attachment.originalName, fileSize: 1, fileUrl: `/api/files/${attachment.id}/download` } })
    expect(await fileService.checkAccess(contributor, attachment.id)).toBe(true)
    expect(await fileService.checkAccess(outsider, attachment.id)).toBe(false)
    expect(await fileService.checkAccess(contributor, hidden.id)).toBe(false)
    expect(await fileService.checkAccess(contributor, unreferenced.id)).toBe(false)
    await expect(downloadPublicFile(attachment.id)).rejects.toMatchObject({ statusCode: 404 })
    await revokeProblemContributorGrant(owner, String(draft.id), grant.id, grant.revision, '附件撤权验证')
    expect(await fileService.checkAccess(contributor, attachment.id)).toBe(false)
  })
  it('存量差异应用保留撤下审计并拒绝旧预览，不物理删除关联', async () => {
    const p = await prisma.problem.create({ data: { platform: 'carits', problemId: randomUUID(), title: '存量标签隔离样本', description: '求最大收益。', ownerId: owner.userId, status: 'published', visibility: 'public' } })
    await autoGenerateProblemTags(owner, p.id)
    const row = await prisma.problemTagAssignment.findFirstOrThrow({ where: { problemId: p.id, status: 'APPROVED' } })
    // 仅在已核验的隔离库模拟旧代码留下的失效结果。
    await prisma.problem.update({ where: { id: p.id }, data: { description: '输出两个数的最大公约数。' } })
    const preview = await previewAutomaticTagRepair(owner, p.id)
    expect(preview.changes).toContainEqual(expect.objectContaining({ action: 'withdraw', code: 'Q.OPTIMIZE' }))
    await applyAutomaticTagRepair(owner, p.id, preview.digest)
    expect((await prisma.problemTagAssignment.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('REJECTED')
    expect(await prisma.problemTagEvaluationRecord.count({ where: { assignmentId: row.id, decision: 'DEPRECATED' } })).toBe(1)
    await expect(applyAutomaticTagRepair(owner, p.id, preview.digest)).rejects.toMatchObject({ statusCode: 409 })
    const fresh = await previewAutomaticTagRepair(owner, p.id)
    expect(fresh.changes.filter(change => ['withdraw', 'add'].includes(change.action))).toHaveLength(0)
  })
  it.skipIf(!process.env.COLLABORATION_JUDGE_REPOSITORY)('真实启用事件重放不重复奖励，账本到账与撤销冲正均可追踪', async () => {
    const event = await prisma.contributionEvent.findFirstOrThrow({ where: { actorUserId: contributor.userId, sourceType: 'judge_program_version', status: 'accepted' } })
    const version = await prisma.problemJudgeProgramVersion.findUniqueOrThrow({ where: { id: Number(event.sourceId) } })
    const input = { versionId: version.id, programId: version.programId, problemId: Number(version.problemId) }
    await prisma.$transaction(tx => recordActivatedProgramContribution(tx, input))
    await prisma.$transaction(tx => recordActivatedProgramContribution(tx, input))
    expect(await prisma.contributionEvent.count({ where: { sourceType: 'judge_program_version', sourceId: event.sourceId } })).toBe(1)
    expect(await prisma.contributionRewardDelivery.count({ where: { contributionId: event.id } })).toBe(1)
    const previousMode = process.env.CONTRIBUTION_REWARD_MODE
    process.env.CONTRIBUTION_REWARD_MODE = 'enabled'
    try {
      await processContributionRewardDeliveries(200)
      const paid = await getMyContributionTask(String(contributor.userId), 'program', event.sourceId)
      expect(paid?.task.rewards).toEqual([{ status: 'posted', amount: '20', postedAt: expect.any(String) }])
      const delivery = await prisma.contributionRewardDelivery.findUniqueOrThrow({ where: { contributionId: event.id } })
      const ledger = await prisma.caritsLedgerEntry.findMany({ where: { transactionId: delivery.transactionId!, Account: { ownerType: 'USER', userId: contributor.userId } } })
      expect(ledger.map(row => row.amount)).toEqual([20n])
      await processContributionRewardDeliveries(200)
      expect(await prisma.caritsTransaction.count({ where: { id: delivery.transactionId! } })).toBe(1)
      await revokeContribution(owner.userId, event.id, '隔离专项验证原始贡献撤销和奖励冲正')
      expect((await getMyContributionTask(String(contributor.userId), 'program', event.sourceId))?.task.rewards).toEqual([{ status: 'reversed', amount: null, postedAt: null }])
      expect((await prisma.contributionRewardDelivery.findUniqueOrThrow({ where: { contributionId: event.id } })).reversalTransactionId).not.toBeNull()
    } finally { if (previousMode === undefined) delete process.env.CONTRIBUTION_REWARD_MODE; else process.env.CONTRIBUTION_REWARD_MODE = previousMode }
  })
})
