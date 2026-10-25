import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProblemTagAdminContracts as C } from '@oi-manager/contracts'
import type { JwtPayload } from '@oi-manager/shared'

const h = vi.hoisted(() => {
  type Row = Record<string, any>
  class DbError extends Error { constructor(public code: string) { super(code) } }
  let state = { versions: [] as Row[], tags: [] as Row[], sources: [] as Row[], assignments: [] as Row[], audits: [] as Row[] }
  let depth = 0
  const writes: string[] = []
  const flags = { auditFailure: false, sourceFailure: false }
  function matches(row: Row, where: Row = {}): boolean {
    return Object.entries(where).every(([key, value]) => {
      if (key === 'rawMetadata') {
        const request = (value as Row).array_contains[0].idempotencyKey
        return row.rawMetadata?.importHistory?.some((entry: Row) => entry.idempotencyKey === request) || false
      }
      if (key.includes('_')) return matches(row, value as Row)
      if (value && typeof value === 'object') {
        if ('gt' in value) return row[key] > (value as Row).gt
        return matches(row[key] || {}, value as Row)
      }
      return row[key] === value
    })
  }
  function delegate(model: keyof typeof state) {
    return {
      findFirst: vi.fn(async ({ where }: Row) => state[model].find(row => matches(row, where)) || null),
      findUnique: vi.fn(async ({ where }: Row) => state[model].find(row => matches(row, where)) || null),
      findMany: vi.fn(async ({ where = {}, take }: Row) => state[model].filter(row => matches(row, where)).sort((a, b) => a.id - b.id).slice(0, take)),
      create: vi.fn(async ({ data }: Row) => {
        if (!depth) throw new Error('写入未使用事务')
        writes.push(model)
        if (model === 'audits' && flags.auditFailure) throw new Error('模拟评价失败')
        const row = { id: Math.max(0, ...state[model].map(item => item.id)) + 1, mappedTagId: null, ...data }
        state[model].push(row); return row
      }),
      update: vi.fn(async ({ where, data }: Row) => {
        if (!depth) throw new Error('写入未使用事务')
        writes.push(model)
        if (model === 'sources' && flags.sourceFailure) throw new Error('模拟来源审计失败')
        const index = state[model].findIndex(row => matches(row, where))
        if (index < 0) throw new DbError('P2025')
        state[model][index] = { ...state[model][index], ...data }; return state[model][index]
      }),
    }
  }
  const client = {
    problemSolutionVersion: delegate('versions'), problemTag: delegate('tags'), problemTagSource: delegate('sources'),
    problemTagAssignment: delegate('assignments'), problemTagEvaluationRecord: delegate('audits'),
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => {
      const backup = structuredClone(state); depth++
      try { return await work(client) } catch (error) { state = backup; throw error } finally { depth-- }
    }),
  }
  return { client, flags, writes, DbError, state: () => state, reset: () => {
    state = { versions: [], tags: [], sources: [], assignments: [], audits: [] }; depth = 0; writes.length = 0
    flags.auditFailure = false; flags.sourceFailure = false
  } }
})
vi.mock('../src/prisma', () => ({ prisma: h.client }))
vi.mock('@prisma/client', () => ({ Prisma: { JsonNull: null, TransactionIsolationLevel: { Serializable: 'Serializable', RepeatableRead: 'RepeatableRead' }, PrismaClientKnownRequestError: h.DbError } }))
vi.mock('../src/middleware/auth', () => ({ authenticate: vi.fn((_req, _res, next) => next()), authorize: vi.fn(() => (_req: unknown, _res: unknown, next: () => void) => next()) }))
import { auditLegacyTags, importLegacyTag, legacyRawTags } from '../src/modules/problem/problem-tags-admin.service'
import { problemTagAdminRouter } from '../src/modules/problem/problem-tags-admin.routes'

const admin = { userId: 7, accountRole: 'platform_admin' } as JwtPayload
function version(id = 1, algorithmTags: unknown = [' DP ', '图论']) {
  return { id, status: 'PUBLISHED', algorithmTags, contentMarkdown: '  ## 题解\n设状态表示前缀最优值，根据上一步状态计算转移。\n  ',
    Solution: { status: 'PUBLISHED', organizationId: null, problemId: 12,
    Problem: { status: 'published', libraryScope: 'platform', organizationId: null, title: '测试题目' } } }
}
const input = () => C.legacyImport.body.parse({ solutionVersionId: 1, rawTag: ' DP ', mappedTagId: 9, mappingRuleVersion: 'pilot-v1', reason: '按人工字典映射规则保留来源', idempotencyKey: 'legacy-request-001' })
beforeEach(() => {
  vi.clearAllMocks(); h.reset()
  h.state().versions.push(version())
  h.state().tags.push({ id: 9, code: 'K.DP', name: '动态规划', nameEn: null, status: 'ACTIVE', dimension: 'K', taxonomyId: 3,
    parentId: null, mergedIntoId: null, definition: '以状态与转移关系表达子问题', inclusionCriteria: '题解明确给出状态和转移关系',
    exclusionCriteria: '仅出现递归不等于动态规划', confusableWith: ['记忆化搜索'], examples: ['前缀最优值'],
    updatedAt: new Date('2026-10-25T00:00:00.000Z'), Taxonomy: { status: 'ACTIVE' } })
})
describe('旧标签审计读取', () => {
  it('两个独立路由在加载时即注册，不依赖首个请求', () => {
    const routes = problemTagAdminRouter.stack.filter(layer => layer.route).map(layer => layer.route.path)
    expect(routes).toContain('/legacy-audit'); expect(routes).toContain('/legacy-import')
    for (const path of ['/taxonomies/:id/publish', '/taxonomies/:id/archive', '/tags/:id/activate', '/tags/:id/deprecate']) expect(routes).toContain(path)
    expect(routes).not.toContain('/taxonomies/:id/')
    expect(routes).not.toContain('/tags/:id/')
  })
  it('原值不去空格、不拆分、不从对象或嵌套数组猜测', () => {
    expect(legacyRawTags(' DP,图论 ')).toEqual([' DP,图论 '])
    expect(legacyRawTags([' DP ', 'DP', 'DP', '', 1, null, ['图论'], { tag: '图论' }])).toEqual([' DP ', 'DP', 'DP'])
  })
  it('分页包括无标签版本且统计为全量，剔除组织/未发布题解', async () => {
    h.state().versions.push(version(2, null), version(3, []), version(4, ['DP']))
    const privateProblem = version(5); privateProblem.Solution.Problem.libraryScope = 'organization'
    const draft = version(6); draft.status = 'DRAFT'
    const org = version(7); Object.assign(org.Solution, { organizationId: 31 })
    h.state().versions.push(privateProblem, draft, org)
    const result = C.legacyAudit.data.parse(await auditLegacyTags(admin, { page: 2, pageSize: 2 }))
    expect(result).toMatchObject({ total: 4, page: 2, pageSize: 2, stats: { publishedSolutionVersions: 4, withLegacyTags: 2, withoutLegacyTags: 2, rawTagOccurrences: 3 } })
    expect(result.items).toEqual([{ solutionVersionId: 3, problemId: 12, title: '测试题目', rawTags: [] }, { solutionVersionId: 4, problemId: 12, title: '测试题目', rawTags: ['DP'] }])
    expect(h.client.$transaction.mock.calls[0][1]).toMatchObject({ isolationLevel: 'RepeatableRead' })
    expect(h.writes).toEqual([])
  })
  it('没有任何旧标签仍返回真实版本总数和空原值', async () => {
    h.state().versions[0].algorithmTags = null
    expect(await auditLegacyTags(admin, { page: 1, pageSize: 50 })).toMatchObject({ total: 1, items: [{ rawTags: [] }], stats: { withLegacyTags: 0, withoutLegacyTags: 1, rawTagOccurrences: 0 } })
  })
  it('跨批次累计统计，页外无标签不丢失', async () => {
    h.state().versions.splice(0, 1, ...Array.from({ length: 501 }, (_, index) => version(index + 1, index === 500 ? ['末项'] : null)))
    expect(await auditLegacyTags(admin, { page: 501, pageSize: 1 })).toMatchObject({ total: 501, items: [{ solutionVersionId: 501, rawTags: ['末项'] }], stats: { withoutLegacyTags: 500, rawTagOccurrences: 1 } })
    expect(h.client.problemSolutionVersion.findMany).toHaveBeenCalledTimes(2)
  })
})
describe('旧标签受保护导入', () => {
  it.each(['user', 'teacher', 'school_principal'])('非平台身份 %s 拒绝读写且不启动事务', async accountRole => {
    const user = { ...admin, accountRole } as JwtPayload
    await expect(auditLegacyTags(user, { page: 1, pageSize: 50 })).rejects.toMatchObject({ statusCode: 403 })
    await expect(importLegacyTag(user, input())).rejects.toMatchObject({ statusCode: 403 })
    expect(h.client.$transaction).not.toHaveBeenCalled()
  })
  it('请求严格禁止状态、角色、评价人等覆盖字段，rawTag保持原值', () => {
    expect(input().rawTag).toBe(' DP ')
    for (const key of ['status', 'role', 'source', 'evaluatorUserId', 'problemId', 'expectedUpdatedAt']) expect(C.legacyImport.body.safeParse({ ...input(), [key]: 'APPROVED' }).success).toBe(false)
  })
  it.each(['DP', '不存在', ' DP,图论 '])('不存在的逐字原值 %s 返回422不写来源', async rawTag => {
    await expect(importLegacyTag(admin, { ...input(), rawTag })).rejects.toMatchObject({ code: 'TAG_ADMIN_LEGACY_RAW_MISMATCH' })
    expect(h.writes).toEqual([])
  })
  it('非已发布平台版本返回404', async () => {
    h.state().versions[0].Solution.Problem.status = 'draft'
    await expect(importLegacyTag(admin, input())).rejects.toMatchObject({ statusCode: 404 })
    expect(h.writes).toEqual([])
  })
  it('映射只产生题解范围IMPORTED/PROPOSED/SECONDARY和初始评价', async () => {
    const result = C.legacyImport.data.parse(await importLegacyTag(admin, input()))
    expect(result).toMatchObject({ mappingStatus: 'mapped', failureReason: null, assignmentCreated: true, evaluationCreated: true })
    expect(h.state().assignments).toHaveLength(1)
    expect(h.state().assignments[0]).toMatchObject({ problemId: 12, tagId: 9, solutionVersionId: 1, scopeKey: 'solution:1', source: 'IMPORTED', status: 'PROPOSED', role: 'SECONDARY', proposedBy: 7 })
    expect(h.state().assignments[0].evidence).toEqual({ solution: h.state().versions[0].contentMarkdown.trim() })
    expect(h.client.problemSolutionVersion.findFirst.mock.calls[0][0].select.contentMarkdown).toBe(true)
    expect(h.state().audits[0].evidenceSnapshot).toMatchObject({ objectType: 'legacy_import', rawTag: ' DP ', mappingRuleVersion: 'pilot-v1', solution: h.state().versions[0].contentMarkdown.trim() })
    expect(h.state().audits[0]).toMatchObject({ assignmentId: result.assignmentId, decision: 'RESUBMITTED', evaluatorUserId: 7, checklist: { objectType: 'legacy_import' }, beforeSnapshot: null })
    expect(h.state().sources[0]).toMatchObject({ sourceTagName: ' DP ', mappedTagId: 9, mappingStatus: 'mapped', mappingRuleVersion: 'pilot-v1' })
    expect(h.state().sources[0].rawMetadata.importHistory[0]).toMatchObject({ rawTag: ' DP ', actorId: 7, algorithmTags: [' DP ', '图论'], result })
  })
  it.each(['K', 'T'])('允许有真实题解证据的ACTIVE %s', async dimension => {
    h.state().tags[0].dimension = dimension
    expect(await importLegacyTag(admin, input())).toMatchObject({ assignmentCreated: true })
  })
  it('P缺少五项证据仅保留未映射来源、原因和幂等历史，不虚构证据', async () => {
    h.state().tags[0].dimension = 'P'
    h.state().versions[0].contentMarkdown = '题解提到了分类讨论，但没有结构化五项证据'
    const result = await importLegacyTag(admin, input())
    expect(result).toMatchObject({ mappingStatus: 'unmapped', assignmentId: null, assignmentCreated: false, evaluationCreated: false })
    expect(result.failureReason).toContain('五项证据')
    expect(h.state().sources[0]).toMatchObject({ mappedTagId: null, mappingStatus: 'unmapped' })
    expect(h.state().sources[0].rawMetadata.importHistory[0]).toMatchObject({ result, rawTag: ' DP ', mappedTagId: 9 })
    expect(h.state().assignments).toHaveLength(0); expect(h.state().audits).toHaveLength(0)
    expect(h.client.problemTagAssignment.create).not.toHaveBeenCalled()
    expect(await importLegacyTag(admin, input())).toEqual(result)
    expect(h.state().sources[0].rawMetadata.importHistory).toHaveLength(1)
  })
  it.each(['', '  \n\t  '])('无真实正文 %j 时只保留来源，不能用原因或原标签替代', async contentMarkdown => {
    h.state().versions[0].contentMarkdown = contentMarkdown
    const result = await importLegacyTag(admin, input())
    expect(result).toMatchObject({ mappingStatus: 'unmapped', assignmentCreated: false, evaluationCreated: false })
    expect(result.failureReason).toContain('正文为空')
    expect(h.state().sources[0].mappingStatus).toBe('unmapped')
    expect(h.state().assignments).toHaveLength(0); expect(h.state().audits).toHaveLength(0)
  })
  it('长正文摘录不超4000字符且不添加虚构内容或截断代理对', async () => {
    const content = '真'.repeat(3999) + '😀题解剩余正文'
    h.state().versions[0].contentMarkdown = content
    await importLegacyTag(admin, input())
    const { solution } = h.state().assignments[0].evidence
    expect(solution).toHaveLength(3999); expect(content.startsWith(solution)).toBe(true)
    expect(Object.keys(h.state().assignments[0].evidence)).toEqual(['solution'])
  })
  it('初始评价冻结完整标签定义，后续定义变更不改历史', async () => {
    const original = structuredClone(h.state().tags[0])
    await importLegacyTag(admin, input())
    const audit = h.state().audits[0]
    const frozen = { id: 9, code: original.code, name: original.name, nameEn: null, dimension: 'K', taxonomyId: 3, parentId: null, status: 'ACTIVE',
      definition: original.definition, inclusionCriteria: original.inclusionCriteria, exclusionCriteria: original.exclusionCriteria,
      confusableWith: original.confusableWith, examples: original.examples, updatedAt: original.updatedAt.toISOString(), objectType: 'tag_definition' }
    expect(audit.evidenceSnapshot.tagDefinition).toMatchObject(frozen)
    expect(audit.afterSnapshot.tagDefinition).toMatchObject(frozen)
    const before = structuredClone(audit)
    h.state().tags[0].definition = '后来修改的定义'; h.state().tags[0].examples.push('后来添加的示例')
    expect(h.state().audits[0]).toEqual(before)
  })
  it.each([{ dimension: 'S' }, { dimension: 'Q' }, { dimension: 'L' }, { status: 'DRAFT' }, { status: 'DEPRECATED' }, { Taxonomy: { status: 'ARCHIVED' } }])('无效目标仅留来源失败审计：%j', async changes => {
    Object.assign(h.state().tags[0], changes)
    const result = await importLegacyTag(admin, input())
    expect(result).toMatchObject({ mappingStatus: 'unmapped', assignmentId: null, assignmentCreated: false, evaluationCreated: false })
    expect(result.failureReason).toBeTruthy(); expect(h.state().audits).toHaveLength(0)
    expect(h.state().sources[0].rawMetadata.importHistory[0].result).toEqual(result)
  })
  it.each([null, 999])('未指定或不存在目标 %s 只留来源，不猜测', async mappedTagId => {
    const result = await importLegacyTag(admin, { ...input(), mappedTagId })
    expect(result.mappingStatus).toBe('unmapped'); expect(result.failureReason).toBeTruthy()
    expect(h.state().assignments).toHaveLength(0); expect(h.state().audits).toHaveLength(0)
  })
  it.each(['PROPOSED', 'APPROVED', 'REJECTED', 'NEEDS_EVIDENCE'])('现存%s关联完全不覆盖也不新增评价', async status => {
    const row = { id: 25, problemId: 12, tagId: 9, scopeKey: 'solution:1', status, role: 'REQUIRED', source: 'MANUAL', evidence: { original: true } }
    h.state().assignments.push(row)
    expect(await importLegacyTag(admin, input())).toMatchObject({ assignmentId: 25, assignmentCreated: false, evaluationCreated: false })
    expect(h.state().assignments).toEqual([row]); expect(h.state().audits).toHaveLength(0)
  })
  it('同键重放包括失败结果均完全幂等，换内容/操作者409', async () => {
    const request = { ...input(), mappedTagId: null }
    const first = await importLegacyTag(admin, request)
    expect(await importLegacyTag(admin, request)).toEqual(first)
    expect(h.state().sources[0].rawMetadata.importHistory).toHaveLength(1)
    await expect(importLegacyTag(admin, { ...request, mappedTagId: 9 })).rejects.toMatchObject({ code: 'TAG_ADMIN_IDEMPOTENCY_CONFLICT' })
    await expect(importLegacyTag({ ...admin, userId: 8 }, request)).rejects.toMatchObject({ statusCode: 409 })
  })
  it('成功重放返回同一个结果，不重复来源、候选、评价', async () => {
    const first = await importLegacyTag(admin, input())
    expect(await importLegacyTag(admin, input())).toEqual(first)
    for (const rows of [h.state().sources, h.state().assignments, h.state().audits]) expect(rows).toHaveLength(1)
    expect(h.state().sources[0].rawMetadata.importHistory).toHaveLength(1)
  })
  it('新的映射请求可复用未映射来源且完整保留旧失败审计', async () => {
    await importLegacyTag(admin, { ...input(), mappedTagId: null })
    await importLegacyTag(admin, { ...input(), idempotencyKey: 'legacy-new-request' })
    expect(h.state().sources).toHaveLength(1); expect(h.state().sources[0].rawMetadata.importHistory).toHaveLength(2)
    expect(h.state().assignments).toHaveLength(1)
  })
  it('来源相同、版本不同可复用来源并创建各自题解作用域', async () => {
    await importLegacyTag(admin, input()); h.state().versions.push(version(2))
    await importLegacyTag(admin, { ...input(), solutionVersionId: 2, idempotencyKey: 'legacy-version-two' })
    expect(h.state().sources).toHaveLength(1)
    expect(h.state().assignments.map(row => row.scopeKey)).toEqual(['solution:1', 'solution:2'])
  })
  it('来源已有其他映射时仅留失败历史，不静默改映射', async () => {
    await importLegacyTag(admin, input())
    h.state().tags.push({ ...h.state().tags[0], id: 10 })
    expect(await importLegacyTag(admin, { ...input(), mappedTagId: 10, idempotencyKey: 'legacy-conflict-target' })).toMatchObject({ mappingStatus: 'unmapped', assignmentCreated: false })
    expect(h.state().sources[0].mappedTagId).toBe(9); expect(h.state().assignments).toHaveLength(1)
    expect(h.state().sources[0].rawMetadata.importHistory).toHaveLength(2)
  })
  it.each(['auditFailure', 'sourceFailure'] as const)('%s 回滚来源、候选和初始评价，不留下半成品', async flag => {
    const before = structuredClone(h.state()); h.flags[flag] = true
    await expect(importLegacyTag(admin, input())).rejects.toThrow()
    expect(h.state()).toEqual(before)
  })
})
