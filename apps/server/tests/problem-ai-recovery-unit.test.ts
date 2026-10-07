import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  create: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), log: vi.fn(), statement: vi.fn(),
  requireProblem: vi.fn(), deepSeek: vi.fn(), reserve: vi.fn(), settle: vi.fn(), release: vi.fn(),
  compile: vi.fn(), createProgram: vi.fn(), createVersion: vi.fn(), createSpec: vi.fn(), validate: vi.fn(),
}))
vi.mock('../src/prisma', () => ({ prisma: {
  aiGenerationRequest: { create: mocks.create, findUnique: mocks.findUnique, findFirst: mocks.findFirst, update: mocks.update },
  problemStatement: { findFirst: mocks.statement }, aiUsageLog: { create: mocks.log },
} }))
vi.mock('../src/lib/ai-translate/deepseek', () => ({ callDeepSeek: mocks.deepSeek }))
vi.mock('../src/modules/ai/ai-token.service', () => ({
  reserveAiTokens: mocks.reserve, settleAiTokens: mocks.settle, releaseAiTokens: mocks.release,
  AiTokenError: class extends Error { code = 'TOKEN_LIMIT'; statusCode = 409 },
}))
vi.mock('../src/modules/problem/problem.judge-program.service', () => ({
  requireProgramProblem: mocks.requireProblem, compileJudgeProgram: mocks.compile,
  createJudgeProgram: mocks.createProgram, createJudgeProgramVersion: mocks.createVersion,
}))
vi.mock('../src/modules/problem/problem.validator-spec.service', () => ({
  createValidatorSpec: mocks.createSpec, validateAndCompileSpec: mocks.validate,
}))
import { generateAiValidator, generateAiValidatorSpec, getAiValidatorRequest, saveAiValidator } from '../src/modules/problem/application/problem-ai-validator.service'

const user = { userId: 'owner', accountRole: 'platform_admin' } as any
const requestId = '6ff90d51-188b-49ac-80df-217e4c098324'

describe('AI 原请求恢复与额度幂等（全部依赖模拟，不连接数据库）', () => {
  let records: Map<string, any>
  beforeEach(() => {
    vi.resetAllMocks(); records = new Map()
    mocks.reserve.mockResolvedValue(undefined); mocks.settle.mockResolvedValue(undefined); mocks.release.mockResolvedValue(undefined); mocks.compile.mockResolvedValue(undefined)
    mocks.statement.mockResolvedValue({ id: 'statement', content: '计算两个整数之和' })
    mocks.create.mockImplementation(async ({ data }: any) => {
      if (records.has(data.id)) throw { code: 'P2002' }
      const row = { ...data, parentRequestId: data.parentRequestId || null }
      records.set(row.id, row); return row
    })
    mocks.findUnique.mockImplementation(async ({ where }: any) => records.get(where.id) || null)
    mocks.update.mockImplementation(async ({ where, data }: any) => {
      const row = { ...records.get(where.id), ...data }; records.set(where.id, row); return row
    })
    mocks.deepSeek.mockResolvedValue({ content: JSON.stringify({ validatorSource: 'int main() { return 0; }', validTests: ['1 2'], invalidTests: ['a b'] }), usage: { promptTokens: 20, completionTokens: 30, totalTokens: 50 } })
    mocks.validate.mockReturnValue({ source: 'int main() { return 0; }' })
  })
  it('重复源码生成请求返回原记录，只预占、调用和结算一次', async () => {
    const input = { user, problemId: 'problem', statementId: 'statement', requestId }
    const first = await generateAiValidator(input), replay = await generateAiValidator(input)
    expect(first.id).toBe(requestId); expect(replay.id).toBe(first.id)
    expect(mocks.deepSeek).toHaveBeenCalledTimes(1)
    expect(mocks.reserve).toHaveBeenCalledTimes(1); expect(mocks.settle).toHaveBeenCalledTimes(1)
  })
  it('规则生成同样复用原记录，不重复扣额度', async () => {
    mocks.deepSeek.mockResolvedValue({ content: JSON.stringify({ spec: { version: 1, input: [], strictEof: true } }), usage: { promptTokens: 20, completionTokens: 30, totalTokens: 50 } })
    const input = { user, problemId: 'problem', requestId }
    await generateAiValidatorSpec(input); await generateAiValidatorSpec(input)
    expect(mocks.deepSeek).toHaveBeenCalledTimes(1); expect(mocks.reserve).toHaveBeenCalledTimes(1)
  })
  it('仍在处理的原请求不会再次启动外部生成', async () => {
    await generateAiValidator({ user, problemId: 'problem', requestId })
    records.get(requestId).status = 'running'
    const replay = await generateAiValidator({ user, problemId: 'problem', requestId })
    expect(replay.status).toBe('running'); expect(mocks.deepSeek).toHaveBeenCalledTimes(1)
  })
  it.each(['userId', 'problemId', 'action', 'promptHash'])('同编号但 %s 不匹配拒绝，不再调用 AI', async field => {
    await generateAiValidator({ user, problemId: 'problem', requestId })
    records.get(requestId)[field] = 'different'
    await expect(generateAiValidator({ user, problemId: 'problem', requestId })).rejects.toMatchObject({ statusCode: 409, code: 'AI_REQUEST_CONFLICT' })
    expect(mocks.deepSeek).toHaveBeenCalledTimes(1); expect(mocks.reserve).toHaveBeenCalledTimes(1)
  })
  it('原记录读取限定本人、同题和两种输入检查职责', async () => {
    mocks.findFirst.mockResolvedValue({ id: requestId, action: 'validator_spec' })
    await getAiValidatorRequest(user, 'problem', requestId)
    expect(mocks.findFirst).toHaveBeenCalledWith({ where: { id: requestId, problemId: 'problem', userId: 'owner', action: { in: ['validator', 'validator_spec'] } } })
  })
  it('规则记录不能从源码保存入口混入评测程序', async () => {
    mocks.findFirst.mockResolvedValue({ id: requestId, action: 'validator_spec', status: 'completed', compileStatus: 'passed' })
    await expect(saveAiValidator({ user, problemId: 'problem', requestId })).rejects.toMatchObject({ code: 'AI_REQUEST_KIND_INVALID' })
    expect(mocks.createProgram).not.toHaveBeenCalled()
  })
  it('外部生成失败保留失败记录，未返回用量时释放预占', async () => {
    mocks.deepSeek.mockRejectedValue(new Error('timeout'))
    await expect(generateAiValidator({ user, problemId: 'problem', requestId })).rejects.toThrow('timeout')
    expect(records.get(requestId).status).toBe('failed'); expect(mocks.release).toHaveBeenCalledTimes(1)
    await generateAiValidator({ user, problemId: 'problem', requestId })
    expect(mocks.deepSeek).toHaveBeenCalledTimes(1)
  })
})
