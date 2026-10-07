import 'dotenv/config'
import { prisma } from '../src/prisma'
import { acquireProblemMutationLock, buildDatasetManifest, loadTestSetSlotSpec } from '../src/modules/problem/problem.testset-slot.service'
import { persistDatasetManifest } from '../src/modules/judge/application/judge-data-replica.service'

async function main() {
  const apply = process.argv.includes('--apply')
  const slots = await prisma.problemTestSetSlot.findMany({ orderBy: [{ problemId: 'asc' }, { slot: 'asc' }] })
  const report: Array<{ problemId: string; slot: string; manifestHash: string; objectCount: number; totalBytes: number; changed: boolean }> = []
  for (const slot of slots) {
    const pending = await prisma.problemTestSetWriter.count({ where: { problemId: slot.problemId, slot: slot.slot, status: { in: ['QUEUED', 'REPLICATING', 'DRAINING', 'APPLYING'] } } })
    if (pending) throw new Error('DATASET_SEED_WRITER_PENDING')
    const spec = await loadTestSetSlotSpec(slot.problemId, slot.slot)
    if (!spec) throw new Error('DATASET_SEED_SPEC_MISSING')
    const manifest = await buildDatasetManifest(slot.problemId, slot.slot, spec, slot.judgeConfigHash, slot.graphHash)
    const changed = slot.datasetManifestHash !== manifest.manifestHash
    if (apply) {
      await persistDatasetManifest(manifest)
      await prisma.$transaction(async tx => {
        await acquireProblemMutationLock(tx, slot.problemId)
        const current = await tx.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: slot.problemId, slot: slot.slot } } })
        if (current.fencingToken !== slot.fencingToken || current.graphHash !== slot.graphHash || current.judgeConfigHash !== slot.judgeConfigHash) throw new Error('DATASET_SEED_FENCE_CONFLICT')
        const pendingNow = await tx.problemTestSetWriter.count({ where: { problemId: slot.problemId, slot: slot.slot, status: { in: ['QUEUED', 'REPLICATING', 'DRAINING', 'APPLYING'] } } })
        if (pendingNow) throw new Error('DATASET_SEED_WRITER_PENDING')
        await tx.problemTestSetSlot.update({ where: { problemId_slot: { problemId: slot.problemId, slot: slot.slot } }, data: { datasetManifestHash: manifest.manifestHash, datasetObjectCount: manifest.objectCount, datasetTotalBytes: BigInt(manifest.totalBytes) } })
      })
    }
    report.push({ problemId: slot.problemId, slot: slot.slot, manifestHash: manifest.manifestHash, objectCount: manifest.objectCount, totalBytes: manifest.totalBytes, changed })
  }
  process.stdout.write(JSON.stringify({ apply, slots: report }) + '\n')
}
main().catch(error => {
  process.stderr.write((error instanceof Error ? error.message : 'DATASET_SEED_FAILED') + '\n')
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
