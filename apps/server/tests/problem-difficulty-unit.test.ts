import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProblemDifficultyInputSchema, ProblemDifficultyLevels, formatProblemDifficulty } from '@oi-manager/contracts'
const db = vi.hoisted(() => ({ problem: vi.fn(), update: vi.fn(), previous: vi.fn(), create: vi.fn(), rows: vi.fn(), standard: vi.fn(), publish: vi.fn(), actor: vi.fn(), lock: vi.fn(), view: vi.fn(), manage: vi.fn(), grant: vi.fn() }))
vi.mock('../src/prisma', () => {
  const tx = { $queryRaw: db.lock, problem: { findUnique: db.problem, findUniqueOrThrow: db.problem, update: db.update }, user: { findUniqueOrThrow: db.actor }, problemDifficultyEvaluation: { findUnique: db.previous, create: db.create, findMany: db.rows }, problemDifficultyStandard: { findUnique: db.standard, upsert: db.publish } }
  return { prisma: { ...tx, $transaction: (work: (client: typeof tx) => unknown) => work(tx) } }
})
vi.mock('../src/modules/problem/problem.authorization', () => ({ canModifyProblem: db.manage, canViewProblem: db.view }))
vi.mock('../src/modules/problem/problem-contributor-access', () => ({ requireProblemCapability: db.grant, ProblemContributorAccessError: class extends Error {} }))
import { difficultyBasisHash, evaluateProblemDifficulty, listDifficultyEvaluations, publishDifficultyStandard, readDifficultyStandard, readProblemDifficulty } from '../src/modules/problem/problem-difficulty.service'
const user = { userId: 2, username: 'reviewer', accountRole: 'platform_admin' } as never
const base = () => ({ id: 8, status: 'published', libraryScope: 'platform', title: '求和', description: '输入两个整数，求和。', solutionMarkdown: '直接相加。', timeLimit: 1000, memoryLimit: 256, judgeConfig: null, difficulty: '简单', difficultyStatus: 'PENDING', difficultyRevision: 0, difficultyLegacy: '简单', difficultyExternalRatings: null })
const evidence = { knowledge: '整数运算', modeling: '从题面得到加法', implementation: '读取两个整数后输出和', representativeSolution: 'int a,b;cin>>a>>b;cout<<a+b;', complexity: '时间O(1)，空间O(1)', simplerAlternativeChecked: true as const }
const input = (changes = {}) => ({ action: 'CONFIRM', level: 'D1', expectedRevision: 0, expectedBasisHash: difficultyBasisHash(base()), method: 'MANUAL', evidence, reason: '按代表解法初始评定，暂无统计样本', idempotencyKey: 'difficulty-unit-1', ...changes })
describe('统一难度契约与评定', () => {
  beforeEach(() => {
    vi.resetAllMocks(); db.view.mockReturnValue(true); db.manage.mockReturnValue(true); db.problem.mockResolvedValue(base()); db.actor.mockResolvedValue({ username: 'reviewer', status: 'active' }); db.previous.mockResolvedValue(null); db.rows.mockResolvedValue([])
    db.update.mockImplementation(({ data }) => ({ ...base(), ...data, difficultyRevision: 1 }))
  })
  it('十五档代码名称唯一，D0不被当成未设置，旧三档不冒充平台等级', () => {
    expect(ProblemDifficultyLevels).toHaveLength(15)
    expect(new Set(ProblemDifficultyLevels.map(item => item.name)).size).toBe(15)
    expect(formatProblemDifficulty('D0')).toBe('D0 · 入门预备')
    expect(formatProblemDifficulty('D14')).toBe('D14 · NOI+/CTS')
    expect(formatProblemDifficulty('简单')).toBe('待评定')
  })
  it('摘要覆盖格式、PDF和有效官方版本，不依赖记录顺序或无效私有内容', () => {
    const statement = { type: 'statement', format: 'markdown', language: 'zh', content: '求整数之和', fileUrl: null, isVisible: true }
    const solution = { ...statement, type: 'solution', content: '直接相加' }
    const problem = { ...base(), statementType: 'markdown', statementPdfUrl: null, solutionType: 'markdown', solutionPdfUrl: null, ProblemStatement: [statement, solution] }
    const hash = difficultyBasisHash(problem)
    expect(difficultyBasisHash({ ...problem, ProblemStatement: [solution, statement] })).toBe(hash)
    expect(difficultyBasisHash({ ...problem, ProblemStatement: [...problem.ProblemStatement, { ...statement, language: 'en', isVisible: false }] })).toBe(hash)
    for (const changes of [
      { statementType: 'pdf', statementPdfUrl: '/api/files/1/download' },
      { solutionPdfUrl: '/api/files/2/download' },
      { ProblemStatement: [{ ...statement, content: '范围变更' }, solution] },
      { ProblemStatement: [statement, { ...solution, fileUrl: '/api/files/3/download', format: 'pdf' }] },
    ]) expect(difficultyBasisHash({ ...problem, ...changes })).not.toBe(hash)
  })
  it('拒绝越界、缺证据、伪造操作者与自动确认', () => {
    for (const changes of [{ level: 'D15' }, { level: null }, { evidence: {} }, { method: 'AI' }, { method: 'RULE' }, { actorUserId: 7 }, { evidence: { ...evidence, simplerAlternativeChecked: false } }]) expect(ProblemDifficultyInputSchema.safeParse(input(changes)).success).toBe(false)
    expect(ProblemDifficultyInputSchema.safeParse(input({ action: 'SUGGEST', method: 'AI' })).success).toBe(true)
  })
  it('旧值仅管理者可见，普通读取没有旧值和外部证据回退', async () => {
    db.manage.mockReturnValue(false); db.grant.mockResolvedValue({})
    const value = await readProblemDifficulty(user, 8)
    expect(value.difficulty).toBeNull(); expect(value).not.toHaveProperty('legacyValue')
  })
  it('无权或不存在题目防枚举', async () => {
    db.view.mockReturnValue(false)
    await expect(readProblemDifficulty(user, 8)).rejects.toMatchObject({ statusCode: 404 })
    expect(db.create).not.toHaveBeenCalled()
  })
  it('确认原子更新当前值并追加证据和前后快照', async () => {
    const value = await evaluateProblemDifficulty(user, 8, input())
    expect(value.difficulty).toBe('D1')
    expect(db.create.mock.calls[0][0].data).toMatchObject({ action: 'CONFIRM', actorUserId: 2, actorUsername: 'reviewer', standardVersion: '1.0', beforeSnapshot: { difficulty: '简单', revision: 0 }, afterSnapshot: { difficulty: 'D1', revision: 1 }, evidence })
  })
  it('修改基准或题面内容变化返回409，不产生评价', async () => {
    for (const changes of [{ difficultyRevision: 1 }, { description: '范围已变化' }]) {
      db.problem.mockResolvedValue({ ...base(), ...changes })
      await expect(evaluateProblemDifficulty(user, 8, input())).rejects.toMatchObject({ statusCode: 409 })
    }
    expect(db.create).not.toHaveBeenCalled()
  })
  it('贡献者只能建议，不能确认或独立校准', async () => {
    db.manage.mockReturnValue(false); db.grant.mockResolvedValue({})
    await expect(evaluateProblemDifficulty(user, 8, input())).rejects.toMatchObject({ statusCode: 403 })
    await expect(evaluateProblemDifficulty(user, 8, input({ action: 'CALIBRATE' }))).rejects.toMatchObject({ statusCode: 403 })
    await evaluateProblemDifficulty(user, 8, input({ action: 'SUGGEST', method: 'AI' }))
    expect(db.create.mock.calls[0][0].data).toMatchObject({ action: 'SUGGEST', method: 'AI', status: 'SUGGESTED' })
  })
  it('自动建议不会降级已有确认，独立校准不修改有效等级', async () => {
    db.problem.mockResolvedValue({ ...base(), difficulty: 'D2', difficultyStatus: 'CONFIRMED' })
    await evaluateProblemDifficulty(user, 8, input({ action: 'SUGGEST', method: 'RULE' }))
    expect(db.update.mock.calls[0][0].data).toMatchObject({ difficulty: 'D2', difficultyStatus: 'CONFIRMED' })
    expect(db.create.mock.calls[0][0].data).toMatchObject({ action: 'SUGGEST', level: 'D1', status: 'SUGGESTED', afterSnapshot: { difficulty: 'D2', status: 'CONFIRMED' } })
    db.update.mockClear()
    await evaluateProblemDifficulty(user, 8, input({ action: 'CALIBRATE' }))
    expect(db.update).not.toHaveBeenCalled()
  })
  it('同一幂等键内容变化或跨题跨用户拒绝，不重复写入', async () => {
    db.previous.mockResolvedValue({ requestHash: 'different', problemId: 8, actorUserId: 2 })
    await expect(evaluateProblemDifficulty(user, 8, input())).rejects.toMatchObject({ statusCode: 409 })
    expect(db.update).not.toHaveBeenCalled(); expect(db.create).not.toHaveBeenCalled()
  })
  it('独立校准未提交前不展示他人校准结论', async () => {
    db.rows.mockResolvedValue([{ id: 1, actorUserId: 3, action: 'CALIBRATE', beforeSnapshot: { basisHash: difficultyBasisHash(base()) } }])
    expect((await listDifficultyEvaluations(user, 8)).items).toHaveLength(0)
  })
  it('未有双人证据时标准保持草案并阻止正式发布', async () => {
    expect((await readDifficultyStandard()).status).toBe('DRAFT')
    await expect(publishDifficultyStandard(user, { reason: '不能伪造校准', examples: [] })).rejects.toMatchObject({ statusCode: 409 })
    expect(db.publish).not.toHaveBeenCalled()
  })
  it('同一人重复评定不算双人，题面变化后的校准证据不计入', async () => {
    const problem = { ...base(), difficulty: 'D1', difficultyStatus: 'CONFIRMED' }
    const record = { problemId: 8, actorUserId: 2, level: 'D1', beforeSnapshot: { basisHash: difficultyBasisHash(problem) }, Problem: problem }
    db.rows.mockResolvedValue([record, record])
    expect((await readDifficultyStandard()).calibration.completed).toBe(0)
    db.rows.mockResolvedValue([record, { ...record, actorUserId: 3, beforeSnapshot: { basisHash: 'stale' } }])
    expect((await readDifficultyStandard()).calibration.completed).toBe(0)
  })
  it('双人分歧单独计数，不采用简单平均', async () => {
    const problem = { ...base(), difficulty: 'D1', difficultyStatus: 'CONFIRMED' }
    const record = { problemId: 8, actorUserId: 2, level: 'D1', beforeSnapshot: { basisHash: difficultyBasisHash(problem) }, Problem: problem }
    db.rows.mockResolvedValue([record, { ...record, actorUserId: 3, level: 'D3' }])
    expect((await readDifficultyStandard()).calibration).toMatchObject({ completed: 0, disputed: 1 })
  })
  it('50题是发布边界，49题拒绝且50题仍要求双人无分歧和各档正反例', async () => {
    const problems = Array.from({ length: 50 }, (_, index) => ({ ...base(), id: index + 1, difficulty: `D${index % 15}`, difficultyStatus: 'CONFIRMED' }))
    const rows = problems.flatMap(problem => [2, 3].map(actorUserId => ({ problemId: problem.id, actorUserId, level: problem.difficulty, beforeSnapshot: { basisHash: difficultyBasisHash(problem) }, Problem: problem })))
    const examples = ProblemDifficultyLevels.map((level, index) => ({ level: level.code, positiveProblemId: index + 1, counterProblemId: ((index + 1) % 15) + 1, explanation: '隔离模拟证据：正例符合本级，反例为相邻级' }))
    db.problem.mockImplementation(({ where }) => problems.find(problem => problem.id === where.id))
    db.rows.mockResolvedValue(rows.slice(0, 98))
    expect((await readDifficultyStandard()).calibration).toMatchObject({ required: 50, completed: 49 })
    await expect(publishDifficultyStandard(user, { reason: '验证数量下界', examples })).rejects.toMatchObject({ code: 'DIFFICULTY_CALIBRATION_INCOMPLETE' })
    expect(db.publish).not.toHaveBeenCalled()
    db.rows.mockResolvedValue(rows)
    await expect(publishDifficultyStandard(user, { reason: '验证正反例门禁', examples: [] })).rejects.toMatchObject({ code: 'DIFFICULTY_EXAMPLES_INCOMPLETE' })
    expect(db.publish).not.toHaveBeenCalled()
    db.rows.mockResolvedValue(rows.map((row, index) => index === 99 ? { ...row, level: 'D14' } : row))
    await expect(publishDifficultyStandard(user, { reason: '验证分歧门禁', examples })).rejects.toMatchObject({ code: 'DIFFICULTY_CALIBRATION_INCOMPLETE' })
    expect(db.publish).not.toHaveBeenCalled()
    db.rows.mockResolvedValue(rows)
    expect((await publishDifficultyStandard(user, { reason: '验证50题合法发布', examples })).status).toBe('PUBLISHED')
    expect(db.publish).toHaveBeenCalledTimes(1)
    expect(db.publish.mock.calls[0][0].create.publicationEvidence.calibratedProblemIds).toHaveLength(50)
  })
})
