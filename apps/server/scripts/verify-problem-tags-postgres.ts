import './reject-direct-test-database'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { config } from 'dotenv'
import type { JwtPayload } from '@oi-manager/shared'

async function main() {
  if (!process.env.OI_SOURCE_ENV) throw new Error('必须显式指定 OI_SOURCE_ENV，只用于读取连接设置')
  config({ path: process.env.OI_SOURCE_ENV })
  const source = new URL(process.env.DATABASE_URL || '')
  const schema = 'e2e_problem_tags_' + Date.now() + '_' + process.pid
  source.searchParams.set('schema', schema)
  process.env.DATABASE_URL = source.toString()
  process.env.NODE_ENV = 'test'
  process.env.APP_ENV = 'test'
  if (!/^e2e_problem_tags_\d+_\d+$/.test(schema)) throw new Error('拒绝非隔离 schema')
  const prepared = spawnSync('pnpm', ['exec', 'prisma', 'db', 'push', '--skip-generate'], { cwd: process.cwd(), env: process.env, stdio: 'pipe', encoding: 'utf8' })
  if (prepared.status !== 0) throw new Error('隔离 schema 初始化失败（未修改默认 schema）')
  const { prisma } = await import('../src/prisma')
  let safe = false
  try {
    const scope = await prisma.$queryRaw<Array<{ scope: string }>>`SELECT current_schema() AS scope`
    assert.equal(scope[0]?.scope, schema)
    safe = true
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION "problem_tag_evaluation_immutable"() RETURNS TRIGGER AS $tag_eval$ BEGIN RAISE EXCEPTION 'ProblemTagEvaluationRecord is append-only'; END; $tag_eval$ LANGUAGE plpgsql`)
    await prisma.$executeRawUnsafe(`CREATE TRIGGER "ProblemTagEvaluationRecord_prevent_mutation" BEFORE UPDATE OR DELETE ON "ProblemTagEvaluationRecord" FOR EACH ROW EXECUTE FUNCTION "problem_tag_evaluation_immutable"()`)
    const { mutateAdminTaxonomy, mutateAdminTag } = await import('../src/modules/problem/problem-tags-admin.service')
    const { proposeProblemTag, evaluateProblemTag, listProblemTagsForProblem } = await import('../src/modules/problem/problem-tags.service')
    const { buildProblemTagFilter } = await import('../src/modules/problem/problem-tag-filter')
    const users = await Promise.all(['author', 'reviewer', 'reader'].map(username => prisma.user.create({ data: { username: 'tags-isolated-' + username, passwordHash: 'not-a-login-secret', role: username === 'reader' ? 'user' : 'platform_admin' } })))
    const [author, reviewer, reader] = users.map(row => ({ userId: row.id, username: row.username, accountRole: row.role, workspaceMode: row.role === 'user' ? 'personal' : 'platform' }) as JwtPayload)
    const reason = '隔离 PostgreSQL 验收，不是正式人工审核'
    let taxonomy = await mutateAdminTaxonomy(author, null, { action: 'create', input: { version: 'isolated-v1', reason, idempotencyKey: 'isolated-taxonomy-create', definitionSnapshot: { title: '隔离验收', description: reason, dimensions: ['K', 'S', 'T', 'P', 'Q', 'L'].map(dimension => ({ dimension, name: dimension, definition: reason })) as never } } })
    let tag = await mutateAdminTag(author, null, { action: 'create', input: { taxonomyId: taxonomy.id, code: 'Q.ISOLATED', dimension: 'Q', parentId: null, name: '隔离计数', nameEn: null, definition: '统计满足给定条件的对象数量', inclusionCriteria: '题面明确询问合法方案的数量', exclusionCriteria: '不将最优化目标混为计数目标', confusableWith: [], examples: ['统计合法数对数量'], reason, idempotencyKey: 'isolated-tag-create' } })
    assert.ok('status' in tag)
    tag = await mutateAdminTag(author, tag.id, { action: 'activate', input: { reason, expectedUpdatedAt: tag.updatedAt.toISOString(), idempotencyKey: 'isolated-tag-activate' } })
    taxonomy = await mutateAdminTaxonomy(author, taxonomy.id, { action: 'publish', input: { reason, expectedUpdatedAt: taxonomy.updatedAt.toISOString(), idempotencyKey: 'isolated-taxonomy-publish' } })
    const problem = await prisma.problem.create({ data: { platform: 'carits', problemId: '1000', title: '隔离计数题', ownerId: author.userId, ownerType: 'admin', status: 'published', visibility: 'public', libraryScope: 'platform' } })
    await assert.rejects(proposeProblemTag(reader, problem.id, { tagId: tag.id, role: 'SECONDARY', source: 'MANUAL', evidence: { statement: '统计数对' }, idempotencyKey: 'isolated-reader-denied' }))
    const proposal = { tagId: tag.id, role: 'SECONDARY', source: 'IMPORTED', evidence: { statement: '题面要求统计满足条件的数对数量' }, idempotencyKey: 'isolated-proposal-once' }
    const assignment = await proposeProblemTag(author, problem.id, proposal)
    const repeated = await proposeProblemTag(author, problem.id, proposal)
    assert.equal(assignment.id, repeated.id)
    assert.equal(await prisma.problemTagAssignment.count(), 1)
    assert.equal(await prisma.problemTagEvaluationRecord.count({ where: { assignmentId: assignment.id } }), 1)
    const review = { decision: 'APPROVED', expectedUpdatedAt: assignment.updatedAt.toISOString(), checklist: Object.fromEntries(['dimensionCorrect', 'definitionMatches', 'evidenceSufficient', 'noDuplicate', 'noDifficultyLeak', 'notAlternativeRequired'].map(key => [key, true])), reason, idempotencyKey: 'isolated-review-once' }
    await assert.rejects(evaluateProblemTag(author, problem.id, assignment.id, review), error => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'TAG_SELF_REVIEW_FORBIDDEN'))
    await assert.rejects(evaluateProblemTag(reviewer, problem.id, assignment.id, { ...review, expectedUpdatedAt: '2000-01-01T00:00:00.000Z' }))
    await evaluateProblemTag(reviewer, problem.id, assignment.id, review)
    await evaluateProblemTag(reviewer, problem.id, assignment.id, review)
    const rows = await listProblemTagsForProblem(reader, problem.id)
    assert.equal(rows.assignments.length, 1)
    const filters = await buildProblemTagFilter(prisma, { tagQ: String(tag.id) })
    assert.equal(await prisma.problem.count({ where: { AND: filters } }), 1)
    const records = await prisma.problemTagEvaluationRecord.findMany({ where: { assignmentId: assignment.id } })
    assert.equal(records.length, 2)
    await assert.rejects(prisma.problemTagEvaluationRecord.update({ where: { id: records[0].id }, data: { reason: '不允许覆盖' } }))
    await assert.rejects(prisma.problemTagEvaluationRecord.delete({ where: { id: records[0].id } }))
    await assert.rejects(prisma.problemTag.create({ data: { taxonomyId: taxonomy.id, code: 'Q.ISOLATED', dimension: 'Q', name: '重复', definition: reason, inclusionCriteria: reason, exclusionCriteria: reason, createdBy: author.userId, updatedBy: author.userId } }))
    const { autoGenerateProblemTags } = await import('../src/modules/problem/problem-tags-auto.service')
    let autoTag = await mutateAdminTag(author, null, { action: 'create', input: { taxonomyId: taxonomy.id, code: 'Q.COUNT', dimension: 'Q', parentId: null, name: '计数', nameEn: null, definition: '统计满足给定条件的对象数量', inclusionCriteria: '题面明确询问合法方案的数量', exclusionCriteria: '不将最优化目标混为计数目标', confusableWith: [], examples: ['统计合法数对数量'], reason, idempotencyKey: 'isolated-auto-tag-create' } })
    autoTag = await mutateAdminTag(author, autoTag.id, { action: 'activate', input: { reason, expectedUpdatedAt: autoTag.updatedAt.toISOString(), idempotencyKey: 'isolated-auto-tag-activate' } })
    await prisma.problem.update({ where: { id: problem.id }, data: { description: 'Count the number of valid pairs.' } })
    await assert.rejects(autoGenerateProblemTags(reader, problem.id))
    const pilot = await proposeProblemTag(author, problem.id, { tagId: autoTag.id, role: 'SECONDARY', source: 'IMPORTED', evidence: { statement: 'Count the number of valid pairs.', importRuleVersion: 'pilot-text-v1' }, idempotencyKey: 'isolated-auto-pilot' })
    const generated = await Promise.all([autoGenerateProblemTags(author, problem.id), autoGenerateProblemTags(author, problem.id)])
    assert.equal(generated.reduce((sum, item) => sum + item.generated.length, 0), 1)
    const visible = await listProblemTagsForProblem(reader, problem.id)
    assert.equal(visible.assignments.find(item => item.tagId === autoTag.id)?.status, 'APPROVED')
    assert.equal(await prisma.problemTagEvaluationRecord.count({ where: { assignmentId: pilot.id, evaluatorRole: 'automatic' } }), 1)
    const automatic = await prisma.problemTagEvaluationRecord.findFirstOrThrow({ where: { assignmentId: pilot.id, evaluatorRole: 'automatic' } })
    assert.equal((automatic.beforeSnapshot as { status: string }).status, 'PROPOSED')
    assert.equal((automatic.afterSnapshot as { status: string }).status, 'APPROVED')
    await assert.rejects(prisma.problemTagEvaluationRecord.update({ where: { id: automatic.id }, data: { reason: '不允许覆盖自动记录' } }))
    const filtered = await buildProblemTagFilter(prisma, { tagQ: String(autoTag.id) })
    assert.equal(await prisma.problem.count({ where: { AND: filtered } }), 1)
    console.log(JSON.stringify({ schema, status: 'passed', checks: ['字典审计与发布', '未授权候选拒绝', '提案与审核幂等', '自审拒绝', '旧版本拒绝', '真实筛选', '评价禁止修改和删除', '唯一约束', '自动生成权限', '旧试点转正式', '并发自动生成幂等', '自动标签普通读者与筛选可见', '自动评价前后快照及不可变'], productionWrites: false }))
  } finally {
    if (safe) await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`)
    await prisma.$disconnect()
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : '隔离验收失败'); process.exitCode = 1 })
