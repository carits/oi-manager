import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProblemTagAdminContracts as C, type TagAdminTagFields } from '@oi-manager/contracts'
import type { JwtPayload } from '@oi-manager/shared'

// 完全内存模拟。事务模拟用于检查应用层写入顺序与回滚，不替代真实 PostgreSQL 集成验收。
const h = vi.hoisted(() => {
  type Row = Record<string, unknown>
  class DbError extends Error { constructor(public code: string) { super(code) } }
  let state = { tags: [] as Row[], taxonomies: [] as Row[], edges: [] as Row[], audits: [] as Row[] }
  const flags = { auditFailure: false, taxonomyAuditFailure: false, casFailure: false, serializationFailures: 0 }
  let depth = 0
  const writes: Array<{ model: string, transaction: boolean }> = []
  function matches(row: Row, where: Row = {}): boolean {
    return Object.entries(where).every(([key, filter]) => {
      if (key === 'OR') return (filter as Row[]).some(item => matches(row, item))
      if (key === 'Tag') return matches(state.tags.find(item => item.id === row.tagId) || {}, filter as Row)
      if (key === 'definitionSnapshot') {
        const history = (row.definitionSnapshot as Row)?.adminHistory as Row[] | undefined
        const target = ((filter as Row).array_contains as Row[])[0].idempotencyKey
        return history?.some(item => item.idempotencyKey === target) || false
      }
      if (filter instanceof Date) return new Date(row[key] as string).getTime() === filter.getTime()
      if (filter && typeof filter === 'object') {
        const condition = filter as Row
        if ('in' in condition) return (condition.in as unknown[]).includes(row[key])
        if ('not' in condition) return row[key] !== condition.not
        if ('contains' in condition) return String(row[key]).toLowerCase().includes(String(condition.contains).toLowerCase())
      }
      return row[key] === filter
    })
  }
  function delegate(name: keyof typeof state) {
    const enrich = (row: Row) => ({ ...row,
      ...(name === 'edges' ? { PrerequisiteTag: state.tags.find(item => item.id === row.prerequisiteTagId) } : {}),
      ...(name === 'audits' ? { Evaluator: { username: 'manager' }, Tag: state.tags.find(item => item.id === row.tagId) } : {}),
    })
    return {
      findUnique: vi.fn(async ({ where }: { where: Row }) => state[name].find(row => matches(row, where)) || null),
      findFirst: vi.fn(async ({ where }: { where: Row }) => state[name].find(row => matches(row, where)) || null),
      findMany: vi.fn(async ({ where = {}, skip = 0, take }: { where?: Row, skip?: number, take?: number } = {}) => state[name].filter(row => matches(row, where)).slice(skip, take === undefined ? undefined : skip + take).map(enrich)),
      count: vi.fn(async ({ where = {} }: { where?: Row } = {}) => state[name].filter(row => matches(row, where)).length),
      create: vi.fn(async ({ data }: { data: Row }) => {
        writes.push({ model: name, transaction: depth > 0 })
        if (name === 'audits' && flags.auditFailure) throw new Error('模拟审计存储失败')
        const row = { id: Math.max(0, ...state[name].map(item => Number(item.id))) + 1, createdAt: new Date('2026-10-25T00:00:00.000Z'), updatedAt: new Date('2026-10-25T00:00:00.000Z'), status: 'DRAFT', mergedIntoId: null, parentId: null, publishedAt: null, ...data }
        state[name].push(row)
        return row
      }),
      update: vi.fn(async ({ where, data }: { where: Row, data: Row }) => {
        writes.push({ model: name, transaction: depth > 0 })
        if (flags.casFailure) throw new DbError('P2025')
        if (name === 'taxonomies' && flags.taxonomyAuditFailure && (data.definitionSnapshot as Row)?.adminHistory) throw new Error('模拟体系历史存储失败')
        const index = state[name].findIndex(row => matches(row, where))
        if (index < 0) throw new DbError('P2025')
        state[name][index] = { ...state[name][index], ...data }
        return state[name][index]
      }),
      deleteMany: vi.fn(async ({ where }: { where: Row }) => { writes.push({ model: name, transaction: depth > 0 }); state[name] = state[name].filter(row => !matches(row, where)); return { count: 1 } }),
      createMany: vi.fn(async ({ data }: { data: Row[] }) => { writes.push({ model: name, transaction: depth > 0 }); state[name].push(...data); return { count: data.length } }),
    }
  }
  const client = {
    problemTag: delegate('tags'), problemTagTaxonomy: delegate('taxonomies'), problemTagPrerequisite: delegate('edges'), problemTagEvaluationRecord: delegate('audits'),
    problemTagAssignment: { count: vi.fn(async () => 0) },
    user: { findUniqueOrThrow: vi.fn(async () => ({ username: 'manager' })) },
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(async (work: ((tx: unknown) => Promise<unknown>) | Promise<unknown>[]) => {
      if (Array.isArray(work)) return Promise.all(work)
      if (flags.serializationFailures-- > 0) throw new DbError('P2034')
      const backup = structuredClone(state)
      depth++
      try { return await work(client) } catch (error) { state = backup; throw error } finally { depth-- }
    }),
  }
  return { client, flags, writes, DbError, state: () => state, reset: () => {
    state = { tags: [], taxonomies: [], edges: [], audits: [] }; depth = 0; writes.length = 0
    Object.assign(flags, { auditFailure: false, taxonomyAuditFailure: false, casFailure: false, serializationFailures: 0 })
  } }
})
vi.mock('../src/prisma', () => ({ prisma: h.client }))
vi.mock('@prisma/client', () => ({ Prisma: { JsonNull: null, TransactionIsolationLevel: { Serializable: 'Serializable' }, PrismaClientKnownRequestError: h.DbError } }))
import { assertAcyclic } from '../src/modules/problem/problem-tags-admin.policy'
import { getAdminPrerequisites, getAdminTag, listAdminHistory, listAdminTags, listAdminTaxonomies, mutateAdminTag, mutateAdminTaxonomy } from '../src/modules/problem/problem-tags-admin.service'

const admin = { userId: 7, accountRole: 'platform_admin' } as JwtPayload
const now = new Date('2026-10-25T00:00:00.000Z')
const command = () => ({ expectedUpdatedAt: now.toISOString(), reason: '核对标签定义', idempotencyKey: 'admin-test-request' })
const definition = { title: '题目标签', description: '六维语义标签体系', dimensions: ['K', 'S', 'T', 'P', 'Q', 'L'].map(dimension => ({ dimension, name: dimension, definition: '人工维护的维度定义' })) }
const fields: TagAdminTagFields = { dimension: 'K', parentId: null, name: '动态规划', nameEn: null, definition: '依据状态与转移关系定义知识', inclusionCriteria: '题解明确构造状态与转移关系', exclusionCriteria: '仅按题目难度推断不构成依据', confusableWith: ['记忆化搜索'], examples: ['状态转移示例'] }
const createInput = () => C.createTag.body.parse({ ...fields, taxonomyId: 1, code: 'K.DP.NEW', reason: '初始化字典', idempotencyKey: 'admin-create-request' })
const taxonomyInput = () => C.createTaxonomy.body.parse({ version: 'V2', definitionSnapshot: definition, reason: '初始化体系', idempotencyKey: 'taxonomy-create-request' })
function tag(id = 1, changes: Record<string, unknown> = {}) { return { ...fields, id, code: 'K.DP.' + id, taxonomyId: 1, status: 'DRAFT', mergedIntoId: null, createdBy: 7, updatedBy: 7, createdAt: now, updatedAt: now, ...changes } }
function taxonomy(changes: Record<string, unknown> = {}) { return { id: 1, version: 'V1', status: 'DRAFT', definitionSnapshot: definition, publishedAt: null, createdBy: 7, updatedBy: 7, createdAt: now, updatedAt: now, ...changes } }
const updateInput = () => C.updateTag.body.parse({ ...fields, ...command() })
const prereqInput = () => C.setPrerequisites.body.parse({ ...command(), items: [{ prerequisiteTagId: 2, relationType: 'REQUIRED', evidence: '学习动态规划前应理解状态' }] })
beforeEach(() => {
  vi.clearAllMocks(); h.reset()
  h.state().tags.push(tag(), tag(2, { status: 'ACTIVE', name: '状态表示' }))
  h.state().taxonomies.push(taxonomy())
})

describe('新管理契约与权限（纯模拟）', () => {
  it('创建与更新禁止请求夹带审核状态、评价人或历史', () => {
    for (const key of ['status', 'reviewedBy', 'evaluatorUserId', 'adminHistory']) {
      expect(C.createTag.body.safeParse({ ...createInput(), [key]: 'APPROVED' }).success).toBe(false)
      expect(C.updateTag.body.safeParse({ ...updateInput(), [key]: 'APPROVED' }).success).toBe(false)
    }
    expect(C.createTaxonomy.body.safeParse({ ...taxonomyInput(), definitionSnapshot: { ...definition, adminHistory: [] } }).success).toBe(false)
  })
  it('拒绝重复维度和缺少版本基准的写请求', () => {
    expect(C.createTaxonomy.body.safeParse({ ...taxonomyInput(), definitionSnapshot: { ...definition, dimensions: [definition.dimensions[0], definition.dimensions[0]] } }).success).toBe(false)
    for (const contract of [C.activateTag, C.deprecateTag, C.publishTaxonomy, C.archiveTaxonomy]) expect(contract.body.safeParse({ reason: '原因', idempotencyKey: 'test-request' }).success).toBe(false)
  })
  it.each(['user', 'teacher', 'school_principal'])('账号角色 %s 不能读取或写入后台', async accountRole => {
    const user = { ...admin, accountRole } as JwtPayload
    const operations = [() => listAdminTaxonomies(user), () => getAdminTag(user, 1), () => getAdminPrerequisites(user, 1), () => listAdminTags(user, { taxonomyId: 1, q: '', page: 1, pageSize: 20 }), () => listAdminHistory(user, { taxonomyId: 1, page: 1, pageSize: 20 }), () => mutateAdminTag(user, null, { action: 'create', input: createInput() }), () => mutateAdminTaxonomy(user, null, { action: 'create', input: taxonomyInput() })]
    for (const work of operations) await expect(work()).rejects.toMatchObject({ statusCode: 403 })
    expect(h.client.$transaction).not.toHaveBeenCalled()
  })
  it('复用超级管理员账号能力，不新增角色', async () => { await expect(listAdminTaxonomies({ ...admin, accountRole: 'super_admin' })).resolves.toHaveLength(1) })
})
describe('所有标签写动作的版本、审计和事务', () => {
  const actions = ['create', 'update', 'activate', 'deprecate', 'merge', 'prerequisites'] as const
  function work(action: typeof actions[number]) {
    if (action === 'create') return mutateAdminTag(admin, null, { action, input: createInput() })
    if (action === 'update') return mutateAdminTag(admin, 1, { action, input: updateInput() })
    if (action === 'merge') return mutateAdminTag(admin, 1, { action, input: { ...command(), targetTagId: 2 } })
    if (action === 'prerequisites') return mutateAdminTag(admin, 1, { action, input: prereqInput() })
    return mutateAdminTag(admin, 1, { action, input: command() })
  }
  it.each(actions)('%s 只追加一条字典审计，状态与审计在同一事务', async action => {
    await work(action)
    expect(h.state().audits).toHaveLength(1)
    const audit = h.state().audits[0]
    expect(audit).toMatchObject({ evaluatorUserId: 7, evaluatorRole: 'platform_admin', evidenceSnapshot: { objectType: 'tag_definition', action }, afterSnapshot: { objectType: 'tag_definition' } })
    expect(audit.assignmentId).toBeUndefined(); expect(audit.problemId).toBeUndefined()
    expect(audit.decision).not.toBe('APPROVED')
    if (action !== 'create') {
      expect(h.client.problemTag.update.mock.calls[0][0].where).toEqual({ id: 1, updatedAt: now })
      expect(new Date(h.state().tags[0].updatedAt as string).getTime()).toBeGreaterThan(now.getTime())
    } else expect(h.state().tags.at(-1)?.status).toBe('DRAFT')
    expect(h.writes.every(item => item.transaction)).toBe(true)
    expect(h.client.$transaction.mock.calls[0][1]).toMatchObject({ isolationLevel: 'Serializable' })
  })
  it.each(actions)('%s 审计失败时回滚字典状态与关系', async action => {
    const before = structuredClone(h.state()); h.flags.auditFailure = true
    await expect(work(action)).rejects.toThrow('模拟审计存储失败')
    expect(h.state()).toEqual(before)
  })
  it.each(actions.filter(action => action !== 'create'))('%s 在写入前拒绝过期版本', async action => {
    h.state().tags[0].updatedAt = new Date(now.getTime() + 1)
    await expect(work(action)).rejects.toMatchObject({ code: 'TAG_ADMIN_STALE' })
    expect(h.writes).toHaveLength(0)
  })
  it.each(actions)('%s 同一请求重放不重复写审计', async action => {
    const first = await work(action); const result = await work(action)
    const contract = action === 'prerequisites' ? C.setPrerequisites : C.getTag
    expect(contract.data.parse(result)).toEqual(contract.data.parse(first))
    expect(h.state().audits).toHaveLength(1)
  })
  it('同键改内容、操作者或操作目标均拒绝', async () => {
    await work('activate')
    await expect(mutateAdminTag(admin, 1, { action: 'activate', input: { ...command(), reason: '不同原因' } })).rejects.toMatchObject({ code: 'TAG_ADMIN_IDEMPOTENCY_CONFLICT' })
    await expect(mutateAdminTag({ ...admin, userId: 8 }, 1, { action: 'activate', input: command() })).rejects.toMatchObject({ statusCode: 409 })
    await expect(mutateAdminTag(admin, 2, { action: 'activate', input: command() })).rejects.toMatchObject({ statusCode: 409 })
  })
  it('原子版本条件冲突返回409且不留下审计', async () => { h.flags.casFailure = true; await expect(work('activate')).rejects.toMatchObject({ code: 'TAG_ADMIN_STALE' }); expect(h.state().audits).toHaveLength(0) })
  it('合并只保存映射，不重写题目关联，快照保留合并目标名称', async () => { await work('merge'); expect(h.state().tags[0]).toMatchObject({ status: 'MERGED', mergedIntoId: 2 }); expect(h.state().audits[0].afterSnapshot).toMatchObject({ mergedIntoName: '状态表示' }) })
  it('归档体系和已合并标签拒绝后续写入', async () => {
    h.state().taxonomies[0].status = 'ARCHIVED'; await expect(work('update')).rejects.toMatchObject({ code: 'TAG_ADMIN_ARCHIVED' })
    h.state().taxonomies[0].status = 'DRAFT'; h.state().tags[0].status = 'MERGED'; await expect(work('update')).rejects.toMatchObject({ code: 'TAG_ADMIN_MERGED' })
  })
  it('数据库序列化冲突有限重试，最终失败返回409', async () => {
    h.flags.serializationFailures = 1; await work('activate'); expect(h.client.$transaction).toHaveBeenCalledTimes(2)
    h.flags.serializationFailures = 3; await expect(work('deprecate')).rejects.toMatchObject({ code: 'TAG_ADMIN_CONCURRENT' })
  })
})
describe('目录关系与K前置图独立校验', () => {
  it('深链、菱形DAG合法，自环与间接循环被拒绝', () => {
    expect(() => assertAcyclic(Array.from({ length: 10000 }, (_, from) => ({ from, to: from + 1 })))).not.toThrow()
    expect(() => assertAcyclic([{ from: 1, to: 2 }, { from: 1, to: 3 }, { from: 2, to: 4 }, { from: 3, to: 4 }])).not.toThrow()
    for (const edges of [[{ from: 1, to: 1 }], [{ from: 1, to: 2 }, { from: 2, to: 1 }]]) expect(() => assertAcyclic(edges)).toThrow()
  })
  it('目录不能将祖先改为后代的子项', async () => { h.state().tags[1].parentId = 1; await expect(mutateAdminTag(admin, 1, { action: 'update', input: { ...updateInput(), parentId: 2 } })).rejects.toMatchObject({ code: 'TAG_ADMIN_CYCLE' }); expect(h.writes).toHaveLength(0) })
  it('前置知识不自动复制目录边，并支持带名称读取', async () => {
    h.state().tags[1].parentId = 1
    await mutateAdminTag(admin, 1, { action: 'prerequisites', input: prereqInput() })
    const data = C.getPrerequisites.data.parse(await getAdminPrerequisites(admin, 1))
    expect(data.items[0]).toMatchObject({ prerequisiteTagId: 2, prerequisiteName: '状态表示' })
    expect(h.state().tags[1].parentId).toBe(1)
  })
  it('K依赖环在删除旧关系前被拒绝', async () => {
    h.state().edges.push({ tagId: 2, prerequisiteTagId: 1, taxonomyId: 1 })
    await expect(mutateAdminTag(admin, 1, { action: 'prerequisites', input: prereqInput() })).rejects.toMatchObject({ code: 'TAG_ADMIN_CYCLE' })
    expect(h.client.problemTagPrerequisite.deleteMany).not.toHaveBeenCalled()
  })
  it.each([{ dimension: 'S' }, { taxonomyId: 2 }, { status: 'MERGED' }])('不同体系、非K、已合并目标均拒绝：%j', async changes => {
    Object.assign(h.state().tags[1], changes)
    await expect(mutateAdminTag(admin, 1, { action: 'prerequisites', input: prereqInput() })).rejects.toMatchObject({ statusCode: 422 })
  })
  it('非K标签不能读取或设置K依赖', async () => { h.state().tags[0].dimension = 'S'; await expect(getAdminPrerequisites(admin, 1)).rejects.toMatchObject({ code: 'TAG_ADMIN_K_ONLY' }); await expect(mutateAdminTag(admin, 1, { action: 'prerequisites', input: prereqInput() })).rejects.toMatchObject({ code: 'TAG_ADMIN_K_ONLY' }) })
  it('重复依赖和自己依赖自己均拒绝', async () => {
    const input = prereqInput(); input.items.push(input.items[0]); await expect(mutateAdminTag(admin, 1, { action: 'prerequisites', input })).rejects.toMatchObject({ code: 'TAG_ADMIN_DUPLICATE_EDGE' })
    await expect(mutateAdminTag(admin, 1, { action: 'prerequisites', input: { ...prereqInput(), items: [{ ...prereqInput().items[0], prerequisiteTagId: 1 }] } })).rejects.toMatchObject({ code: 'TAG_ADMIN_CYCLE' })
  })
  it('启用要求父标签和前置知识已启用', async () => {
    h.state().tags[0].parentId = 2; h.state().tags[1].status = 'DRAFT'
    await expect(mutateAdminTag(admin, 1, { action: 'activate', input: command() })).rejects.toMatchObject({ code: 'TAG_ADMIN_PARENT_INACTIVE' })
    h.state().tags[0].parentId = null; h.state().edges.push({ tagId: 1, prerequisiteTagId: 2, taxonomyId: 1 })
    await expect(mutateAdminTag(admin, 1, { action: 'activate', input: command() })).rejects.toMatchObject({ code: 'TAG_ADMIN_PREREQUISITE_INACTIVE' })
  })
  it('修改已启用标签不能绕过父标签与前置知识的启用要求', async () => {
    h.state().tags[0].status = 'ACTIVE'; h.state().tags[1].status = 'DRAFT'
    await expect(mutateAdminTag(admin, 1, { action: 'update', input: { ...updateInput(), parentId: 2 } })).rejects.toMatchObject({ code: 'TAG_ADMIN_PARENT_INACTIVE' })
    await expect(mutateAdminTag(admin, 1, { action: 'prerequisites', input: prereqInput() })).rejects.toMatchObject({ code: 'TAG_ADMIN_PREREQUISITE_INACTIVE' })
    expect(h.writes).toHaveLength(0)
  })
  it('被目录、依赖或合并映射引用的标签不能停用', async () => {
    h.state().tags[1].parentId = 1
    await expect(mutateAdminTag(admin, 1, { action: 'deprecate', input: command() })).rejects.toMatchObject({ code: 'TAG_ADMIN_REFERENCED' })
  })
})
describe('体系操作历史与发布约束', () => {
  const actions = ['create', 'update', 'publish', 'archive'] as const
  function work(action: typeof actions[number]) {
    if (action === 'create') return mutateAdminTaxonomy(admin, null, { action, input: taxonomyInput() })
    if (action === 'update') return mutateAdminTaxonomy(admin, 1, { action, input: C.updateTaxonomy.body.parse({ ...command(), definitionSnapshot: definition }) })
    return mutateAdminTaxonomy(admin, 1, { action, input: command() })
  }
  it.each(actions)('%s 追加体系自身历史，不伪造关联评价，重放不重复', async action => {
    const result = await work(action)
    const row = h.state().taxonomies.at(-1)!
    expect((row.definitionSnapshot as { adminHistory: unknown[] }).adminHistory).toHaveLength(1)
    expect(C.listTaxonomies.data.parse([result])).toHaveLength(1)
    expect(C.listTaxonomies.data.parse([await work(action)])).toEqual(C.listTaxonomies.data.parse([result]))
    expect(h.state().audits).toHaveLength(0)
    if (action !== 'create') expect(h.client.problemTagTaxonomy.update.mock.calls[0][0].where).toEqual({ id: 1, updatedAt: now })
    expect(h.writes.every(item => item.transaction)).toBe(true)
  })
  it.each(actions)('%s 历史写入失败时状态回滚', async action => { const before = structuredClone(h.state()); h.flags.taxonomyAuditFailure = true; await expect(work(action)).rejects.toThrow(); expect(h.state()).toEqual(before) })
  it.each(['update', 'publish', 'archive'] as const)('%s 拒绝过期版本且不写历史', async action => { h.state().taxonomies[0].updatedAt = new Date(now.getTime() + 1); await expect(work(action)).rejects.toMatchObject({ code: 'TAG_ADMIN_STALE' }); expect(h.writes).toHaveLength(0) })
  it('后续编辑保留既有历史，客户端不能替换审计区', async () => {
    await work('publish')
    const current = h.state().taxonomies[0]
    await mutateAdminTaxonomy(admin, 1, { action: 'update', input: C.updateTaxonomy.body.parse({ ...command(), expectedUpdatedAt: (current.updatedAt as Date).toISOString(), idempotencyKey: 'second-request', definitionSnapshot: { ...definition, title: '调整名称' } }) })
    expect((h.state().taxonomies[0].definitionSnapshot as { adminHistory: unknown[] }).adminHistory).toHaveLength(2)
  })
  it('缺六维定义、无启用标签或已有当前体系时禁止发布', async () => {
    h.state().taxonomies[0].definitionSnapshot = { ...definition, dimensions: [] }; await expect(work('publish')).rejects.toMatchObject({ code: 'TAG_ADMIN_DIMENSIONS_REQUIRED' })
    h.state().taxonomies[0].definitionSnapshot = definition; h.state().tags[1].status = 'DRAFT'; await expect(work('publish')).rejects.toMatchObject({ code: 'TAG_ADMIN_EMPTY' })
    h.state().tags[1].status = 'ACTIVE'; h.state().taxonomies.push(taxonomy({ id: 2, status: 'ACTIVE' })); await expect(work('publish')).rejects.toMatchObject({ code: 'TAG_ADMIN_ACTIVE_EXISTS' })
  })
  it('体系同幂等键更换原因会冲突', async () => { await work('create'); await expect(mutateAdminTaxonomy(admin, null, { action: 'create', input: { ...taxonomyInput(), reason: '其他原因' } })).rejects.toMatchObject({ code: 'TAG_ADMIN_IDEMPOTENCY_CONFLICT' }) })
  it('历史只读取字典评价并返回体系历史，不混入题目评价', async () => {
    await work('publish')
    await listAdminHistory(admin, { taxonomyId: 1, page: 1, pageSize: 20 })
    expect(h.client.problemTagEvaluationRecord.findMany.mock.calls.at(-1)?.[0]?.where).toMatchObject({ taxonomyId: 1, assignmentId: null, problemId: null })
  })
})
