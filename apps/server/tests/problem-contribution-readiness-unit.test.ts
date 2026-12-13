import { beforeEach, describe, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ contribution: false, hack: false, config: {} as any, versions: [] as any[], programs: [] as any[] }))
vi.mock('../src/prisma', () => ({ prisma: {
  problem: { findUnique: async () => ({ id: 8, status: 'published', libraryScope: 'school', dataContributionEnabled: state.contribution }) },
  problemHackConfig: { findUnique: async () => state.config },
  problemTestSetSlot: { findMany: async () => [{ slot: 'EVOLVING', judgeConfig: 'mode: acm', materializedPath: '.' }] },
  problemJudgeProgramVersion: { findFirst: async (query: any) => state.versions.find(item => item.id === query.where.id) || null, findMany: async () => [] },
  problemJudgeProgram: { findFirst: async (query: any) => state.programs.find(item => item.id === query.where.id && item.kind === query.where.kind) || null, findMany: async () => [] },
  wrongCorpusRevision: { findFirst: async () => null }, validatorSpec: { findFirst: async () => null },
} }))
vi.mock('../src/modules/problem/problem.access', () => ({ canModifyProblem: () => false, canViewProblem: () => true }))
vi.mock('../src/modules/problem/problem-contributor-access', () => ({ resolveProblemContributorAccess: async () => ({ grant: null }) }))
vi.mock('../src/modules/problem/problem.testset-slot.service', () => ({ testSetSlotAbsolutePath: () => '/unused' }))
vi.mock('../src/modules/problem/problem.hack.service', () => ({ parseJudgeConfig: () => ({}), resolveJudgeMode: () => 'acm' }))
vi.mock('../src/modules/problem/problem.subtask-readiness.service', () => ({ resolveSubtaskReadiness: async () => [] }))
import { resolveContributionContext } from '../src/modules/problem/problem.contribution-readiness.service'
beforeEach(() => {
  state.versions = [{ id: 101, programId: 1, origin: 'custom' }, { id: 102, programId: 2, origin: 'custom' }]
  state.programs = [{ id: 1, kind: 'standard', currentVersionId: '101' }, { id: 2, kind: 'validator', currentVersionId: '102' }]
  state.config = { enabled: false, standardProgramVersionId: '101', validatorProgramVersionId: '102', classifierProgramVersionId: null }
})
describe('高级能力统一支持数据贡献与 Hack', () => {
  it.each([[false, false], [false, true], [true, false], [true, true]])('贡献=%s、Hack=%s 时开启 Hack 即同步允许数据贡献', async (contribution, hack) => {
    state.contribution = contribution; state.config.enabled = hack
    const result = await resolveContributionContext({ userId: 2 } as never, '8')
    expect(result.public.canContribute).toBe(contribution || hack)
    expect(result.public.canHack).toBe(hack)
  })
  it('数字版本 ID 与字符串配置引用正常匹配，陈旧引用不能通过', async () => {
    state.config.enabled = true; state.contribution = false
    expect((await resolveContributionContext({ userId: 2 } as never, '8')).public.canHack).toBe(true)
    state.config.standardProgramVersionId = '999'
    expect((await resolveContributionContext({ userId: 2 } as never, '8')).public.canHack).toBe(false)
  })
})
