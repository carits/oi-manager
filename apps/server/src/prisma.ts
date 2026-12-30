import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

// 允许导入纯函数，禁止测试直接访问真实仓储。
const testProcess = process.env.OI_TEST_PROCESS === '1' || Boolean(process.env.VITEST) || process.env.NODE_ENV === 'test'
export const prisma = testProcess
  ? new Proxy({} as PrismaClient, {
      get() { throw new Error('测试禁止直连数据库，请使用模拟仓储或隔离服务 API') },
    })
  : globalForPrisma.prisma ?? new PrismaClient()

if (!testProcess && process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma
