import '../reject-direct-test-database'
/**
 * Linux-only rehearsal. Use a fresh disposable database schema e2e_transfer_*,
 * TRANSFER_TRIAL_JUDGE pointing at a built, isolated oi-manager-judge checkout
 * and TRANSFER_TRIAL_SANDBOX pointing at an independently started loopback go-judge.
 * TRANSFER_TRIAL_CGROUP must be the cgroup v2 directory of that resource-limited sandbox.
 * Run from apps/server with pnpm exec tsx scripts/e2e/verify-fixed-judge-transfer.ts.
 */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { AddressInfo } from 'node:net'
import type { Request } from 'express'
import { isolatedTestTarget, assertConnectedTestIdentity } from '../../tests/helpers/test-database-safety'

const judges = ['aliyun-judge-1', 'tencent-judge-2']
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(label: string, check: () => Promise<boolean>, seconds = 55) {
  const stop = Date.now() + seconds * 1000
  while (Date.now() < stop) {
    if (await check()) return
    await wait(300)
  }
  throw new Error(label + ' 超时')
}
async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port
}

/** Minimal fixture relay. Its only writable namespaces are numeric IDs for this node in a fresh temporary directory. */
function localRelay(index: number, root: string, token: string) {
  return createServer(async (req, res) => {
    try {
      const u = new URL(req.url ?? '', 'http://localhost'),
        m = /^\/v1\/files\/(\d+)$/.exec(u.pathname)
      const name = u.searchParams.get('filename') ?? ''
      if (
        req.headers['x-judge-data-relay-token'] !== token ||
        !m ||
        Number(m[1]) % 2 !== index ||
        !/^[1-9]\d*\.(in|out)$/.test(name)
      ) {
        res.writeHead(403).end()
        return
      }
      const dir = path.join(root, m[1]),
        file = path.join(dir, name)
      if (req.method === 'GET') {
        const bytes = await fs.readFile(file)
        res.writeHead(200, { 'content-length': bytes.length, 'x-content-sha256': hash(bytes) }).end(bytes)
      } else if (req.method === 'POST') {
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of req) {
          const part = Buffer.from(chunk)
          size += part.length
          assert(size <= 1024)
          chunks.push(part)
        }
        const bytes = Buffer.concat(chunks)
        await fs.mkdir(dir, { recursive: true, mode: 0o700 })
        await fs.writeFile(file, bytes, { flag: 'wx', mode: 0o600 })
        res.writeHead(200).end(JSON.stringify({ size, sha256: hash(bytes) }))
      } else if (req.method === 'DELETE') {
        await fs.unlink(file)
        res.writeHead(204).end()
      } else res.writeHead(405).end()
    } catch (error) {
      res.writeHead((error as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 409).end()
    }
  })
}

async function main() {
  const sandbox = new URL(process.env.TRANSFER_TRIAL_SANDBOX || '')
  assert(
    process.platform === 'linux' &&
      sandbox.protocol === 'http:' &&
      sandbox.hostname === '127.0.0.1' &&
      sandbox.port &&
      !sandbox.username &&
      !sandbox.password &&
      sandbox.pathname === '/' &&
      !sandbox.search &&
      !sandbox.hash,
  )
  const cgroup = await fs.realpath(process.env.TRANSFER_TRIAL_CGROUP || '')
  assert(cgroup.startsWith('/sys/fs/cgroup/') && cgroup != '/sys/fs/cgroup')
  const memoryBytes = Number((await fs.readFile(path.join(cgroup, 'memory.max'), 'utf8')).trim())
  assert(Number.isFinite(memoryBytes) && memoryBytes >= 640 * 1024 ** 2, '演练沙箱需要至少 640 MiB 的独立内存上限')
  const judgeRoot = path.resolve(process.env.TRANSFER_TRIAL_JUDGE || '')
  await fs.access(path.join(judgeRoot, 'dist/index.js'))
  const target = isolatedTestTarget(process.env, process.cwd())
  assert(
    target.identity.schema.startsWith('e2e_transfer_') && process.env.TEST_DATABASE_URL === process.env.DATABASE_URL,
    '需要为本次演练提供独立的 e2e_transfer_* schema 和已核对的测试库身份',
  )
  assert((await fetch(sandbox.origin + '/version', { signal: AbortSignal.timeout(2000) })).ok)
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'oi-transfer-rehearsal-'))
  const root = path.join(temporary, 'home'),
    procs: ChildProcess[] = [],
    servers: Server[] = []
  let success = false
  const token = randomUUID() + randomUUID()
  Object.assign(process.env, {
    NODE_ENV: 'test',
    ENV_FILE: path.join(temporary, 'unused-env'),
    JUDGE_TOKEN: token,
    JUDGE_DATA_MODE: 'single_home_local',
    JUDGE_HOME_MODE: 'observe',
    JUDGE_FIXED_HOME_MODE: 'strict',
    JUDGE_TASK_ADMISSION_MODE: 'enforce',
    TESTDATA_INVENTORY_READY_GATE: 'enforce',
    JUDGE_LOCAL_DATA_ROOT: root,
    OI_PERSONAL_LIBRARY_ENABLED: '1',
    OI_PROBLEM_TRANSFERS_ENABLED: '1',
    SANDBOX_HOST: sandbox.origin,
    TESTDATA_DIR: path.join(temporary, 'data'),
    STORAGE_ROOT: path.join(temporary, 'uploads'),
    TESTDATA_BLOB_BACKEND: 'local',
    FILE_STORAGE_BACKEND: 'local',
    FILE_STORAGE_ROOT: path.join(temporary, 'uploads'),
    JUDGE_HOME_AGENT_API_MODE: 'in_process',
  })
  const { prisma } = await import('../../src/prisma')
  try {
    const [identity] = await prisma.$queryRaw<
      Array<{ database: string; account: string; schema: string }>
    >`SELECT current_database() AS database,current_user AS account,current_schema() AS schema`
    assertConnectedTestIdentity(target.identity, identity)
    assert.equal(
      await prisma.judgeNode.count({ where: { connected: true, lastSeenAt: { gt: new Date(Date.now() - 65_000) } } }),
      0,
      '独立 schema 已有活跃 worker，请等待上一轮断连租约到期',
    )
    assert.equal(
      await prisma.problem.count({ where: { title: { not: 'Transfer drill sum' } } }),
      0,
      '独立 schema 含演练以外的数据',
    )
    await fs.mkdir(root)
    const bootedAt = new Date()
    const runtime = createServer((_, res) => res.writeHead(404).end())
    servers.push(runtime)
    const base = await listen(runtime)
    const { initJudgeWebSocket } = await import('../../src/ws/judge')
    initJudgeWebSocket(runtime)
    for (const [i, id] of judges.entries()) {
      const key = i ? 'TENCENT' : 'ALIYUN',
        relay = localRelay(i, root, token)
      servers.push(relay)
      process.env['JUDGE_DATA_RELAY_URL_' + key] = await listen(relay)
      process.env['JUDGE_DATA_RELAY_TOKEN_' + key] = token
      const dir = path.join(temporary, id)
      await fs.mkdir(dir)
      const log = await fs.open(path.join(dir, 'worker.log'), 'w', 0o600)
      const proc = spawn(process.execPath, [path.join(judgeRoot, 'dist/index.js')], {
        cwd: dir,
        env: {
          PATH: process.env.PATH,
          HOME: dir,
          TMPDIR: dir,
          ENV_FILE: path.join(dir, 'unused-env'),
          NODE_ENV: 'test',
          JUDGE_ROOT: dir,
          JUDGE_METRICS_SNAPSHOT_PATH: path.join(dir, 'metrics.json'),
          JUDGE_ID: id,
          JUDGE_TOKEN: token,
          BACKEND_URL: base.replace('http:', 'ws:'),
          SANDBOX_HOST: sandbox.origin,
          ALLOW_LOCAL_JUDGE_FALLBACK: 'false',
          TESTDATA_DIR: path.join(dir, 'cache'),
          JUDGE_LOCAL_DATA_ROOT: root,
          JUDGE_DATA_MODE: 'single_home_local',
          CHECKER_INCLUDE_DIR: path.join(judgeRoot, 'checker-includes'),
          JUDGE_EXECUTION_CGROUP_DIR: cgroup,
          JUDGE_EXECUTION_TASK_MEMORY_BYTES: String(512 * 1024 ** 2),
          JUDGE_EXECUTION_MEMORY_RESERVE_BYTES: String(64 * 1024 ** 2),
          JUDGE_EXECUTION_SCRATCH_RESERVE_BYTES: String(32 * 1024 ** 2),
          JUDGE_DATA_VOLUME_ID: 'sandbox-volume-' + i,
          MAX_CONCURRENT: '1',
        },
        stdio: ['ignore', log.fd, log.fd],
      })
      procs.push(proc)
      await log.close()
    }
    await until(
      '固定 Judge 注册',
      async () => {
        for (const [i, p] of procs.entries()) if (p.exitCode !== null) throw new Error(judges[i] + ' 退出 ' + p.exitCode)
        return (await prisma.judgeNode.count({ where: { connected: true, lastSeenAt: { gte: bootedAt } } })) === 2
      },
      18,
    )

    const { createTestUser } = await import('../../tests/helpers/testUser')
    const pOwner = await createTestUser(),
      pAdmin = await createTestUser({ accountRole: 'super_admin' })
    const { manageJudgeNode } = await import('../../src/modules/judge/application/judge-node-management.service')
    for (const [i, judgeId] of judges.entries()) {
      const actorUserId = String(pAdmin.userId),
        reason = '接纳本轮隔离演练产生的测试数据'
      await manageJudgeNode({
        judgeId,
        actorUserId,
        reason,
        action: 'CONFIGURE_CAPACITY',
        capacity: {
          expectedDataVolumeId: 'sandbox-volume-' + i,
          expectedDataMount: os.tmpdir(),
          datasetBudgetBytes: '8388608',
          physicalReserveBytes: '1048576',
          runtimeScratchReserveBytes: '1048576',
          effectiveJudgeSlots: 1,
        },
        confirmation: { confirmed: true, judgeId, action: 'CONFIGURE_CAPACITY' },
      })
      await manageJudgeNode({
        judgeId,
        actorUserId,
        reason,
        action: 'ENABLE_NEW_HOMES',
        confirmation: { confirmed: true, judgeId, action: 'ENABLE_NEW_HOMES' },
      })
    }
    const pReceiver = await createTestUser({ organization: { role: 'school_principal' } })
    const org = pReceiver.organization!.organizationId
    const pReviewer = await createTestUser({ organization: { role: 'school_principal', organizationId: org } })
    const auth = (p: typeof pOwner) => ({
      userId: p.userId,
      username: p.user.username,
      accountRole: p.accountRole,
      ...(p.organization ? { organizationId: org, organizationRole: p.organization.role } : {}),
    })
    const { resolveOrganizationAuthorization } = await import('../../src/modules/authorization/capabilities')
    const authority = await resolveOrganizationAuthorization(pReceiver.userId, org, prisma)
    assert(authority)
    const owner = auth(pOwner),
      receiver = { ...auth(pReceiver), organizationCapabilities: [...authority.capabilities] },
      admin = auth(pAdmin)
    const source = await prisma.problem.create({
      data: {
        title: 'Transfer drill sum',
        description: 'Print the sum of two integers.',
        problemId: 'transfer-' + randomUUID(),
        platform: 'carits',
        ownerId: pOwner.userId,
        createdByUserId: pOwner.userId,
        personalOwnerUserId: pOwner.userId,
        libraryScope: 'personal',
        libraryKey: 'personal:' + pOwner.userId,
      },
    })
    const { ensureJudgeLocalUploadHome, streamJudgeLocalTestdata } = await import(
      '../../src/modules/judge/application/judge-local-data-relay.service'
    )
    const { reserveNumericTestdataBatch } = await import('../../src/modules/testdata/application/testdata.service')
    const { replaceTestSetSlot, resolveConfigSpec, processTestSetWriters } = await import(
      '../../src/modules/problem/problem.testset-slot.service'
    )
    await ensureJudgeLocalUploadHome(source.id, String(pOwner.userId))
    const cases = []
    for (const [ordinal, stdin, stdout] of [
      [1, '2 3\n', '5\n'],
      [2, '1 7\n', '8\n'],
    ] as const) {
      const kind = ordinal === 1 ? 'official' : 'sample'
      const names = [ordinal + '.in', ordinal + '.out'],
        files = await reserveNumericTestdataBatch(String(source.id), names)
      for (const [i, entry] of files.entries()) {
        const bytes = Buffer.from(i ? stdout : stdin),
          req = Object.assign(Readable.from([bytes]), { headers: { 'content-length': String(bytes.length) } })
        await streamJudgeLocalTestdata(
          String(source.id),
          names[i],
          req as unknown as Request,
          false,
          String(pOwner.userId),
          kind,
          entry,
        )
      }
      cases.push({ input: files[0].filename, output: files[1].filename, source: kind })
    }
    const config = JSON.stringify({ mode: 'acm', cases, time: '1s', memory: '128MB' })
    const spec = await resolveConfigSpec(source.id, config)
    await replaceTestSetSlot({
      problemId: source.id,
      slot: 'STABLE',
      spec,
      baseConfigText: config,
      expectedFencingToken: 0,
      source: 'admin_edit',
      sourceId: randomUUID(),
      requestedBy: String(owner.userId),
    })
    await until('来源 STABLE', async () => {
      await processTestSetWriters({ problemId: source.id })
      return Boolean(
        await prisma.problemTestSetSlot.findFirst({
          where: { problemId: source.id, slot: 'STABLE', fencingToken: { gt: 0 } },
        }),
      )
    })
    const { previewTransfer, createTransfer, actOnTransfer, transferDetail } = await import(
      '../../src/modules/problem/problem-transfer.service'
    )
    const { requestExportGrant, decideExportGrant } = await import('../../src/modules/problem/problem-transfer-grants')
    const { runProblemTransfer } = await import('../../src/modules/problem/problem-transfer-worker')
    const intent = {
      sourceProblemId: source.id,
      targetScope: 'organization',
      targetOrganizationId: org,
      mode: 'COPY',
      profile: 'EVALUATABLE',
    } as const
    const { updateProblem } = await import('../../src/modules/problem/application/problem-crud.service')
    const draft = await prisma.problem.findUniqueOrThrow({ where: { id: source.id } })
    await updateProblem(owner, String(source.id), { status: 'active', expectedUpdatedAt: draft.updatedAt.toISOString() })
    const current = await prisma.problem.findUniqueOrThrow({ where: { id: source.id } })
    const grant = await requestExportGrant(owner, source.id, {
      ...intent,
      actorUserId: owner.userId,
      expectedAssetRevision: current.assetRevision,
      rightsBasis: 'original',
      rightsEvidence: '本次演练的原创题面与两组数据均由固定夹具生成，明确授权复制到隔离演练组织。',
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    })
    await decideExportGrant(admin, source.id, grant.id, 'review')
    const preview = await previewTransfer(owner, intent)
    assert(preview.allowed, preview.blockers.join(' / '))
    const t = await createTransfer(owner, { ...intent, clientRequestId: randomUUID(), manifestHash: preview.manifestHash })
    await runProblemTransfer(t.id)
    await actOnTransfer(receiver, t.id, 'accept', (await transferDetail(receiver, t.id)).revision)
    const std = '#include <iostream>\nint main(){long long a,b; if(std::cin>>a>>b) std::cout<<(a+b)<<"\\n";}\n'
    let programChecked = false
    await until(
      '目标交付与实机验证',
      async () => {
        await runProblemTransfer(t.id)
        const task = await prisma.problemTransfer.findUniqueOrThrow({ where: { id: t.id } })
        if (task.status === 'RETRYABLE_FAILED') throw new Error('转移失败 ' + task.issue)
        if (task.targetProblemId) await processTestSetWriters({ problemId: task.targetProblemId })
        if (task.status === 'WAITING_TARGET_ACTION' && task.stage === 'PROGRAM_REVIEW') {
          assert(!programChecked, '目标程序已验证仍被要求补证 ' + task.issue)
          const problemId = String(task.targetProblemId)
          const programs = await import('../../src/modules/problem/problem.judge-program.service')
          const added = await programs.createJudgeProgram({
            user: receiver,
            problemId,
            kind: 'standard',
            language: 'cpp17',
            name: 'Sum',
            source: std,
            fixtures: [{ name: 'small', stdin: '2 3\n', expectedExitCode: 0, expectedStdout: '5\n' }],
          })
          const data = {
            user: receiver,
            problemId,
            programId: String(added.program.id),
            versionId: String(added.version.id),
          }
          for (const op of [programs.compileJudgeProgramVersion, programs.preflightJudgeProgramVersion]) {
            const job = await op(data)

            await until('目标题程序 ' + job.mode, async () => {
              const j = await prisma.problemJudgeProgramVerificationJob.findUniqueOrThrow({ where: { id: job.id } })
              assert(!['failed', 'cancelled'].includes(j.status), '程序任务 ' + j.mode + ' ' + j.status)

              return j.status === 'completed'
            })
          }
          const { submitProblemJudgeProgramReview, decideProblemJudgeProgramReview } = await import(
            '../../src/modules/problem/problem-contributor-access'
          )
          const review = await submitProblemJudgeProgramReview(receiver, problemId, data.programId, data.versionId)
          await decideProblemJudgeProgramReview(
            auth(pReviewer),
            problemId,
            review.id,
            'approved',
            '隔离演练组织复核标准程序与两组输入输出',
          )
          await programs.updateJudgeProgram({ ...data, currentVersionId: data.versionId })
          programChecked = true
          await actOnTransfer(receiver, t.id, 'retry', (await transferDetail(receiver, t.id)).revision)
        }
        return task.status === 'AWAITING_COMMIT'
      },
      180,
    )
    await actOnTransfer(receiver, t.id, 'commit', (await transferDetail(receiver, t.id)).revision)
    const completed = await prisma.problemTransfer.findUniqueOrThrow({ where: { id: t.id } })
    assert.equal(completed.status, 'COMPLETED')
    const { finishTerminalTransfers } = await import('../../src/modules/problem/problem-transfer-cleanup')
    await finishTerminalTransfers()
    assert.equal((await prisma.problemTransfer.findUniqueOrThrow({ where: { id: t.id } })).stage, 'FINISHED')
    const targetId = completed.targetProblemId!
    const proofs = await prisma.problemSemanticVerification.findMany({ where: { problemId: targetId, status: 'passed' } })
    const targetHome = await prisma.problemJudgeHome.findUniqueOrThrow({ where: { problemId: targetId } })
    const { parseExecutionHome } = await import('../../src/modules/judge/application/judge-home-execution.service')
    assert(
      proofs.length >= 2 &&
        proofs.every((p) => p.attempts > 0 && parseExecutionHome(p.homeIdentity)?.homeJudgeId === targetHome.judgeId),
      '缺少计分点与样例的独立真实回执',
    )
    const { submitLocalCode } = await import('../../src/modules/submission/application/submission-command.service')
    const { normalizeResult } = await import('../../src/lib/result-enum')
    const campusContext = {
      userId: receiver.userId,
      organizationRole: 'school_principal' as const,
      workspaceScope: 'campus',
      organizationId: org,
      isGlobalAdmin: false,
      authUser: receiver,
    }
    const results: Array<{ id: number; problem: number; judge: string; verdict: string }> = []
    async function verifySubmissions(
      problemId: number,
      expectedHome: string,
      context: Parameters<typeof submitLocalCode>[0],
    ) {
      for (const [code, expected, language] of [
        [std, 'Accepted', 'cpp17'],
        ['print(0)\n', 'Wrong Answer', 'python3'],
      ]) {
        const { submissionId } = await submitLocalCode(context, { problemInternalId: String(problemId), code, language })
        await until('提交 ' + submissionId, async () => {
          const { CurrentJudgeRun: run } = await prisma.submission.findUniqueOrThrow({
            where: { id: submissionId },
            select: { CurrentJudgeRun: { select: { status: true, result: true } } },
          })
          if (run?.status === 'FINALIZED') {
            assert.equal(run.result, normalizeResult(expected))
            return true
          }
          return false
        })
        const attempt = await prisma.judgeAttempt.findFirstOrThrow({
          where: { JudgeRun: { submissionId } },
          orderBy: { id: 'desc' },
        })
        assert.equal(attempt.judgeId, expectedHome)
        if (context.workspaceScope === 'personal')
          assert.equal((await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } })).isGlobalVisible, false)
        results.push({ id: submissionId, problem: problemId, judge: expectedHome, verdict: expected })
      }
    }
    await verifySubmissions(targetId, targetHome.judgeId, campusContext)
    if (process.env.TRANSFER_TRIAL_PERSONAL === '1') {
      const home = await prisma.problemJudgeHome.findUniqueOrThrow({ where: { problemId: source.id } })
      await verifySubmissions(source.id, home.judgeId, {
        userId: owner.userId,
        workspaceScope: 'personal',
        isGlobalAdmin: false,
        authUser: owner,
      })
    }
    const targetFiles = await prisma.testdataFile.findMany({
      where: { problemId: targetId },
      select: { filename: true, sha256: true, size: true },
      orderBy: { filename: 'asc' },
    })
    for (const f of targetFiles)
      assert.equal(hash(await fs.readFile(path.join(root, String(targetId), f.filename))), f.sha256)
    if (process.env.TRANSFER_TRIAL_PLATFORM === '1')
      await (await import('./verify-platform-transfer-admissions')).verifyPlatformTransferAdmissions()
    success = true
    console.log(
      JSON.stringify({
        transfer: t.id,
        source: source.id,
        target: targetId,
        stage: completed.status,
        privateJudgeProofs: proofs.length,
        submissions: results,
        targetFiles,
      }),
    )
  } catch (e) {
    for (const id of judges) {
      const log = await fs.readFile(path.join(temporary, id, 'worker.log'), 'utf8').catch(() => '')
      console.error(
        id,
        log
          .split('\n')
          .filter((l) => l && !l.includes(token) && !l.trim().startsWith('at '))
          .slice(-12)
          .join('\n'),
      )
    }
    throw e
  } finally {
    await Promise.all(
      procs.map(async (c) => {
        if (c.exitCode !== null || c.signalCode !== null) return
        const closed = once(c, 'exit')
        c.kill('SIGTERM')
        await Promise.race([closed, wait(3000)])
        if (c.exitCode === null && c.signalCode === null) {
          c.kill('SIGKILL')
          await closed
        }
      }),
    )
    for (const server of servers) {
      server.closeAllConnections()
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    await prisma.$disconnect()
    if (process.env.TRANSFER_TRIAL_KEEP_DATA === '1' && success) console.log('TRANSFER_TRIAL_ROOT=' + temporary)
    else await fs.rm(temporary, { recursive: true, force: true })
  }
}
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.stack : e)
    process.exit(1)
  },
)
