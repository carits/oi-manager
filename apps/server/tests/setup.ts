import { afterAll, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { removeDatabaseCredentials } from '../../../scripts/lib/test-no-database'

removeDatabaseCredentials(process.env)
const root = mkdtempSync(path.join(tmpdir(), 'oi-manager-unit-'))
process.env.TESTDATA_DIR = path.join(root, 'testdata')
process.env.STORAGE_ROOT = path.join(root, 'uploads')
afterAll(() => {
  if (path.dirname(root) !== path.resolve(tmpdir()) || !path.basename(root).startsWith('oi-manager-unit-')) {
    throw new Error('测试临时目录身份不匹配')
  }
  rmSync(root, { recursive: true, force: true })
})

// 保留枚举、SQL 构造器等纯函数，禁止在测试进程创建真实连接。
vi.mock('@prisma/client', async importOriginal => {
  const actual = await importOriginal<typeof import('@prisma/client')>()
  return {
    ...actual,
    PrismaClient: class {
      constructor() { throw new Error('测试禁止直连数据库，请使用模拟仓储或隔离服务 API') }
    },
  }
})
vi.mock('pg', () => {
  class BlockedConnection {
    constructor() { throw new Error('测试禁止直连数据库，请使用隔离服务 API') }
  }
  return { Client: BlockedConnection, Pool: BlockedConnection, default: { Client: BlockedConnection, Pool: BlockedConnection } }
})
