/**
 * 后台维护任务。
 */

import cron from 'node-cron'
import logger from './logger'
import { collectOrphanTestdataObjects } from './testdata-object-gc'
import { collectOrphanContentBlobs, releaseBlobReferences } from '../modules/storage/content-blob.service'
import { prisma } from '../prisma'
import { runChatMaintenance } from '../modules/chat/application/chat-maintenance.service'
import { expireStagedStickerImports } from '../modules/chat/application/chat-sticker.service'
import { cleanupAuthSecurityRecords } from '../modules/auth/auth-security.service'
import { cleanupOrganizationBrandingDrafts } from '../modules/organization/application/organization-branding.service'
import { maybeAutoSelectCandidate, reconcileSelectedCandidateWriters } from '../modules/problem/problem.candidate-selector.service'
import { reconcileDataGenerationWriters } from '../modules/problem/problem.data-generation.service'
import { expireTestSetReaders, processTestSetWriters, reconcilePromotionWriters, recoverInterruptedTestSetWriters } from '../modules/problem/problem.testset-slot.service'
import { reconcileTestdataExportOperations } from '../modules/testdata/application/testdata-export.service'
import { reconcilePendingTestdataImportOperations, recoverInterruptedTestdataImportOperations } from '../modules/testdata/application/testdata-import.service'
import { refreshInvalidatedProblemDataStatusProjections, refreshMissingProblemDataStatusProjections, refreshStaleProblemDataStatusProjections } from '../modules/problem/problem-data-status-projection-refresh.service'
import { dispatchPendingHomeInventoryRequests } from '../modules/judge/application/judge-data-replica.service'

async function expireCandidateData() {
  const now = new Date(), rejectedBefore = new Date(Date.now() - 24 * 60 * 60_000)
  const candidates = await prisma.testcaseCandidate.findMany({ where: { promotedGraphHash: null, OR: [{ expiresAt: { lte: now } }, { status: { in: ['REJECTED', 'REDUNDANT', 'FAILED', 'STALE'] }, updatedAt: { lte: rejectedBefore } }] }, take: 500, select: { id: true } })
  for (const item of candidates) {
    await releaseBlobReferences('testcase_candidate', item.id)
    await prisma.testcaseCandidate.updateMany({ where: { id: item.id, promotedGraphHash: null }, data: { status: 'EXPIRED', inputObjectId: null, outputObjectId: null, evaluationStage: 'metadata_only' } })
  }
  return { expired: candidates.length }
}

let cronStopper: (() => Promise<void>) | null = null

export function startCronTasks() {
  if (cronStopper) {
    logger.warn('cron_tasks_already_running', { action: 'cron_start' })
    return cronStopper
  }
  // 排空先关闭领取门，再等待已经开始的 Cron；不以停止计时器代替业务完成。
  let stopped = false
  const inFlight = new Set<Promise<void>>()
  const schedule = (expression: string, work: () => Promise<void>) => cron.schedule(expression, () => {
    if (stopped) return
    const promise = work()
    inFlight.add(promise)
    void promise.finally(() => inFlight.delete(promise)).catch(() => {})
    return promise
  })
  // Content-addressed uploads may be left behind when a slot writer fails. Remove only
  // objects older than 24 hours and still unreferenced, under the problem lock.
  const gcTask = schedule('17 3 * * *', async () => {
    try {
      const result = await collectOrphanTestdataObjects()
      logger.info('testdata_object_gc_done', { action: 'testdata_object_gc', metadata: result })
      const lifecycle = await expireCandidateData()
      const blobs = await collectOrphanContentBlobs()
      const branding = await cleanupOrganizationBrandingDrafts()
      await cleanupAuthSecurityRecords()
      const expiredRegistrationInvitations = await prisma.organizationRegistrationInvitation.updateMany({
        where: { status: 'pending', expiresAt: { lte: new Date() } }, data: { status: 'expired' },
      })
      logger.info('candidate_blob_gc_done', { action: 'candidate_blob_gc', metadata: { ...lifecycle, ...blobs, branding, expiredRegistrationInvitations: expiredRegistrationInvitations.count } })
    } catch (error) {
      logger.error('testdata_object_gc_error', { action: 'testdata_object_gc', metadata: { error: (error as Error).message } })
    }
  })

  const chatTask = schedule('23 * * * *', async () => {
    try {
      const result = await runChatMaintenance()
      const expiredStickerImports = await expireStagedStickerImports()
      logger.info('chat_maintenance_done', { action: 'chat_maintenance', metadata: { ...result, expiredStickerImports } })
    } catch (error) {
      logger.error('chat_maintenance_failed', error as Error, { action: 'chat_maintenance' })
    }
  })

  // Eligible candidates can be left waiting when the per-problem publish
  // bucket is exhausted. Re-run the idempotent selector after tokens recover.
  const selectorTask = schedule('*/10 * * * *', async () => {
    try {
      const readers = await expireTestSetReaders()
      const exports = await reconcileTestdataExportOperations()
      const recoveredImports = await recoverInterruptedTestdataImportOperations()
      const imports = await reconcilePendingTestdataImportOperations()
      const homeInventory = await dispatchPendingHomeInventoryRequests()
      const interruptedWriters = await recoverInterruptedTestSetWriters()
      await processTestSetWriters()
      const promotions = await reconcilePromotionWriters()
      const writerCandidates = await reconcileSelectedCandidateWriters()
      const generationWriters = await reconcileDataGenerationWriters()
      const statusProjections = await refreshInvalidatedProblemDataStatusProjections()
      const missingStatusProjections = await refreshMissingProblemDataStatusProjections()
      const staleStatusProjections = await refreshStaleProblemDataStatusProjections()
      const candidates = await prisma.testcaseCandidate.findMany({ where: { OR: [{ status: 'ELIGIBLE', evaluationStage: 'evaluated' }, { status: 'WAITING_REPLACEMENT', evaluationStage: 'waiting_replacement', updatedAt: { lte: new Date(Date.now() - 24 * 60 * 60_000) } }] }, orderBy: [{ marginalValue: 'desc' }, { createdAt: 'asc' }], take: 100, select: { id: true } })
      let promoted = 0
      for (const candidate of candidates) if ((await maybeAutoSelectCandidate(candidate.id).catch(() => ({ promoted: false }))).promoted) promoted++
      logger.info('candidate_selector_sweep_done', { action: 'candidate_selector', metadata: { scanned: candidates.length, promoted, readers, exports, recoveredImports, imports, homeInventory, interruptedWriters, promotions, writerCandidates, generationWriters, statusProjections, missingStatusProjections, staleStatusProjections } })
    } catch (error) {
      logger.error('candidate_selector_sweep_failed', error as Error, { action: 'candidate_selector' })
    }
  })

  logger.info('cron_tasks_started', { action: 'cron_start' })
  let stopPromise: Promise<void> | null = null
  cronStopper = () => {
    if (stopPromise) return stopPromise
    stopped = true
    stopPromise = (async () => {
      const stoppedTasks = await Promise.allSettled([gcTask.stop(), chatTask.stop(), selectorTask.stop()])
      await Promise.allSettled([...inFlight])
      if (stoppedTasks.some(result => result.status === 'rejected')) throw new Error('Cron 排空未完成')
      cronStopper = null
      logger.info('cron_tasks_stopped', { action: 'cron_stop' })
    })()
    return stopPromise
  }
  return cronStopper
}
