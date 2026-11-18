import { parseArgs } from 'node:util'
import { prisma } from '../src/prisma'
import { runProblemTransfer } from '../src/modules/problem/problem-transfer-worker'
import { finishProblemTransfer } from '../src/modules/problem/problem-transfer-cleanup'

const fields = {
  id: true,
  sourceProblemId: true,
  targetProblemId: true,
  status: true,
  stage: true,
  mode: true,
  targetScope: true,
  revision: true,
  leaseGeneration: true,
  leaseExpiresAt: true,
  stagingBytes: true,
  createdAt: true,
  updatedAt: true,
} as const

function print(value: unknown) {
  console.log(JSON.stringify(value, (_, item) => (typeof item === 'bigint' ? item.toString() : item), 2))
}

async function main() {
  const [mode, ...args] = process.argv.slice(2)
  const { values } = parseArgs({
    args,
    options: { id: { type: 'string' }, revision: { type: 'string' }, apply: { type: 'boolean' } },
  })
  if (!['inspect', 'audit', 'gc-plan', 'reconcile'].includes(mode) || (values.apply && mode !== 'reconcile'))
    throw new Error('INVALID_COMMAND')
  if (mode === 'inspect' || mode === 'reconcile') {
    if (!values.id) throw new Error('TRANSFER_ID_REQUIRED')
    const current = await prisma.problemTransfer.findUniqueOrThrow({ where: { id: values.id }, select: fields })
    const [assets, pins, events] = await Promise.all([
      prisma.problemTransferAsset.aggregate({ where: { transferId: current.id }, _count: true, _sum: { size: true } }),
      prisma.blobReference.count({ where: { ownerType: 'problem_transfer', ownerId: current.id } }),
      prisma.problemTransferEvent.findMany({
        where: { transferId: current.id },
        select: { revision: true, action: true, createdAt: true },
        orderBy: { revision: 'desc' },
        take: 30,
      }),
    ])
    const terminal =
      ['COMPLETED', 'CANCELLED'].includes(current.status) && ['CLEANUP', 'RELEASE_SNAPSHOT'].includes(current.stage)
    const runnable =
      ['QUEUED', 'RUNNING'].includes(current.status) && (!current.leaseExpiresAt || current.leaseExpiresAt <= new Date())
    print({
      task: current,
      assets,
      pins,
      events,
      recovery: terminal ? 'terminal_cleanup' : runnable ? 'resume_worker' : 'await_owner_or_live_worker',
    })
    if (values.apply) {
      if (String(current.revision) !== values.revision) throw new Error('EXPECTED_REVISION_REQUIRED')
      if (!terminal && !runnable) throw new Error('NO_AUTOMATIC_TRANSITION')
      if (terminal) await finishProblemTransfer(current.id, current.revision)
      else await runProblemTransfer(current.id, current.revision)
      print(await prisma.problemTransfer.findUniqueOrThrow({ where: { id: current.id }, select: fields }))
    }
    return
  }
  if (values.id || values.revision) throw new Error('UNEXPECTED_OPTION')
  if (mode === 'gc-plan') {
    print(
      await prisma.problemTransfer.findMany({
        where: { status: { in: ['CANCELLED', 'COMPLETED'] }, stage: { in: ['CLEANUP', 'RELEASE_SNAPSHOT'] } },
        select: fields,
        orderBy: { updatedAt: 'asc' },
        take: 100,
      }),
    )
    return
  }
  const [stages, transitions, space, invariants] = await prisma.$transaction(
    [
      prisma.problemTransfer.groupBy({
        by: ['status', 'stage'],
        _count: true,
        _sum: { stagingBytes: true },
        _min: { updatedAt: true },
      }),
      prisma.$queryRaw`WITH recent AS (
        SELECT "transferId", action, "createdAt", lead("createdAt") OVER (PARTITION BY "transferId" ORDER BY revision) AS next
        FROM "ProblemTransferEvent" WHERE "createdAt" > CURRENT_TIMESTAMP - interval '7 days')
        SELECT action, count(*) AS transitions,
               round(avg(EXTRACT(EPOCH FROM next - "createdAt"))::numeric, 1)::float8 AS "averageSeconds",
               round(max(EXTRACT(EPOCH FROM next - "createdAt"))::numeric, 1)::float8 AS "maxSeconds"
        FROM recent WHERE next IS NOT NULL GROUP BY action ORDER BY action`,
      prisma.personalLibraryUsage.aggregate({ _sum: { usedBytes: true, reservedBytes: true } }),
      prisma.$queryRaw<Array<Record<string, bigint>>>`SELECT
      (SELECT count(*) FROM "Problem" p WHERE p."migratedToProblemId" IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "ProblemTransfer" t JOIN "Problem" d ON d.id=t."targetProblemId"
        WHERE t.mode='MOVE' AND t.status='COMPLETED' AND t."sourceProblemId"=p.id AND d.id=p."migratedToProblemId"
          AND d."targetPendingTransferId" IS NULL)) AS "archivedWithoutHandoff",
      (SELECT count(*) FROM "ProblemTransfer" t LEFT JOIN "Problem" d ON d.id=t."targetProblemId"
        WHERE t.status='COMPLETED' AND (d.id IS NULL OR d."targetPendingTransferId" IS NOT NULL OR t."acceptedBy" IS NULL
          OR (t.mode='MOVE' AND t."sourceScope"='platform' AND (t."approvedBy" IS NULL OR t."approvedBy"=t."actorUserId")))) AS "invalidHandoff",
      (SELECT count(*) FROM "ProblemTransfer" t WHERE t.status='COMPLETED' AND NOT EXISTS (
        SELECT 1 FROM "ProblemAssetExportGrant" g WHERE g.id=t."exportGrantId" AND g."problemId"=t."sourceProblemId"
          AND g."actorUserId"=t."actorUserId" AND g."targetKey"=t."targetKey" AND g.profile=t.profile AND g.mode=t.mode AND g."reviewedBy" IS NOT NULL
          AND g."expiresAt">t."committedAt" AND (g."revokedAt" IS NULL OR g."revokedAt">=t."committedAt"))) AS "unlicensedAtCommit",
      (SELECT count(*) FROM "ProblemTransferAsset" a JOIN "ProblemTransfer" t ON t.id=a."transferId"
        WHERE t.status='COMPLETED' AND a.receipt IS NULL) AS "missingAssetReceipts",
      (SELECT count(*) FROM "BlobReference" r LEFT JOIN "ProblemTransfer" t ON t.id=r."ownerId"
        WHERE r."ownerType"='problem_transfer' AND (t.id IS NULL OR t.stage='FINISHED')) AS "orphanPins",
      (SELECT count(*) FROM "ProblemTransfer" WHERE stage='FINISHED' AND "stagingBytes"<>0) AS "leakedReservations"`,
    ],
    { isolationLevel: 'RepeatableRead' },
  )
  print({
    stages: stages.map((stage) => ({
      ...stage,
      oldestAgeSeconds: stage._min.updatedAt
        ? Math.max(0, Math.floor((Date.now() - stage._min.updatedAt.getTime()) / 1000))
        : null,
    })),
    transitions,
    personalLibraryBytes: space._sum,
    invariants: invariants[0],
  })
  if (Object.values(invariants[0]).some((value) => value > 0n)) process.exitCode = 2
}

main()
  .catch((error) => {
    // 查询异常可能携带私有资产元数据，诊断只输出稳定错误码。
    console.error(error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'TRANSFER_MAINTENANCE_FAILED')
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
