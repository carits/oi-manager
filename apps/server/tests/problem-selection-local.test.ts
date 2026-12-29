import fs from 'node:fs'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { ProblemSelectionBodySchema, ResolvedProblemSelectionSchema } from '@oi-manager/contracts'

const database = vi.hoisted(() => ({ findMany: vi.fn(), slotFindMany: vi.fn(), unexpected: vi.fn() }))
vi.mock('../src/prisma', () => ({ prisma: {
  problem: {
    findMany: database.findMany,
    findUnique: database.unexpected,
    create: database.unexpected,
    update: database.unexpected,
    upsert: database.unexpected,
  },
  problemTestSetSlot: { findMany: database.slotFindMany },
  $transaction: database.unexpected,
} }))
vi.mock('../src/modules/authorization/capabilities', () => ({
  requestHasOrganizationCapability: (user: { organizationCapabilities?: string[] }, capability: string) => user.organizationCapabilities?.includes(capability) || false,
  requestOrganizationCapabilityScope: (user: { organizationCapabilities?: string[] }, capability: string) => user.organizationCapabilities?.includes(`${capability}:all`) ? 'all' : user.organizationCapabilities?.includes(`${capability}:own`) ? 'own' : null,
}))

import { resolveProblemSelection } from '../src/modules/problem-selection/problem-selection.service'

type User = Parameters<typeof resolveProblemSelection>[0]
type Candidate = {
  id: number; platform: string; problemId: string; title: string; difficulty: string | null
  difficultyStatus: string; judgeConfig: string | null
  personalOwnerUserId?: number; libraryScope: string; organizationId: number | null; ownerId: number; status: string; visibility: string
  TestSetSlots: Array<{ slot: 'STABLE' | 'EVOLVING'; graphHash: string; fencingToken: number; mode: string }>
}
const candidate = (overrides: Partial<Candidate> = {}): Candidate => ({
  id: 101, platform: 'luogu', problemId: 'P1001', title: '本地示例', difficulty: null, difficultyStatus: 'PENDING', judgeConfig: null,
  libraryScope: 'platform', organizationId: null, ownerId: 202, status: 'published', visibility: 'public',
  TestSetSlots: [], ...overrides,
})
const personal = { userId: 201, username: 'reader', accountRole: 'user' } as User
const manager = { ...personal, userId: 202, accountRole: 'platform_admin' } as User
const teacher = {
  ...personal, userId: 203, organizationId: 501, organizationRole: 'teacher',
  organizationCapabilities: ['organization.view', 'problem.create', 'problem.manage:own'],
} as User
let records: Candidate[] = []
const lookup = (platform: string, problemId: string, user = personal) => resolveProblemSelection(user, {
  items: [{ clientKey: 'row-1', platform, problemId }],
})

beforeEach(() => {
  vi.clearAllMocks()
  records = []
  database.unexpected.mockImplementation(() => { throw new Error('Unexpected database operation') })
  database.slotFindMany.mockImplementation(({ where }) => {
    const ids = new Set(where.problemId.in as number[])
    return records.flatMap(record => ids.has(record.id)
      ? record.TestSetSlots.map(slot => ({ problemId: record.id, ...slot }))
      : [])
  })
  database.findMany.mockImplementation(({ where }) => {
    const numbers = where.AND[0].problemId.in as string[]
    const scopes = where.AND[1].OR as Array<{ libraryScope: string; organizationId?: number }>
    return records.filter(record =>
      numbers.includes(record.problemId)
      && scopes.some(scope => scope.libraryScope === record.libraryScope && (!scope.organizationId || scope.organizationId === record.organizationId)),
    )
  })
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('External IO is forbidden in lookup') }))
})
afterEach(() => {
  expect(database.unexpected).not.toHaveBeenCalled()
  expect(globalThis.fetch).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

describe('read-only local primary identity lookup', () => {
  it('maps Chinese display names and trims numbers without requiring Stable', async () => {
    records = [candidate()]
    const result = await lookup(' 洛谷 ', ' P1001 ')
    expect(result.items[0]).toMatchObject({ platform: 'luogu', problemId: 'P1001', status: 'resolved', problem: { id: '101' } })
    expect(result.items[0].problem?.stableData).toBeUndefined()
    expect(database.findMany).toHaveBeenCalledTimes(1)
    expect(database.slotFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { problemId: { in: [101] }, slot: { in: ['STABLE', 'EVOLVING'] } } }))
    expect(ResolvedProblemSelectionSchema.parse(result.items[0])).toEqual(result.items[0])
    expect(database.findMany.mock.calls[0][0].where.AND[0]).toEqual({ problemId: { in: ['P1001'] } })
  })

  it('keeps number case, prefix and leading zeroes exact', async () => {
    records = [candidate(), candidate({ id: 102, platform: 'hdu', problemId: '00123' })]
    expect((await lookup('Luogu', 'p1001')).items[0].status).toBe('not_found')
    expect((await lookup('HDU', '123')).items[0].status).toBe('not_found')
    expect((await lookup('HDU', '00123')).items[0].status).toBe('resolved')
    expect((await lookup('codeforces', 'CF2036G')).items[0].status).toBe('not_found')
  })

  it('不会将数字资源主键或旧 UUID 当作 Carits 题号', async () => {
    const id = '00000000-0000-0000-0000-000000000001'
    records = [candidate({ platform: 'carits', problemId: '10086' })]
    expect((await lookup('Carits平台', id)).items[0].status).toBe('not_found')
    expect((await lookup('CARITS', '101')).items[0].status).toBe('not_found')
    expect((await lookup('CARITS', '10086')).items[0].problem?.id).toBe('101')
  })

  it('does not search titles or require a fetch adapter', async () => {
    records = [candidate({ platform: 'uva', problemId: '100', title: 'P1001' })]
    expect((await lookup('UVA', '100')).items[0].status).toBe('resolved')
    expect((await lookup('UVA', 'P1001')).items[0].status).toBe('not_found')
    const source = fs.readFileSync(new URL('../src/modules/problem-selection/problem-selection.service.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/ojBindings|findAccessibleProblem|findUsableProblemByExternalId|oj-adapters|oj-fetcher/)
  })

  it('returns invalid_input for an unregistered platform without querying', async () => {
    expect((await lookup('CF', '2036G')).items[0]).toMatchObject({ status: 'invalid_input', platform: '' })
    expect(database.findMany).not.toHaveBeenCalled()
  })

  it('preserves batch order and client keys while querying unique exact pairs once', async () => {
    records = [candidate(), candidate({ id: 103, platform: 'codeforces', problemId: '2036G' })]
    const result = await resolveProblemSelection(personal, { items: [
      { clientKey: 'b', platform: 'CodeForces', problemId: '2036G' },
      { clientKey: 'a', platform: '洛谷', problemId: 'P1001' },
      { clientKey: 'c', platform: 'codeforces', problemId: '2036G' },
      { clientKey: 'd', platform: 'luogu', problemId: '2036G' },
    ] })
    expect(result.items.map(item => item.clientKey)).toEqual(['b', 'a', 'c', 'd'])
    expect(result.items.map(item => item.problem?.id)).toEqual(['103', '101', '103', undefined])
    expect(database.findMany).toHaveBeenCalledTimes(1)
    expect(database.findMany.mock.calls[0][0].where.AND[0]).toEqual({ problemId: { in: ['2036G', 'P1001'] } })
  })

  it('reports two visible library records instead of preferring a school copy', async () => {
    records = [candidate(), candidate({ id: 104, libraryScope: 'school', organizationId: 501, ownerId: teacher.userId, visibility: 'private' })]
    const result = (await lookup('luogu', 'P1001', teacher)).items[0]
    expect(result.status).toBe('identity_conflict')
    expect(result.problem).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain('104')
  })

  it('does not count another school private record as a conflict', async () => {
    records = [candidate(), candidate({ id: 105, libraryScope: 'school', organizationId: 502, visibility: 'private' })]
    const result = (await lookup('luogu', 'P1001', teacher)).items[0]
    expect(result.status).toBe('resolved')
    expect(result.problem?.id).toBe('101')
    expect(JSON.stringify(result)).not.toContain('105')
  })

  it('makes an inaccessible draft indistinguishable from an absent record', async () => {
    const absent = await lookup('luogu', 'P1001')
    records = [candidate({ status: 'draft', visibility: 'private', title: 'Secret title' })]
    expect(await lookup('luogu', 'P1001')).toEqual(absent)
  })

  it('reports manageable unpublished identities without disclosing their metadata', async () => {
    records = [candidate({ status: 'draft', title: 'Secret draft title' })]
    const result = (await lookup('luogu', 'P1001', manager)).items[0]
    expect(result).toMatchObject({ status: 'not_published' })
    expect(result.problem).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain('Secret draft title')
    expect(JSON.stringify(result)).not.toContain('101')
  })

  it('returns existing Stable and Evolving metadata without creating or changing it', async () => {
    records = [candidate({ TestSetSlots: [
      { slot: 'STABLE', graphHash: 'stable', fencingToken: 7, mode: 'oi' },
      { slot: 'EVOLVING', graphHash: 'evolving', fencingToken: 8, mode: 'oi' },
    ] })]
    const problem = (await lookup('luogu', 'P1001')).items[0].problem
    expect(problem?.stableData).toEqual({ slot: 'STABLE', graphHash: 'stable', fencingToken: 7, mode: 'oi' })
    expect(problem?.evolvingData).toEqual({ slot: 'EVOLVING', graphHash: 'evolving', fencingToken: 8, mode: 'oi' })
  })

  it('propagates storage failures instead of fabricating not_found rows', async () => {
    database.findMany.mockRejectedValueOnce(new Error('database unavailable'))
    await expect(lookup('luogu', 'P1001')).rejects.toThrow('database unavailable')
  })

  it('主身份按现有注册表规范化，不能解释未知平台或借用另一平台同号记录', async () => {
    records = [candidate({ platform: '洛谷' })]
    expect((await lookup('洛谷', 'P1001')).items[0].problem?.id).toBe('101')
    expect((await lookup('hdu', 'P1001')).items[0].status).toBe('not_found')
    records = [candidate({ platform: 'other' })]
    expect((await lookup('洛谷', 'P1001')).items[0].status).toBe('not_found')
  })

  it('同号题不得根据配置完整性自动代选', async () => {
    records = [candidate({ platform: '洛谷' }), candidate({ id: 106, judgeConfig: 'mode: acm' })]
    expect((await lookup('luogu', 'P1001')).items[0].status).toBe('identity_conflict')
    expect(database.slotFindMany).not.toHaveBeenCalled()
  })

  it('两个配置完整主身份仍返回冲突，不披露题名或任一资源编号', async () => {
    records = [
      candidate({ title: '不应泄露的甲题', platform: '洛谷', judgeConfig: 'mode: acm' }),
      candidate({ id: 106, title: '不应泄露的乙题', judgeConfig: 'mode: acm' }),
    ]
    const result = (await lookup('luogu', 'P1001')).items[0]
    expect(result.status).toBe('identity_conflict')
    expect(result.problem).toBeUndefined()
    expect(JSON.stringify(result)).not.toMatch(/不应泄露|101|106/)
    expect(database.slotFindMany).not.toHaveBeenCalled()
  })

  it('只公开已确认合法难度，不把旧三档和需复核等级当作正式难度', async () => {
    for (const [difficulty, difficultyStatus, expected] of [
      ['D7', 'CONFIRMED', 'D7'], ['D7', 'PENDING', null],
      ['D7', 'NEEDS_REVIEW', null], ['easy', 'CONFIRMED', null],
    ] as const) {
      records = [candidate({ difficulty, difficultyStatus })]
      const result = (await lookup('luogu', 'P1001')).items[0]
      expect(result.problem?.difficulty).toBe(expected)
      expect(ResolvedProblemSelectionSchema.parse(result)).toEqual(result)
    }
  })
})

describe('selection contract boundaries', () => {
  it('rejects batches over 100 and repeated client keys', () => {
    const item = { clientKey: 'a', platform: 'luogu', problemId: 'P1001' }
    expect(ProblemSelectionBodySchema.safeParse({ items: [item, item] }).success).toBe(false)
    expect(ProblemSelectionBodySchema.safeParse({ items: Array.from({ length: 101 }, (_, i) => ({ ...item, clientKey: String(i) })) }).success).toBe(false)
    expect(ProblemSelectionBodySchema.safeParse({ items: [item] }).success).toBe(true)
  })

  it('requires metadata for a found identity and forbids it for hidden results', () => {
    const base = { clientKey: 'a', platform: 'luogu', problemId: 'P1001' }
    const problem = { id: '1', platform: 'luogu', problemId: 'P1001', title: 'Example' }
    expect(ResolvedProblemSelectionSchema.safeParse({ ...base, status: 'resolved' }).success).toBe(false)
    expect(ResolvedProblemSelectionSchema.safeParse({ ...base, status: 'resolved', problem }).success).toBe(true)
    expect(ResolvedProblemSelectionSchema.safeParse({ ...base, status: 'not_found', problem }).success).toBe(false)
    expect(ResolvedProblemSelectionSchema.safeParse({ ...base, status: 'identity_conflict', problem }).success).toBe(false)
  })
})

describe('学校工作区引用个人题目', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('两所学校都能按内部 ID 引用本人私有题，同号题不可替代', async () => {
    vi.stubEnv('OI_PERSONAL_LIBRARY_ENABLED', '1')
    records = [candidate(), candidate({ id: 102, libraryScope: 'personal', personalOwnerUserId: teacher.userId, visibility: 'private', status: 'active' })]
    const select = (user: User, canonicalProblemId: string) => resolveProblemSelection(user, {
      items: [{ clientKey: 'a', platform: 'luogu', problemId: 'P1001', canonicalProblemId }],
    })
    for (const organizationId of [501, 502]) {
      const actor = { ...teacher, organizationId }
      expect((await select(actor, '102')).items[0].problem?.id).toBe('102')
      expect((await lookup('luogu', 'P1001', actor)).items[0].status).toBe('identity_conflict')
    }
    for (const user of [manager, { ...teacher, userId: 999 }]) {
      expect((await select(user, '102')).items[0]).toMatchObject({ status: 'not_found' })
    }
    expect((await select(teacher, '103')).items[0].status).toBe('not_found')
    records[1].visibility = 'public'
    expect((await select({ ...teacher, userId: 999 }, '102')).items[0].problem?.id).toBe('102')
    records[1].status = 'archived'
    expect((await select(teacher, '102')).items[0].problem).toBeUndefined()
  })
})
