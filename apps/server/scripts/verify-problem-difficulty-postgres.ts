import './reject-direct-test-database'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { Client } from 'pg'
import { config } from 'dotenv'
import type { JwtPayload } from '@oi-manager/shared'

async function main() {
  if (!process.env.OI_SOURCE_ENV) throw new Error('必须显式指定连接设置文件 OI_SOURCE_ENV')
  config({ path: process.env.OI_SOURCE_ENV })
  const url = new URL(process.env.DATABASE_URL || '')
  const schema = `e2e_difficulty_${Date.now()}_${process.pid}`
  if (!/^e2e_difficulty_\d+_\d+$/.test(schema)) throw new Error('拒绝非隔离 schema')
  url.searchParams.set('schema', schema)
  process.env.DATABASE_URL = url.toString(); process.env.NODE_ENV = 'test'; process.env.APP_ENV = 'test'
  mkdirSync('.run', { recursive: true })
  // 固定迁移前基线，仅生成隔离验收用的临时 Schema；不触碰仓库源码或默认数据库。
  const baseline = spawnSync('git', ['show', 'e266ddd9:apps/server/prisma/schema.prisma'], { cwd: '../..', encoding: 'utf8' })
  assert.equal(baseline.status, 0)
  const baselinePath = path.resolve('.run/difficulty-baseline.prisma')
  writeFileSync(baselinePath, baseline.stdout)
  const push = spawnSync('pnpm', ['exec', 'prisma', 'db', 'push', '--skip-generate', '--schema', baselinePath], { encoding: 'utf8', env: process.env })
  if (push.status !== 0) throw new Error('迁移前基线初始化失败：' + push.stderr.slice(-2000))
  const pgUrl = new URL(url); pgUrl.searchParams.delete('schema')
  const client = new Client({ connectionString: pgUrl.toString() })
  await client.connect()
  await client.query(`SET search_path TO "${schema}"`)
  assert.equal((await client.query('SELECT current_schema() AS scope')).rows[0].scope, schema)
  const { prisma } = await import('../src/prisma')
  let safe = false
  try {
    assert.equal((await prisma.$queryRaw<Array<{ scope: string }>>`SELECT current_schema() AS scope`)[0].scope, schema); safe = true
    const oldUser = await client.query(`INSERT INTO "User" (username,"passwordHash",role,"updatedAt") VALUES ('difficulty-author','not-a-login-secret','platform_admin',now()) RETURNING id`)
    const ownerId = oldUser.rows[0].id
    const oldProblem = await client.query(`INSERT INTO "Problem" (platform,"problemId",title,"ownerId",difficulty,status,"updatedAt") VALUES ('luogu','P1000','隔离迁移题',$1,'入门','published',now()) RETURNING id`, [ownerId])
    const problemId = oldProblem.rows[0].id
    await client.query(`INSERT INTO "Submission" ("userId",oj,"problemId",language,code,"codeLength","submitMethod") VALUES ($1,'luogu','P1000','cpp','int main(){}',12,'local')`, [ownerId])
    const before = await client.query('SELECT * FROM "Submission" ORDER BY id')
    await client.query('BEGIN')
    await client.query(readFileSync('prisma/migrations/20261025180000_problem_difficulty_v1/migration.sql', 'utf8'))
    await client.query('COMMIT')
    const migrated = await prisma.problem.findUniqueOrThrow({ where: { id: problemId } })
    assert.equal(migrated.difficulty, '入门'); assert.equal(migrated.difficultyLegacy, '入门'); assert.equal(migrated.difficultyStatus, 'PENDING')
    assert.equal((migrated.difficultyExternalRatings as Record<string, { value: string }>).luogu.value, '入门')
    const { difficultyBasisHash, evaluateProblemDifficulty, readProblemDifficulty, readDifficultyStandard } = await import('../src/modules/problem/problem-difficulty.service')
    const owner = { userId: ownerId, username: 'difficulty-author', accountRole: 'platform_admin', workspaceMode: 'platform' } as JwtPayload
    const evidence = { knowledge: '整数运算', modeling: '按题意直接相加', implementation: '读取整数输出和', representativeSolution: '读入a和b，输出a+b', complexity: '时间O(1)，空间O(1)', simplerAlternativeChecked: true }
    const body = { action: 'CONFIRM', level: 'D1', expectedRevision: 0, expectedBasisHash: difficultyBasisHash(migrated), evidence, method: 'MANUAL', reason: '仅隔离数据库验收，不是真实题目校准', idempotencyKey: 'isolated-difficulty-confirm' }
    const confirmed = await Promise.all([evaluateProblemDifficulty(owner, problemId, body), evaluateProblemDifficulty(owner, problemId, body)])
    assert.equal(confirmed[0].difficulty, 'D1'); assert.equal(confirmed[1].difficulty, 'D1')
    assert.equal(await prisma.problemDifficultyEvaluation.count({ where: { problemId } }), 1)
    const record = await prisma.problemDifficultyEvaluation.findFirstOrThrow({ where: { problemId } })
    assert.equal((record.beforeSnapshot as { difficulty: string }).difficulty, '入门')
    assert.equal((record.afterSnapshot as { difficulty: string }).difficulty, 'D1')
    await assert.rejects(prisma.problemDifficultyEvaluation.update({ where: { id: record.id }, data: { reason: '不能覆盖' } }))
    await assert.rejects(prisma.problemDifficultyEvaluation.delete({ where: { id: record.id } }))
    await assert.rejects(prisma.user.delete({ where: { id: ownerId } }))
    await assert.rejects(prisma.problem.update({ where: { id: problemId }, data: { difficulty: 'D15' } }))
    await assert.rejects(evaluateProblemDifficulty(owner, problemId, { ...body, idempotencyKey: 'isolated-stale-revision' }))
    await assert.rejects(evaluateProblemDifficulty(owner, problemId, { ...body, expectedRevision: 1, level: 'D2' }))
    const { publicDifficulty, difficultyFilter } = await import('../src/modules/problem/problem-difficulty-policy')
    assert.equal(publicDifficulty(await prisma.problem.findUniqueOrThrow({ where: { id: problemId } })), 'D1')
    assert.equal(await prisma.problem.count({ where: difficultyFilter({ difficultyMin: 'D0', difficultyMax: 'D2' }) }), 1)
    assert.equal(await prisma.problem.count({ where: difficultyFilter({ difficultyPending: 'true' }) }), 0)
    const afterConfirm = await prisma.problem.findUniqueOrThrow({ where: { id: problemId } })
    const reviewBody = { ...body, action: 'REVIEW_REQUIRED', level: null, expectedRevision: 1, expectedBasisHash: difficultyBasisHash(afterConfirm), idempotencyKey: 'isolated-review-required' }
    await evaluateProblemDifficulty(owner, problemId, reviewBody)
    assert.equal((await readProblemDifficulty(owner, problemId)).difficulty, null)
    assert.equal(await prisma.problem.count({ where: difficultyFilter({ difficultyPending: 'true' }) }), 1)
    const readerUser = await prisma.user.create({ data: { username: 'difficulty-reader', passwordHash: 'not-a-secret', role: 'user' } })
    const reader = { userId: readerUser.id, username: readerUser.username, accountRole: 'user', workspaceMode: 'personal' } as JwtPayload
    const read = await readProblemDifficulty(reader, problemId)
    assert.equal(read.canEvaluate, false); assert.equal(read.legacyValue, undefined)
    await assert.rejects(evaluateProblemDifficulty(reader, problemId, { ...body, expectedRevision: 2, idempotencyKey: 'isolated-no-permission' }))
    assert.equal((await readDifficultyStandard()).status, 'DRAFT')
    assert.deepEqual((await client.query('SELECT * FROM "Submission" ORDER BY id')).rows, before.rows)
    assert.equal(await prisma.judgeRun.count(), 0)
    console.log(JSON.stringify({ schema, passed: ['正式迁移旧值保留', '外部来源保留', '并发幂等', '评价前后快照', '评价禁止修改删除', '历史主体删除拒绝', '非法等级拒绝', '编辑版本冲突', '幂等内容冲突', '区间筛选', '待评定筛选', '需复核不公开旧结论', '普通用户无审核权限', '标准未伪造发布', '历史提交逐字段不变', '未创建评测任务'] }, null, 2))
  } finally {
    await prisma.$disconnect()
    if (safe && /^e2e_difficulty_\d+_\d+$/.test(schema)) await client.query(`DROP SCHEMA "${schema}" CASCADE`)
    await client.end()
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : '隔离难度验收失败'); process.exitCode = 1 })
