import type { PrismaClient } from '@prisma/client'
import '../../scripts/lib/test-no-database'

// 旧用例逐步移到授权 API。这里不导入运行时客户端，即使单独加载用例也无法连接。
export function blockedDatabase(): PrismaClient {
  return new Proxy({} as PrismaClient, {
    get() { throw new Error('浏览器测试禁止直连数据库，请使用隔离服务 API') },
  })
}
