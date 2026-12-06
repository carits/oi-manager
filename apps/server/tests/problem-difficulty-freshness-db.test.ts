import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestUser } from './helpers/testUser'
import { persistFetchedProblem } from '../src/modules/oj-fetcher/application/oj-fetcher-queue.service'
import { updateProblem } from '../src/modules/problem/application/problem-crud.service'
import { publicDifficulty } from '../src/modules/problem/problem-difficulty-policy'
import type { OjProblem } from '../src/oj-adapters'
import type { JwtPayload } from '@oi-manager/shared'

async function fixture() {
  const actor = await createTestUser({ accountRole: 'platform_admin' })
  const input: OjProblem = { title: '隔离难度回归', description: '输入两个整数，输出它们的和。',
    timeLimit: 1000, memoryLimit: 256, difficulty: '入门',
    source: { platform: 'luogu', problemId: 'P1001', url: 'https://example.invalid/P1001' },
    statements: [{ type: 'statement', format: 'markdown', language: 'zh', content: '求两数之和', isVisible: true }] }
  const saved = await persistFetchedProblem('luogu', 'P1001', input)
  const problem = await prisma.problem.update({ where: { id: saved.problemId }, data: { difficulty: 'D1', difficultyStatus: 'CONFIRMED', difficultyRevision: 1 } })
  return { actor, input, problem }
}

describe('独立 PostgreSQL 难度依据失效与外部刷新闭环', () => {
  it('题面、代表解法、限制和配置变更撤下正式难度，保留历史等级', async () => {
    const { problem } = await fixture()
    const changes = [{ title: '新标题' }, { description: '输入范围改变' }, { statementType: 'pdf' },
      { statementPdfUrl: '/api/files/1/download' }, { solutionType: 'markdown' }, { solutionMarkdown: '新代表解法' },
      { solutionPdfUrl: '/api/files/2/download' }, { timeLimit: 2000 }, { memoryLimit: 512 }, { judgeConfig: '{}' }]
    for (const change of changes) {
      const before = await prisma.problem.update({ where: { id: problem.id }, data: { difficultyStatus: 'CONFIRMED' } })
      const after = await prisma.problem.update({ where: { id: problem.id }, data: change })
      expect(after).toMatchObject({ difficulty: 'D1', difficultyStatus: 'REVIEW_REQUIRED', difficultyRevision: before.difficultyRevision + 1 })
      expect(publicDifficulty(after)).toBeNull()
    }
  })
  it('仅无关元数据和相同内容保存不撤下人工确认', async () => {
    const { problem } = await fixture()
    const after = await prisma.problem.update({ where: { id: problem.id }, data: {
      title: problem.title, description: problem.description, allowedLanguages: '[]', ojBindings: '[]', solutionVisible: true,
    } })
    expect(after).toMatchObject({ difficulty: 'D1', difficultyStatus: 'CONFIRMED', difficultyRevision: 1 })
  })
  it('官方版本修改、隐藏、重新公开和删除均要求复核；隐藏内容修改不影响', async () => {
    const { problem } = await fixture()
    const statement = await prisma.problemStatement.findFirstOrThrow({ where: { problemId: problem.id } })
    await prisma.problemStatement.update({ where: { id: statement.id }, data: { content: statement.content } })
    expect((await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).difficultyStatus).toBe('CONFIRMED')
    for (const change of [{ content: '新题面' }, { isVisible: false }, { isVisible: true }]) {
      await prisma.problem.update({ where: { id: problem.id }, data: { difficultyStatus: 'CONFIRMED' } })
      await prisma.problemStatement.update({ where: { id: statement.id }, data: change })
      expect((await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).difficultyStatus).toBe('REVIEW_REQUIRED')
    }
    await prisma.problemStatement.update({ where: { id: statement.id }, data: { isVisible: false } })
    await prisma.problem.update({ where: { id: problem.id }, data: { difficultyStatus: 'CONFIRMED' } })
    await prisma.problemStatement.update({ where: { id: statement.id }, data: { content: '隐藏修订' } })
    expect((await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).difficultyStatus).toBe('CONFIRMED')
    await prisma.problemStatement.update({ where: { id: statement.id }, data: { isVisible: true } })
    await prisma.problem.update({ where: { id: problem.id }, data: { difficultyStatus: 'CONFIRMED' } })
    await prisma.problemStatement.delete({ where: { id: statement.id } })
    expect((await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).difficultyStatus).toBe('REVIEW_REQUIRED')
  })
  it('导入、相同刷新、评级更新与编辑保存不覆盖人工等级，来源观察幂等', async () => {
    const { actor, problem, input } = await fixture()
    const statement = await prisma.problemStatement.findFirstOrThrow({ where: { problemId: problem.id } })
    for (const difficulty of ['入门', '普及-', '普及-']) await persistFetchedProblem('luogu', 'P1001', { ...input, difficulty })
    const refreshed = await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })
    expect(refreshed).toMatchObject({ difficulty: 'D1', difficultyStatus: 'CONFIRMED', difficultyRevision: 1 })
    expect((await prisma.problemStatement.findFirstOrThrow({ where: { problemId: problem.id } })).id).toBe(statement.id)
    expect(refreshed.difficultyExternalRatings).toMatchObject({ luogu: { value: '普及-', observations: [{ value: '入门' }, { value: '普及-' }] } })
    const response = await updateProblem({ userId: actor.user.id, username: actor.user.username, accountRole: 'platform_admin' } as JwtPayload,
      String(problem.id), { title: refreshed.title, description: refreshed.description, expectedUpdatedAt: refreshed.updatedAt.toISOString() })
    expect((await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).difficultyStatus).toBe('CONFIRMED')
    expect(response.id).toBe(problem.id)
  })
  it('仅官方版本内容改变也要求复核，不依赖正文同时改变', async () => {
    const { problem, input } = await fixture()
    await persistFetchedProblem('luogu', 'P1001', { ...input, statements: [{ ...input.statements![0], content: '改为大整数求和' }] })
    expect(await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).toMatchObject({ difficulty: 'D1', difficultyStatus: 'REVIEW_REQUIRED' })
  })
  it('实际主来源刷新保留另一来源证据，附加绑定不能替代主身份', async () => {
    const { problem, input } = await fixture()
    const otherRating = { source: 'kattis', value: '3.4', observedAt: '2026-10-01T00:00:00.000Z',
      observations: [{ source: 'kattis', value: '3.4', observedAt: '2026-10-01T00:00:00.000Z' }] }
    // 第二来源作为既有证据夹具，不冒充系统具备附加绑定自动同步能力。
    await prisma.problem.update({ where: { id: problem.id }, data: {
      ojBindings: JSON.stringify([{ platform: 'luogu', problemId: 'P1001' }, { platform: 'kattis', problemId: 'sum' }]),
      difficultyExternalRatings: { ...problem.difficultyExternalRatings as object, kattis: otherRating },
    } })
    for (const difficulty of ['普及-', '普及-']) await persistFetchedProblem('luogu', 'P1001', { ...input, difficulty })
    const refreshed = await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })
    expect(refreshed).toMatchObject({ difficulty: 'D1', difficultyStatus: 'CONFIRMED', difficultyRevision: 1 })
    expect(refreshed.difficultyExternalRatings).toMatchObject({ kattis: otherRating, luogu: { value: '普及-', observations: [{ value: '入门' }, { value: '普及-' }] } })
    const imported = await persistFetchedProblem('kattis', 'sum', { ...input, title: '另一来源的独立主题目', difficulty: '4.2',
      source: { platform: 'kattis', problemId: 'sum', url: 'https://example.invalid/sum' } })
    expect(imported.problemId).not.toBe(problem.id)
    expect(await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).toEqual(refreshed)
    const separate = await prisma.problem.findUniqueOrThrow({ where: { id: imported.problemId } })
    expect(separate).toMatchObject({ platform: 'kattis', problemId: 'sum', difficultyStatus: 'PENDING', difficulty: null, difficultyLegacy: null })
    expect(separate.difficultyExternalRatings).toMatchObject({ kattis: { value: '4.2' } })
    expect(separate.difficultyExternalRatings).not.toHaveProperty('luogu')
  })
  it('同题并发刷新不丢失不同评级观察，相同评级重放不重复追加', async () => {
    const { problem, input } = await fixture()
    await Promise.all(['普及-', '提高'].map(difficulty => persistFetchedProblem('luogu', 'P1001', { ...input, difficulty })))
    const after = await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })
    const rating = (after.difficultyExternalRatings as any).luogu
    expect(rating.observations.map((observation: any) => observation.value).sort()).toEqual(['入门', '普及-', '提高'].sort())
    expect(after).toMatchObject({ difficulty: 'D1', difficultyStatus: 'CONFIRMED', difficultyRevision: 1 })
    await Promise.all(Array.from({ length: 3 }, () => persistFetchedProblem('luogu', 'P1001', { ...input, difficulty: rating.value })))
    expect((await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).difficultyExternalRatings).toEqual(after.difficultyExternalRatings)
  })
  it('事务回滚不留下难度失效的部分写入', async () => {
    const { problem } = await fixture()
    await expect(prisma.$transaction(async tx => {
      await tx.problem.update({ where: { id: problem.id }, data: { description: '不应保存' } })
      throw new Error('隔离测试主动回滚')
    })).rejects.toThrow('隔离测试主动回滚')
    expect(await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).toMatchObject({ description: problem.description, difficultyStatus: 'CONFIRMED', difficultyRevision: 1 })
  })
})
