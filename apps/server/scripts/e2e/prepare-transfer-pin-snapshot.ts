/** 接在 verify-fixed-judge-transfer.ts 成功演练之后，冻结一份等待他人接收的实际副本，用于校验活跃 pin 的恢复。 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { JwtPayload } from '@oi-manager/shared'
import { assertConnectedTestIdentity, isolatedTestTarget } from '../../tests/helpers/test-database-safety'

async function main() {
  const [schema, fixtureDir, completedId] = process.argv.slice(2)
  assert(process.platform === 'linux' && /^e2e_transfer_[a-z0-9_]+$/.test(schema))
  assert(
    /^\/tmp\/oi-transfer-rehearsal-[A-Za-z0-9]+$/.test(fixtureDir) &&
      (await fs.realpath(fixtureDir)) === fixtureDir,
  )
  assert(/^[a-f0-9-]{36}$/.test(completedId))
  const base = isolatedTestTarget(process.env, process.cwd())
  assert.equal(base.identity.database, 'oi_manager_test_library_verified')
  const database = new URL(base.url)
  database.searchParams.set('schema', schema)
  const identity = { ...base.identity, schema }
  Object.assign(process.env, {
    DATABASE_URL: database.href,
    TEST_DATABASE_URL: database.href,
    TEST_DATABASE_IDENTITY: JSON.stringify(identity),
    ENV_FILE: path.join(fixtureDir, 'unused-env'),
    NODE_ENV: 'test',
    JUDGE_DATA_MODE: 'single_home_local',
    TESTDATA_BLOB_BACKEND: 'local',
    TESTDATA_DIR: path.join(fixtureDir, 'data'),
    STORAGE_ROOT: path.join(fixtureDir, 'uploads'),
    OI_PROBLEM_TRANSFERS_ENABLED: '1',
    OI_PERSONAL_LIBRARY_ENABLED: '1',
  })
  const { prisma } = await import('../../src/prisma')
  const relaySecret = randomUUID()
  const relay = createServer()
  try {
    const [actual] = await prisma.$queryRaw<
      Array<{ database: string; account: string; schema: string }>
    >`SELECT current_database() AS database,current_user AS account,current_schema() AS schema`
    assertConnectedTestIdentity(identity, actual)
    assert.equal(await prisma.problem.count(), 2)
    assert.equal(await prisma.user.count(), 4)
    const completed = await prisma.problemTransfer.findUniqueOrThrow({ where: { id: completedId } })
    assert.equal(completed.status, 'COMPLETED')
    assert.equal(completed.stage, 'FINISHED')
    const source = await prisma.problem.findUniqueOrThrow({ where: { id: completed.sourceProblemId } })
    assert.equal(source.title, 'Transfer drill sum')
    assert.equal(source.libraryScope, 'personal')
    const actor = async (id: number): Promise<JwtPayload> => {
      const { username, role } = await prisma.user.findUniqueOrThrow({
        where: { id },
        select: { username: true, role: true },
      })
      assert(role === 'user' || role === 'super_admin')
      return { userId: id, username, accountRole: role }
    }
    const owner = await actor(source.personalOwnerUserId!)
    const admin = await actor((await prisma.user.findFirstOrThrow({ where: { role: 'super_admin' } })).id)
    const recipient = await prisma.user.findFirstOrThrow({
      where: { role: 'user', id: { not: owner.userId } },
      orderBy: { id: 'asc' },
    })
    const home = await prisma.problemJudgeHome.findUniqueOrThrow({ where: { problemId: source.id } })
    assert.equal(home.judgeId, 'tencent-judge-2')
    const allowed = new Map(
      (await prisma.testdataFile.findMany({ where: { problemId: source.id } })).map((f) => [f.filename, f]),
    )
    assert.equal(allowed.size, 4)
    relay.on('request', async (req, res) => {
      try {
        const url = new URL(req.url ?? '', 'http://localhost')
        const name = url.searchParams.get('filename') ?? ''
        const file = allowed.get(name)
        if (
          req.method !== 'GET' ||
          req.headers['x-judge-data-relay-token'] !== relaySecret ||
          url.pathname !== '/v1/files/' + source.id ||
          !/^[1-9]\d*\.(in|out)$/.test(name) ||
          !file
        ) {
          res.writeHead(403).end()
          return
        }
        const filename = path.join(fixtureDir, 'home', String(source.id), name)
        assert.equal(await fs.realpath(filename), filename)
        const data = await fs.readFile(filename)
        assert.equal(createHash('sha256').update(data).digest('hex'), file.sha256)
        res.writeHead(200, { 'content-length': data.length, 'x-content-sha256': file.sha256! }).end(data)
      } catch {
        res.writeHead(409).end()
      }
    })
    relay.listen(0, '127.0.0.1')
    await once(relay, 'listening')
    process.env.JUDGE_DATA_RELAY_URL_TENCENT = 'http://127.0.0.1:' + (relay.address() as AddressInfo).port
    process.env.JUDGE_DATA_RELAY_TOKEN_TENCENT = relaySecret
    const { requestExportGrant, decideExportGrant } = await import(
      '../../src/modules/problem/problem-transfer-grants'
    )
    const { previewTransfer, createTransfer } = await import('../../src/modules/problem/problem-transfer.service')
    const { runProblemTransfer } = await import('../../src/modules/problem/problem-transfer-worker')
    const target = {
      mode: 'COPY' as const,
      targetScope: 'personal' as const,
      targetUserId: recipient.id,
      profile: 'EVALUATABLE' as const,
    }
    let held = await prisma.problemTransfer.findFirst({
      where: {
        sourceProblemId: source.id,
        actorUserId: owner.userId,
        targetKey: 'personal:' + recipient.id,
        mode: 'COPY',
        profile: 'EVALUATABLE',
      },
    })
    if (!held) {
      const grant = await requestExportGrant(owner, source.id, {
        ...target,
        actorUserId: owner.userId,
        expectedAssetRevision: source.assetRevision,
        rightsBasis: 'original',
        rightsEvidence: '原创测试夹具授权给指定的接收用户，用于隔离备份恢复校验。',
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      })
      await decideExportGrant(admin, source.id, grant.id, 'review')
      const intent = { ...target, mode: 'COPY' as const, sourceProblemId: source.id, exportGrantId: grant.id }
      const preview = await previewTransfer(owner, intent)
      assert(preview.allowed, preview.blockers.join(' / '))
      const transfer = await createTransfer(owner, {
        ...intent,
        manifestHash: preview.manifestHash,
        clientRequestId: randomUUID(),
      })
      held = await prisma.problemTransfer.findUniqueOrThrow({ where: { id: transfer.id } })
    }
    await runProblemTransfer(held.id)
    const status = await prisma.problemTransfer.findUniqueOrThrow({ where: { id: held.id } })
    const pins = await prisma.blobReference.count({ where: { ownerType: 'problem_transfer', ownerId: held.id } })
    assert.equal(status.status, 'AWAITING_APPROVAL')
    assert.equal(status.targetProblemId, null)
    assert.equal(pins, 4)
    console.log(JSON.stringify({ pendingTransfer: held.id, pins }))
  } finally {
    relay.closeAllConnections()
    if (relay.listening) await new Promise<void>((resolve) => relay.close(() => resolve()))
    await prisma.$disconnect()
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : '未能冻结试验快照')
  process.exitCode = 1
})
