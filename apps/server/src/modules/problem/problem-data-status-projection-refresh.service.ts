import type { ProblemTestSetSlotKind } from '@prisma/client'
import { prisma } from '../../prisma'
import { getSlotJudgeReadiness } from './problem.judge-readiness.service'
import { classifyProblemDataState, problemDataReasonCodes } from './problem-data-readiness.service'
import { upsertProblemDataStatusProjection } from './problem-data-status-projection.service'
import { syncLatestTestdataImportOperation } from '../testdata/application/testdata-import.service'

async function refreshOne(problemId: number, slotKind: ProblemTestSetSlotKind) {
  const [slot, home, cases, groupedCases] = await Promise.all([
    prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: slotKind } }, select: { fencingToken: true, updatedAt: true } }),
    prisma.problemJudgeHome.findUnique({
      where: { problemId },
      select: {
        dataRevision: true,
        dataVerifiedAt: true,
        dataManifestHash: true,
        currentInventorySnapshotId: true,
        inventorySequence: true,
        verifiedConnectionId: true,
        verifiedProcessBootId: true,
        verifiedDataVolumeId: true,
      },
    }),
    prisma.problemTestSetSlotCase.findMany({ where: { problemId, slot: slotKind }, select: { inputObjectId: true, outputObjectId: true, source: true } }),
    prisma.problemTestSetSlotGroupCase.findMany({ where: { problemId, slot: slotKind }, select: { inputObjectId: true, outputObjectId: true, source: true } }),
  ])
  const latestOperation = await syncLatestTestdataImportOperation(problemId, slotKind)
  const readiness = await getSlotJudgeReadiness(problemId, slotKind)
  const state = classifyProblemDataState(Boolean(slot), readiness, latestOperation)
  const active = [...cases, ...groupedCases]
  const formal = new Set(active.filter(item => item.source !== 'sample').map(item => `${item.inputObjectId}:${item.outputObjectId}`))
  const samples = new Set(active.filter(item => item.source === 'sample').map(item => `${item.inputObjectId}:${item.outputObjectId}`))
  const statusRevision = [
    slotKind,
    slot?.fencingToken ?? 0,
    slot?.updatedAt?.getTime() ?? 0,
    home?.dataRevision?.toString() ?? '0',
    home?.currentInventorySnapshotId ?? '',
    home?.inventorySequence?.toString() ?? '',
    home?.dataManifestHash ?? '',
    home?.verifiedConnectionId ?? '',
    home?.verifiedProcessBootId ?? '',
    home?.verifiedDataVolumeId ?? '',
  ].join(':')
  await upsertProblemDataStatusProjection({
    problemId,
    slot: slotKind,
    state,
    canSubmit: state === 'ready',
    reasonCodes: readiness.ready ? [] : problemDataReasonCodes(readiness, latestOperation),
    formalCaseCount: formal.size,
    sampleCaseCount: samples.size,
    statusRevision,
    // A readiness check is not itself physical verification.  Only the
    // authenticated inventory transaction may advance verifiedAt; legacy
    // local mode therefore remains explicitly unverified when that evidence
    // is absent.
    verifiedAt: home?.dataVerifiedAt ?? null,
  })
}

export async function refreshProblemDataStatusProjection(problemId: number, slot?: ProblemTestSetSlotKind) {
  const slots: ProblemTestSetSlotKind[] = slot ? [slot] : ['STABLE', 'EVOLVING']
  for (const slotKind of slots) await refreshOne(problemId, slotKind)
}

/** Small, bounded worker used after durable slot/inventory events. */
export async function refreshInvalidatedProblemDataStatusProjections(limit = 100) {
  const rows = await prisma.problemDataStatusProjection.findMany({
    where: { invalidatedAt: { not: null } },
    orderBy: { invalidatedAt: 'asc' },
    take: limit,
    select: { problemId: true, slot: true },
  })
  let refreshed = 0
  for (const row of rows) {
    try {
      await refreshOne(row.problemId, row.slot)
      refreshed++
    } catch {
      // Keep the invalidation marker so the next sweep retries it.
    }
  }
  return { scanned: rows.length, refreshed }
}

/**
 * Best-effort invalidation is intentionally not part of the user mutation
 * transaction. If the marker write is interrupted, a projection can remain
 * apparently valid even though its underlying slot or Home changed. Refresh
 * a small age-ordered batch as a durable safety net; this keeps ordinary list
 * requests cheap while bounding the time a missed event can leave stale data.
 */
export async function refreshStaleProblemDataStatusProjections(limit = 100, maxAgeMs = 5 * 60_000) {
  const cutoff = new Date(Date.now() - maxAgeMs)
  const rows = await prisma.problemDataStatusProjection.findMany({
    where: { invalidatedAt: null, checkedAt: { lt: cutoff } },
    orderBy: { checkedAt: 'asc' },
    take: limit,
    select: { problemId: true, slot: true },
  })
  let refreshed = 0
  for (const row of rows) {
    try {
      await refreshOne(row.problemId, row.slot)
      refreshed++
    } catch {
      // A later sweep retries the same row; do not hide a durable failure by
      // deleting the projection or marking it current.
    }
  }
  return { scanned: rows.length, refreshed }
}

/**
 * Hydrate projections for problems created after the migration (or imported
 * from an older database). This is intentionally bounded so a list request
 * never has to calculate readiness for the whole library synchronously.
 */
export async function refreshMissingProblemDataStatusProjections(limit = 100) {
  let scanned = 0
  let refreshed = 0
  for (const slot of ['STABLE', 'EVOLVING'] as const) {
    const rows = await prisma.problem.findMany({
      where: { DataStatusProjections: { none: { slot } } },
      orderBy: { id: 'asc' },
      take: limit,
      select: { id: true },
    })
    scanned += rows.length
    for (const row of rows) {
      try {
        await refreshProblemDataStatusProjection(row.id, slot)
        refreshed++
      } catch {
        // Leave the row missing so the next bounded sweep retries it.
      }
    }
  }
  return { scanned, refreshed }
}
