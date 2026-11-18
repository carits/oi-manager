import type { Prisma } from '@prisma/client'

export class PersonalProblemQuotaError extends Error {
  readonly statusCode = 409
  readonly code = 'PERSONAL_PROBLEM_QUOTA'
  constructor() {
    super('个人题库已达到 20 道题的额度')
  }
}

/** 事务内锁定个人题库，同一额度覆盖创建与接收。 */
export async function reservePersonalProblemSlot(tx: Prisma.TransactionClient, userId: number) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(${userId}::int, 8371) IS NULL AS locked`
  const used = await tx.problem.count({ where: { personalOwnerUserId: userId } })
  if (used >= 20) throw new PersonalProblemQuotaError()
}

/** 明确设置的非法额度应阻止执行，避免错误配置意外扩大容量。 */
export function transferCapacity(key: string, defaultValue: number) {
  const raw = process.env[key]
  if (raw === undefined) return defaultValue
  const value = Number(raw)
  if (!/^[1-9][0-9]*$/.test(raw) || !Number.isSafeInteger(value)) throw new Error('TRANSFER_CAPACITY_CONFIG_INVALID')
  return value
}
