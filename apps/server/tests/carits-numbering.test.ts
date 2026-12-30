import { beforeEach, describe, expect, it, vi } from 'vitest'
const database = { upsert: vi.fn() }
const sequenceClient = { carits_sequence: { upsert: database.upsert } } as unknown as Parameters<typeof generateCaritsProblemId>[0]
import { generateCaritsProblemId } from '../src/modules/problem/problem.helpers'
import { ProblemCreateInputSchema } from '@oi-manager/contracts'

beforeEach(() => vi.clearAllMocks())
describe('Carits 服务端题号规则', () => {
  it('固定序列从 1000 起分配，使用单条原子递增而非先读后写', async () => {
    database.upsert.mockResolvedValue({ id: 1, nextId: 1001 })
    expect(await generateCaritsProblemId(sequenceClient)).toBe('1000')
    expect(database.upsert).toHaveBeenCalledWith({
      where: { id: 1 }, create: { id: 1, nextId: 1001 }, update: { nextId: { increment: 1 } },
    })
  })
  it('分配使用创建事务的客户端，不单独访问全局连接', async () => {
    const upsert = vi.fn().mockResolvedValue({ id: 1, nextId: 1043 })
    const client = { carits_sequence: { upsert } } as unknown as Parameters<typeof generateCaritsProblemId>[0]
    expect(await generateCaritsProblemId(client)).toBe('1042')
    expect(upsert).toHaveBeenCalledTimes(1)
    expect(database.upsert).not.toHaveBeenCalled()
  })
  it('异常的低位序列不产生 1000 以下的题号', async () => {
    database.upsert.mockResolvedValue({ id: 1, nextId: 999 })
    await expect(generateCaritsProblemId(sequenceClient)).rejects.toThrow('题号分配状态异常')
  })
  it('建题可以只传标题，兼容显式 Carits，拒绝外部 OJ 和自定义题号', () => {
    const draft = { title: '自动编号' }
    expect(ProblemCreateInputSchema.safeParse(draft).success).toBe(true)
    expect(ProblemCreateInputSchema.safeParse({ ...draft, platform: 'carits' }).success).toBe(true)
    for (const identity of [{ platform: 'hdu' }, { platform: 'hdu', problemId: '1000' }, { problemId: '1000' }, { platform: 'carits', problemId: '1000' }]) {
      expect(ProblemCreateInputSchema.safeParse({ ...draft, ...identity }).success).toBe(false)
    }
  })
})
