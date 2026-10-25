import crypto from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { prisma } from '../src/prisma'
import { EVALUATION_LIMITS, EvaluationBudgetError, getEvaluationBudgetOverview, getUserEvaluationCreditOverview, reconcileEvaluationCreditReservations, reserveEvaluationCredits, settleEvaluationCredits, usageCredits } from '../src/modules/problem/problem.evaluation-budget.service'
import { createTestUser } from './helpers/testUser'

describe('Candidate evaluation budget', () => {
  it('reserves once, settles actual usage and releases the remainder', async () => {
    const accountUser = await createTestUser()
    const taskId = crypto.randomUUID(), userId = accountUser.user.id
    await reserveEvaluationCredits({ userId, manager: false, taskType: 'candidate', taskId, credits: 400 })
    await reserveEvaluationCredits({ userId, manager: false, taskType: 'candidate', taskId, credits: 400 })
    await settleEvaluationCredits({ taskType: 'candidate', taskId, reserved: 400, actual: 73 })
    const account = await prisma.evaluationCreditAccount.findFirstOrThrow({ where: { subjectId: String(userId) } })
    expect(account.reservedCredits).toBe(0)
    expect(account.consumedCredits).toBe(73)
    expect(account.availableCredits).toBe(EVALUATION_LIMITS.normalDailyCredits - 73)
    expect(await prisma.evaluationCreditLedgerEntry.count({ where: { taskId, accountId: account.id } })).toBe(2)
    const accountLedger = await prisma.evaluationCreditLedgerEntry.aggregate({ where: { taskId, accountId: account.id }, _sum: { amount: true } })
    expect(account.limitCredits + (accountLedger._sum.amount || 0)).toBe(account.availableCredits)
    const platform = await prisma.evaluationCreditAccount.findFirstOrThrow({ where: { subjectType: 'platform', subjectId: 'global' } })
    expect(platform.reservedCredits).toBe(0)
    expect(platform.consumedCredits).toBe(73)
    const overview = await getUserEvaluationCreditOverview(userId)
    expect(overview.today).toEqual({ reserved: 0, consumed: 73 })
    const platformOverview = await getEvaluationBudgetOverview()
    expect(platformOverview.users).toContainEqual(expect.objectContaining({
      subjectId: String(userId),
      username: accountUser.user.username,
    }))
  })

  it('rejects a reused task identity with a different user or amount', async () => {
    const userId = (await createTestUser()).user.id, taskId = crypto.randomUUID()
    await reserveEvaluationCredits({ userId, manager: false, taskType: 'candidate', taskId, credits: 400 })
    await expect(reserveEvaluationCredits({ userId, manager: false, taskType: 'candidate', taskId, credits: 401 }))
      .rejects.toMatchObject({ code: 'EVALUATION_RESERVATION_IDEMPOTENCY_CONFLICT' })
    await expect(reserveEvaluationCredits({ userId: (await createTestUser()).user.id, manager: false, taskType: 'candidate', taskId, credits: 400 }))
      .rejects.toMatchObject({ code: 'EVALUATION_RESERVATION_IDEMPOTENCY_CONFLICT' })
  })

  it('rejects non-finite actual usage without mutating a reservation', async () => {
    const userId = (await createTestUser()).user.id, taskId = crypto.randomUUID()
    await reserveEvaluationCredits({ userId, manager: false, taskType: 'candidate', taskId, credits: 400 })
    await expect(settleEvaluationCredits({ taskType: 'candidate', taskId, reserved: 400, actual: Number.NaN }))
      .rejects.toMatchObject({ code: 'EVALUATION_USAGE_INVALID' })
    expect(await prisma.evaluationCreditReservation.findUniqueOrThrow({ where: { taskType_taskId: { taskType: 'candidate', taskId } } }))
      .toMatchObject({ status: 'reserved', actualCredits: null })
  })

  it('rejects a second settlement that changes the actual usage', async () => {
    const userId = (await createTestUser()).user.id, taskId = crypto.randomUUID()
    await reserveEvaluationCredits({ userId, manager: false, taskType: 'candidate', taskId, credits: 400 })
    await settleEvaluationCredits({ taskType: 'candidate', taskId, reserved: 400, actual: 73 })
    await expect(settleEvaluationCredits({ taskType: 'candidate', taskId, reserved: 400, actual: 74 }))
      .rejects.toMatchObject({ code: 'EVALUATION_SETTLEMENT_IDEMPOTENCY_CONFLICT' })
    expect(await prisma.evaluationCreditReservation.findUniqueOrThrow({ where: { taskType_taskId: { taskType: 'candidate', taskId } } }))
      .toMatchObject({ status: 'settled', actualCredits: 73 })
  })

  it('rejects reserve ledgers without an authoritative reservation without changing accounts', async () => {
    const userId = (await createTestUser()).user.id, taskId = crypto.randomUUID()
    const periodStart = new Date(Date.UTC(2026, 0, 1))
    const freeAccount = await prisma.evaluationCreditAccount.create({ data: {
      subjectType: 'legacy-user', subjectId: String(userId), periodStart, limitCredits: 1_000, availableCredits: 600, reservedCredits: 400,
    } })
    const platformAccount = await prisma.evaluationCreditAccount.create({ data: {
      subjectType: 'legacy-platform', subjectId: crypto.randomUUID(), periodStart, limitCredits: 1_000, availableCredits: 600, reservedCredits: 400,
    } })
    const freeAccountId = freeAccount.id, platformAccountId = platformAccount.id
    await prisma.evaluationCreditLedgerEntry.createMany({ data: [
      { accountId: freeAccountId, type: 'reserve', amount: -400, idempotencyKey: `reserve:legacy:${taskId}`, taskType: 'legacy', taskId },
      { accountId: platformAccountId, type: 'reserve', amount: -400, idempotencyKey: `reserve-platform:legacy:${taskId}`, taskType: 'legacy', taskId },
    ] })

    const wallet = await prisma.evaluationCreditWallet.create({ data: { userId, availableCredits: 500 } })
    const ledger = await prisma.evaluationCreditLedgerEntry.findMany({ where: { taskType: 'legacy', taskId }, orderBy: { id: 'asc' } })
    for (const input of [{ reserved: 399, actual: 73 }, { reserved: 400, actual: 73 }, { reserved: 400, actual: 74 }]) {
      await expect(settleEvaluationCredits({ taskType: 'legacy', taskId, ...input }))
        .rejects.toMatchObject({ statusCode: 404, code: 'EVALUATION_RESERVATION_NOT_FOUND' })
    }
    expect(await prisma.evaluationCreditAccount.findUniqueOrThrow({ where: { id: freeAccountId } })).toEqual(freeAccount)
    expect(await prisma.evaluationCreditAccount.findUniqueOrThrow({ where: { id: platformAccountId } })).toEqual(platformAccount)
    expect(await prisma.evaluationCreditWallet.findUniqueOrThrow({ where: { userId } })).toEqual(wallet)
    expect(await prisma.evaluationCreditLedgerEntry.findMany({ where: { taskType: 'legacy', taskId }, orderBy: { id: 'asc' } })).toEqual(ledger)
    expect(await prisma.evaluationCreditReservation.count({ where: { taskType: 'legacy', taskId } })).toBe(0)
    expect(await prisma.evaluationCreditWalletEntry.count({ where: { walletId: wallet.id } })).toBe(0)
  })

  it('settles across UTC midnight against the original accounts and remains idempotent', async () => {
    const userId = (await createTestUser()).user.id, taskId = crypto.randomUUID()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-10-24T23:59:59Z'))
      await reserveEvaluationCredits({ userId, manager: false, taskType: 'candidate', taskId, credits: 400 })
      const original = await prisma.evaluationCreditReservation.findUniqueOrThrow({ where: { taskType_taskId: { taskType: 'candidate', taskId } } })
      vi.setSystemTime(new Date('2026-10-25T00:00:01Z'))
      await reserveEvaluationCredits({ userId, manager: false, taskType: 'candidate', taskId: crypto.randomUUID(), credits: 200 })
      const nextDay = await prisma.evaluationCreditAccount.findMany({ where: { periodStart: new Date('2026-10-25T00:00:00Z') }, orderBy: { id: 'asc' } })
      expect(nextDay).toHaveLength(2)
      await settleEvaluationCredits({ taskType: 'candidate', taskId, reserved: 400, actual: 73 })
      await settleEvaluationCredits({ taskType: 'candidate', taskId, reserved: 400, actual: 73 })
      for (const accountId of [original.freeAccountId!, original.platformAccountId]) {
        const account = await prisma.evaluationCreditAccount.findUniqueOrThrow({ where: { id: accountId } })
        expect(account).toMatchObject({ periodStart: new Date('2026-10-24T00:00:00Z'), reservedCredits: 0, consumedCredits: 73 })
        const ledger = await prisma.evaluationCreditLedgerEntry.findMany({ where: { accountId, taskId } })
        expect(ledger).toHaveLength(2)
        expect(account.limitCredits + ledger.reduce((sum, row) => sum + row.amount, 0)).toBe(account.availableCredits)
      }
      expect(await prisma.evaluationCreditAccount.findMany({ where: { periodStart: new Date('2026-10-25T00:00:00Z') }, orderBy: { id: 'asc' } })).toEqual(nextDay)
      expect(await prisma.evaluationCreditReservation.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({ status: 'settled', actualCredits: 73 })
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails closed when a user asks beyond the daily hard limit', async () => {
    await expect(reserveEvaluationCredits({ userId: (await createTestUser()).user.id, manager: false, taskType: 'candidate', taskId: crypto.randomUUID(), credits: EVALUATION_LIMITS.normalDailyCredits + 1 })).rejects.toBeInstanceOf(EvaluationBudgetError)
  })

  it('serializes concurrent reservations without exceeding the user or platform budget', async () => {
    const accountUser = await createTestUser()
    const userId = accountUser.user.id
    await prisma.evaluationCreditWallet.create({ data: {
      userId, availableCredits: 5_000,
    } })
    const results = await Promise.allSettled(Array.from({ length: 4 }, () =>
      reserveEvaluationCredits({ userId, manager: false, taskType: 'candidate', taskId: crypto.randomUUID(), credits: 5_000 })))

    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(3)
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected')).toMatchObject({
      reason: { code: 'EVALUATION_DAILY_USAGE_LIMIT' },
    })
    const account = await prisma.evaluationCreditAccount.findFirstOrThrow({ where: { subjectType: 'user', subjectId: String(userId) } })
    const platform = await prisma.evaluationCreditAccount.findFirstOrThrow({ where: { subjectType: 'platform', subjectId: 'global' } })
    const wallet = await prisma.evaluationCreditWallet.findUniqueOrThrow({ where: { userId } })
    expect(account.reservedCredits).toBe(EVALUATION_LIMITS.normalDailyCredits)
    expect(account.availableCredits).toBe(0)
    expect(wallet.reservedCredits).toBe(5_000)
    expect(platform.reservedCredits).toBe(15_000)
    expect(await prisma.evaluationCreditReservation.count({ where: { userId, status: 'reserved' } })).toBe(3)
  })

  it('charges executions, CPU and generated bytes deterministically', () => {
    expect(usageCredits({ executions: 10, cpuMs: 250, generatedBytes: 2 * 1024 * 1024 })).toBe(15)
  })

  it('upgrades the daily free account when a later task has manager entitlement', async () => {
    const userId = (await createTestUser()).user.id
    await reserveEvaluationCredits({ userId, manager: false, taskType: 'candidate', taskId: crypto.randomUUID(), credits: 400 })
    await reserveEvaluationCredits({ userId, manager: true, taskType: 'candidate', taskId: crypto.randomUUID(), credits: 20_000 })
    const account = await prisma.evaluationCreditAccount.findFirstOrThrow({ where: { subjectType: 'user', subjectId: String(userId) } })
    expect(account.limitCredits).toBe(EVALUATION_LIMITS.managerDailyCredits)
  })

  it('releases an old orphan reservation through the reconciliation worker', async () => {
    const taskId = '2147483640', userId = (await createTestUser()).user.id
    await reserveEvaluationCredits({ userId, manager: false, taskType: 'candidate_generation', taskId, credits: 400 })
    await prisma.evaluationCreditReservation.update({ where: { taskType_taskId: { taskType: 'candidate_generation', taskId } }, data: { createdAt: new Date(Date.now() - 11 * 60_000) } })
    expect(await reconcileEvaluationCreditReservations()).toMatchObject({ released: 1, failed: 0 })
    const reservation = await prisma.evaluationCreditReservation.findUniqueOrThrow({ where: { taskType_taskId: { taskType: 'candidate_generation', taskId } } })
    expect(reservation.status).toBe('released')
  })
})
