import { beforeEach, describe, expect, it, vi } from 'vitest'
const database = { upsert: vi.fn(), findUnique: vi.fn(), count: vi.fn() }
const sequenceClient = { carits_sequence: { upsert: database.upsert } } as unknown as Parameters<typeof generateCaritsProblemId>[0]
import { generateCaritsProblemId } from '../src/modules/problem/problem.helpers'
import { canChangePrimaryIdentity } from '../src/modules/problem/problem.identity'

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
  it('Carits 草稿也不能修改主身份，不依赖提交或引用数量', async () => {
    const client = { problem: { findUnique: database.findUnique }, submission: { count: database.count } } as unknown as Parameters<typeof canChangePrimaryIdentity>[0]
    expect(await canChangePrimaryIdentity(client, { id: 'problem', platform: 'carits', status: 'draft', publishedAt: null })).toBe(false)
    expect(database.findUnique).not.toHaveBeenCalled()
    expect(database.count).not.toHaveBeenCalled()
  })
})
