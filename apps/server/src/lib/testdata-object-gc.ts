import fs from 'fs'
import path from 'path'
import type { Prisma } from '@prisma/client'
import { prisma } from '../prisma'
import { acquireProblemMutationLock } from '../modules/problem/problem.testset-slot.service'

const TESTDATA_ROOT = path.resolve(process.env.TESTDATA_DIR || path.join(process.cwd(), 'testdata'))

const unreferenced = {
  SlotCaseInputs: { none: {} },
  SlotCaseOutputs: { none: {} },
  SlotGroupInputs: { none: {} },
  SlotGroupOutputs: { none: {} },
  CandidateInputs: { none: {} },
  CandidateOutputs: { none: {} },
  DeliveryObjects: { none: {} },
} satisfies Prisma.TestdataObjectWhereInput

export async function collectOrphanTestdataObjects(options: { olderThanMs?: number; limit?: number } = {}) {
  // 只清理过期交付元数据。额外保留两分钟，覆盖最多三十秒的在途读取。
  const expired = await prisma.dataDeliveryWindow.findMany({
    where: { retainUntil: { lte: new Date() } }, orderBy: [{ retainUntil: 'asc' }, { id: 'asc' }],
    take: 500, select: { id: true },
  })
  if (expired.length) await prisma.dataDeliveryWindow.deleteMany({ where: { id: { in: expired.map(item => item.id) }, retainUntil: { lte: new Date() } } })
  const olderThanMs = options.olderThanMs ?? 24 * 60 * 60 * 1000
  const limit = Math.min(Math.max(options.limit ?? 500, 1), 2_000)
  const candidates = await prisma.testdataObject.findMany({
    where: { createdAt: { lt: new Date(Date.now() - olderThanMs) }, ...unreferenced },
    orderBy: { createdAt: 'asc' },
    take: limit,
  })
  let deleted = 0
  let fileErrors = 0
  for (const candidate of candidates) {
    const removed = await prisma.$transaction(async tx => {
      await acquireProblemMutationLock(tx, candidate.problemId)
      const current = await tx.testdataObject.findFirst({ where: { id: candidate.id, ...unreferenced } })
      if (!current) return false
      // TestdataFile and ProblemTestcase keep legacy/hash-based references and
      // are intentionally not Prisma relations to TestdataObject.  Protect
      // those references before deleting an otherwise unreferenced object.
      const referencedByFileOrTestcase = await tx.$queryRaw<Array<{ referenced: boolean }>>`
        SELECT EXISTS (
          SELECT 1
          FROM "TestdataFile" file
          WHERE file."problemId" = ${current.problemId}
            AND file.sha256 = ${current.sha256}
        ) OR EXISTS (
          SELECT 1
          FROM "ProblemTestcase" testcase
          WHERE testcase."problemId" = ${current.problemId}
            AND (testcase."inputSha256" = ${current.sha256} OR testcase."outputSha256" = ${current.sha256})
        ) AS referenced
      `
      if (referencedByFileOrTestcase[0]?.referenced) return false
      await tx.testdataObject.delete({ where: { id: current.id } })
      return true
    })
    if (!removed) continue
    deleted++
    const problemRoot = path.resolve(TESTDATA_ROOT, String(candidate.problemId))
    const target = path.resolve(problemRoot, candidate.storageKey)
    if (target === problemRoot || !target.startsWith(`${problemRoot}${path.sep}`)) {
      fileErrors++
      continue
    }
    await fs.promises.rm(target, { force: true }).catch(() => { fileErrors++ })
  }
  return { scanned: candidates.length, deleted, fileErrors }
}
