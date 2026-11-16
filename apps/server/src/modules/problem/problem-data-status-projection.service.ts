import type { ProblemTestSetSlotKind, Prisma } from '@prisma/client'
import { prisma } from '../../prisma'

export type ProjectionState = 'ready' | 'unconfigured' | 'incomplete' | 'checking' | 'unavailable' | 'error' | 'unknown'

export async function invalidateProblemDataStatusProjection(
  problemId: number,
  slot: ProblemTestSetSlotKind | undefined,
  reason: string,
) {
  const slots: ProblemTestSetSlotKind[] = slot ? [slot] : ['STABLE', 'EVOLVING']
  await prisma.$transaction(async tx => {
    for (const slotKind of slots) {
      await tx.problemDataStatusProjection.upsert({
        where: { problemId_slot: { problemId, slot: slotKind } },
        update: {
          state: 'unknown', canSubmit: false, reasonCodes: ['STATUS_INVALIDATED'],
          invalidatedAt: new Date(), invalidationReason: reason,
        },
        create: {
          problemId, slot: slotKind, state: 'unknown', canSubmit: false,
          reasonCodes: ['STATUS_INVALIDATED'], statusRevision: 'invalidated',
          invalidatedAt: new Date(), invalidationReason: reason,
        },
      })
    }
  })
}

export async function upsertProblemDataStatusProjection(input: {
  problemId: number
  slot: ProblemTestSetSlotKind
  state: ProjectionState
  canSubmit: boolean
  reasonCodes: string[]
  formalCaseCount: number
  sampleCaseCount: number
  statusRevision: string
  checkedAt?: Date
  verifiedAt?: Date | null
}) {
  const data = {
    state: input.state,
    canSubmit: input.canSubmit,
    reasonCodes: [...new Set(input.reasonCodes)],
    formalCaseCount: input.formalCaseCount,
    sampleCaseCount: input.sampleCaseCount,
    statusRevision: input.statusRevision,
    checkedAt: input.checkedAt || new Date(),
    verifiedAt: input.verifiedAt || null,
    invalidatedAt: null,
    invalidationReason: null,
  } satisfies Prisma.ProblemDataStatusProjectionUpdateInput
  return prisma.problemDataStatusProjection.upsert({
    where: { problemId_slot: { problemId: input.problemId, slot: input.slot } },
    update: data,
    create: { problemId: input.problemId, slot: input.slot, ...data },
  })
}

export async function getProblemDataStatusProjection(problemId: number, slot: ProblemTestSetSlotKind) {
  return prisma.problemDataStatusProjection.findUnique({ where: { problemId_slot: { problemId, slot } } })
}
