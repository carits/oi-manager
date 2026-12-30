import '../reject-direct-test-database'
/**
 * Invoked only from verify-fixed-judge-transfer's isolated two-worker rehearsal.
 * Four independent candidates start with a statement and acquire real target-side
 * fixture, writer, inventory, and Hack evidence before admission and commit.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import type { Request } from 'express'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../src/prisma'
import { createTestUser } from '../../tests/helpers/testUser'
import { ensureJudgeLocalUploadHome, streamJudgeLocalTestdata } from '../../src/modules/judge/application/judge-local-data-relay.service'
import { requestHomeInventory } from '../../src/modules/judge/application/judge-data-replica.service'
import { parseExecutionHome } from '../../src/modules/judge/application/judge-home-execution.service'
import { reserveNumericTestdataBatch } from '../../src/modules/testdata/application/testdata.service'
import { createJudgeProgram, compileJudgeProgramVersion, preflightJudgeProgramVersion, updateJudgeProgram } from '../../src/modules/problem/problem.judge-program.service'
import { submitProblemJudgeProgramReview, decideProblemJudgeProgramReview } from '../../src/modules/problem/problem-contributor-access'
import { saveProblemHackConfig } from '../../src/modules/problem/application/problem-hack-route.service'
import { replaceTestSetSlot, resolveConfigSpec, processTestSetWriters } from '../../src/modules/problem/problem.testset-slot.service'
import { getSlotJudgeReadiness } from '../../src/modules/problem/problem.judge-readiness.service'
import { verifyPlatformProblemQualification } from '../../src/modules/problem/problem-platform-qualification.service'
import { getPlatformAdmission, reviewPlatformAdmission, qualifyPlatformAdmission, approvePlatformAdmission } from '../../src/modules/problem/platform-problem-admission.service'
import { createTransfer, previewTransfer, transferDetail, actOnTransfer } from '../../src/modules/problem/problem-transfer.service'
import { runProblemTransfer } from '../../src/modules/problem/problem-transfer-worker'
import { requestExportGrant, decideExportGrant } from '../../src/modules/problem/problem-transfer-grants'

const statement = '输出两个整数的和。'
const std = '#include <iostream>\nint main(){long long x,y;if(std::cin>>x>>y)std::cout<<x+y<<"\\n";}\n'
const validator = '#include <iostream>\n#include <string>\nint main(){long long x,y;std::string extra;return !(std::cin>>x>>y)||bool(std::cin>>extra);}\n'
const hackProbe = { validInput: '30 5\n', invalidInput: 'invalid\n', wrongSource: 'print(5)\n', wrongLanguage: 'python3' }

async function until(label: string, check: () => Promise<boolean>) {
  const end = Date.now() + 120_000
  while (Date.now() < end) {
    if (await check()) return
    await delay(500)
  }
  throw new Error(label + ' 超时')
}

function jwt(u: Awaited<ReturnType<typeof createTestUser>>): JwtPayload {
  return { userId: u.userId, username: u.user.username, accountRole: u.accountRole,
    ...(u.organization ? { organizationId: u.organization.organizationId, organizationRole: u.organization.role } : {}) }
}

async function uploadOfficialCase(id: number, actor: JwtPayload) {
  const names = ['1.in', '1.out']
  const files = await reserveNumericTestdataBatch(String(id), names)
  for (const [i, entry] of files.entries()) {
    const bytes = Buffer.from(i === 0 ? '2 3\n' : '5\n')
    const req = Object.assign(Readable.from([bytes]), { headers: { 'content-length': String(bytes.length) } })
    await streamJudgeLocalTestdata(String(id), names[i], req as unknown as Request, false, String(actor.userId), 'official', entry)
  }
  const home = await prisma.problemJudgeHome.findUniqueOrThrow({ where: { problemId: id } })
  await requestHomeInventory(home.judgeId, id)
  await until('目标数据库存', async () => Boolean(await prisma.problemJudgeHome.findFirst({
    where: { problemId: id, dataState: 'READY', verifiedObjectCount: { gte: 2 } },
  })))
  return JSON.stringify({ mode: 'acm', cases: [{ input: files[0].filename, output: files[1].filename, source: 'official' }], time: '1s', memory: '128MB' })
}

async function activate(id: number, kind: 'standard' | 'validator', manager: JwtPayload, reviewer: JwtPayload) {
  const program = await createJudgeProgram({
    user: manager, problemId: String(id), kind, language: 'cpp17', name: kind,
    source: kind === 'standard' ? std : validator,
    fixtures: kind === 'standard'
      ? [{ name: 'sum', stdin: '2 3\n', expectedExitCode: 0, expectedStdout: '5\n' }]
      : [{ name: 'valid', stdin: '2 3\n', expectedExitCode: 0 }, { name: 'invalid', stdin: 'invalid\n', expectedExitCode: 1 }],
  })
  const params = { user: manager, problemId: String(id), programId: String(program.program.id), versionId: String(program.version.id) }
  for (const operation of [compileJudgeProgramVersion, preflightJudgeProgramVersion]) {
    const submitted = await operation(params)
    await until(kind + ' ' + submitted.mode, async () => {
      const job = await prisma.problemJudgeProgramVerificationJob.findUniqueOrThrow({ where: { id: submitted.id } })
      assert(!['failed', 'cancelled'].includes(job.status), kind + ' ' + submitted.mode + ' ' + job.status)
      return job.status === 'completed'
    })
  }
  const review = await submitProblemJudgeProgramReview(manager, String(id), params.programId, params.versionId)
  await decideProblemJudgeProgramReview(reviewer, String(id), review.id, 'approved', '已核对隔离演练程序与有效、无效输入用例')
  await updateJudgeProgram({ ...params, currentVersionId: params.versionId })
  return params.versionId
}

async function writeSlots(id: number, manager: JwtPayload, config: string) {
  const spec = await resolveConfigSpec(id, config)
  for (const slot of ['STABLE', 'EVOLVING'] as const) {
    const op = await replaceTestSetSlot({ problemId: id, slot, baseConfigText: config, spec, expectedFencingToken: 0,
      requestedBy: String(manager.userId), source: 'initial', sourceId: randomUUID() })
    await until('平台正式槽 ' + slot, async () => {
      await processTestSetWriters({ problemId: id })
      const writer = await prisma.problemTestSetWriter.findUniqueOrThrow({ where: { id: op.id } })
      assert(!['FAILED', 'CANCELLED'].includes(writer.status), slot + ' Writer ' + writer.status)
      return writer.status === 'SUCCEEDED' && (await getSlotJudgeReadiness(id, slot)).ready
    })
  }
}

async function qualify(id: number, manager: JwtPayload, reviewer: JwtPayload) {
  await ensureJudgeLocalUploadHome(id, String(manager.userId))
  const config = await uploadOfficialCase(id, manager)
  const standardProgramVersionId = await activate(id, 'standard', manager, reviewer)
  const validatorProgramVersionId = await activate(id, 'validator', manager, reviewer)
  await writeSlots(id, manager, config)
  const current = await prisma.problemHackConfig.findUniqueOrThrow({ where: { problemId: id } })
  await saveProblemHackConfig({ user: manager, problemId: String(id), body: { enabled: true, expectedRevision: current.revision, standardProgramVersionId, validatorProgramVersionId } })
  const first = await verifyPlatformProblemQualification(manager, id, 0, hackProbe)
  assert.equal(first.status, 'checking', JSON.stringify(first.checks))
  const home = await prisma.problemJudgeHome.findUniqueOrThrow({ where: { problemId: id } })
  await until('Hack 真实反例验证', async () => {
    const job = await prisma.problemSemanticVerification.findFirstOrThrow({ where: { problemId: id, writerId: null }, orderBy: { createdAt: 'desc' } })
    assert.notEqual(job.status, 'failed', JSON.stringify(job.report))
    if (job.status !== 'passed') return false
    assert.equal(parseExecutionHome(job.homeIdentity)?.homeJudgeId, home.judgeId)
    assert(job.attempts > 0)
    return true
  })
  const final = await verifyPlatformProblemQualification(manager, id, first.revision)
  assert.equal(final.status, 'qualified', JSON.stringify(final.checks))
}

export async function verifyPlatformTransferAdmissions() {
  assert.equal(process.env.TRANSFER_TRIAL_PLATFORM, '1')
  assert.equal(process.env.NODE_ENV, 'test')
  assert.equal(process.env.JUDGE_DATA_MODE, 'single_home_local')
  assert(new URL(process.env.DATABASE_URL!).searchParams.get('schema')?.startsWith('e2e_transfer_'))
  const sandbox = new URL(process.env.TRANSFER_TRIAL_SANDBOX!)
  assert.equal(sandbox.hostname, '127.0.0.1')
  process.env.SANDBOX_HOST = sandbox.origin
  process.env.CHECKER_INCLUDE_DIR = path.join(process.env.TRANSFER_TRIAL_JUDGE!, 'checker-includes')
  process.env.OI_PROBLEM_MOVES_ENABLED = '1'
  process.env.OI_PLATFORM_INBOUND_MOVES_ENABLED = '1'
  const manager = jwt(await createTestUser({ accountRole: 'platform_admin' }))
  const reviewer = jwt(await createTestUser({ accountRole: 'super_admin' }))
  for (const scope of ['personal', 'organization'] as const) {
    const owner = jwt(await createTestUser(scope === 'organization' ? { organization: { role: 'school_principal' } } : {}))
    for (const mode of ['COPY', 'MOVE'] as const) {
      const source = await prisma.problem.create({ data: {
        title: 'Transfer drill sum', description: statement, platform: 'carits', problemId: randomUUID(), ownerId: owner.userId,
        createdByUserId: owner.userId, libraryScope: scope === 'organization' ? 'school' : 'personal',
        libraryKey: scope + ':' + (owner.organizationId ?? owner.userId), personalOwnerUserId: scope === 'personal' ? owner.userId : null,
        organizationId: owner.organizationId ?? null, ProblemStatement: { create: {
          id: randomUUID(), type: 'statement', format: 'markdown', language: 'zh', content: statement, isVisible: true,
        } },
      } })
      const latest = await prisma.problem.findUniqueOrThrow({ where: { id: source.id } })
      const intent = { sourceProblemId: source.id, mode, profile: mode === 'COPY' ? 'CONTENT_ONLY' as const : 'AUTHORING_FULL' as const, targetScope: 'platform' as const }
      const grant = await requestExportGrant(owner, source.id, { ...intent, actorUserId: owner.userId, expectedAssetRevision: latest.assetRevision,
        rightsBasis: 'original', rightsEvidence: '平台真机验收使用本次演练的原创题面与独立测试数据。', expiresAt: new Date(Date.now() + 3600_000).toISOString() })
      await decideExportGrant(reviewer, source.id, grant.id, 'review')
      const preview = await previewTransfer(owner, intent)
      assert(preview.allowed, preview.blockers.join(' / '))
      const task = await createTransfer(owner, { ...intent, manifestHash: preview.manifestHash, clientRequestId: randomUUID() })
      await runProblemTransfer(task.id)
      await actOnTransfer(manager, task.id, 'accept', (await transferDetail(manager, task.id)).revision)
      await runProblemTransfer(task.id)
      const waiting = await transferDetail(manager, task.id)
      assert.equal(waiting.status, 'WAITING_TARGET_ACTION', waiting.issue || '')
      assert(waiting.targetProblemId && waiting.platformAdmissionId && !waiting.allowedActions.includes('commit'))
      const admission = await getPlatformAdmission(manager, waiting.platformAdmissionId)
      const review = await reviewPlatformAdmission(manager, admission.id, { decision: 'advance', expectedRevision: admission.revision })
      await qualify(waiting.targetProblemId, manager, reviewer)
      const verified = await qualifyPlatformAdmission(manager, review.id, review.revision)
      await approvePlatformAdmission(manager, review.id, verified.revision)
      const done = await actOnTransfer(manager, task.id, 'commit', (await transferDetail(manager, task.id)).revision)
      assert.equal(done.status, 'COMPLETED')
      const published = await prisma.problem.findUniqueOrThrow({ where: { id: waiting.targetProblemId } })
      assert.equal(published.status, 'published')
      assert.equal(published.visibility, 'public')
      assert.equal(published.targetPendingTransferId, null)
      assert.equal((await prisma.problem.findUniqueOrThrow({ where: { id: source.id } })).migratedToProblemId, mode === 'MOVE' ? published.id : null)
      console.log(JSON.stringify({ verifiedPlatformTransfer: task.id, scope, mode, source: source.id, published: published.id, admission: review.id }))
    }
  }
}
