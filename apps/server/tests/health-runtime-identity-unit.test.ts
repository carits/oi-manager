import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReadinessResponseSchema } from '@oi-manager/contracts'
import { resolveReadiness } from '../src/modules/system/health.service'
import { setApiRuntimeState } from '../src/modules/system/api-runtime-identity'
import { prisma } from '../src/prisma'

vi.mock('../src/prisma', () => ({ prisma: { $queryRaw: vi.fn() } }))
afterEach(() => { vi.resetAllMocks(); setApiRuntimeState('running') })
describe('只读 readiness 的运行身份', () => {
  it('无清单时业务数据库正常仍按既有 readiness 响应，同时显式报告未知身份', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ ready: 1 }]); const result = await resolveReadiness()
    expect(result.statusCode).toBe(200); const value = ReadinessResponseSchema.parse(result.response)
    expect(value.status).toBe('ready'); expect(value.runtime).toMatchObject({ component: 'api', instance: 0, pid: process.pid, state: 'running' })
    expect(value.runtime?.processBootId).toMatch(/^[a-f0-9-]{36}$/)
    // 隔离源码树没有制品清单；数据库 ready 不能充当可信制品证明。
    expect(value.release).toBeNull(); expect(value.runtime?.identityStatus).toBe('missing')
  })
  it('数据库失败仍保留同一进程身份，不以数据库失败重建启动标识', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ ready: 1 }]).mockRejectedValueOnce(new Error('isolated-db-unavailable'))
    const ready = await resolveReadiness(), failed = await resolveReadiness()
    expect(failed.statusCode).toBe(503); expect(failed.response.runtime?.processBootId).toBe(ready.response.runtime?.processBootId)
    expect(JSON.stringify(failed.response)).not.toContain('isolated-db-unavailable')
  })
  it('API 排空状态不会作为新进程报告，消费方可拒绝仍在 draining 的 API', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ ready: 1 }]); const before = await resolveReadiness(); setApiRuntimeState('draining'); const during = await resolveReadiness()
    expect(during.response.runtime?.state).toBe('draining'); expect(during.response.runtime?.processBootId).toBe(before.response.runtime?.processBootId)
  })
})
