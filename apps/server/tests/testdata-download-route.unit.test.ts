import express from 'express'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { testdataRouter } from '../src/routes/testdata'

const sources = vi.hoisted(() => ({
  local: vi.fn(),
  remote: vi.fn(),
  remoteMode: vi.fn(),
}))

vi.mock('../src/middleware/auth', () => ({
  authenticate: (req: express.Request & { user?: { id: string } }, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: '1' }
    next()
  },
}))
vi.mock('../src/modules/testdata/application/testdata.service', async importOriginal => ({
  ...await importOriginal<object>(),
  authorizeTestdata: vi.fn(),
  resolveTestdataDownload: vi.fn().mockResolvedValue({ filename: '1.in' }),
}))
vi.mock('../src/modules/testdata/testdata-storage', async importOriginal => ({
  ...await importOriginal<object>(),
  createTestdataReadStream: sources.local,
}))
vi.mock('../src/modules/judge/application/judge-data-replica.service', async importOriginal => ({
  ...await importOriginal<object>(),
  judgeLocalDataMode: sources.remoteMode,
}))
vi.mock('../src/modules/judge/application/judge-local-data-relay.service', async importOriginal => ({
  ...await importOriginal<object>(),
  streamJudgeLocalTestdataDownload: sources.remote,
}))

describe('测试数据文件下载', () => {
  const app = express().use(testdataRouter)
  const fileIdPath = '/problems/7/testdata/files/14/download'
  const filenamePath = '/problems/7/testdata/download/1.in'

  beforeEach(() => {
    vi.clearAllMocks()
    sources.remoteMode.mockReturnValue(false)
  })

  it.each([fileIdPath, filenamePath])('异步打开文件失败时仅当前请求返回错误（%s）', async path => {
    sources.local.mockImplementationOnce(() => {
      const stream = new Readable({ read() {} })
      process.nextTick(() => stream.destroy(Object.assign(new Error('Read denied'), { code: 'EACCES' })))
      return stream
    }).mockImplementationOnce(() => createReadStream(__filename))

    const failed = await request(app).get(path)
    expect(failed.status).toBe(500)
    expect(failed.headers['content-disposition']).toBeUndefined()
    expect(failed.body).toEqual({ success: false, message: 'Testdata operation failed' })

    const succeeded = await request(app).get(path)
    expect(succeeded.status).toBe(200)
    expect(succeeded.headers['content-disposition']).toContain('1.in')
    expect(Buffer.isBuffer(succeeded.body)).toBe(true)
    expect(succeeded.body.length).toBeGreaterThan(0)
  })

  it('保留固定 Judge 下载的内容和摘要响应头', async () => {
    sources.remoteMode.mockReturnValue(true)
    sources.remote.mockResolvedValue({ stream: Readable.from(['abc']), size: 3, sha256: 'a'.repeat(64) })
    const result = await request(app).get(fileIdPath)
    expect(result.status).toBe(200)
    expect(result.body).toEqual(Buffer.from('abc'))
    expect(result.headers['content-length']).toBe('3')
    expect(result.headers['x-content-sha256']).toBe('a'.repeat(64))
    expect(sources.local).not.toHaveBeenCalled()
  })
})
