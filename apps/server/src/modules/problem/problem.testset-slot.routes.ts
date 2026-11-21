import { Router } from 'express'
import { ProblemContracts } from '@oi-manager/contracts'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'
import { logger } from '../../lib/logger'
import { authenticate } from '../../middleware/auth'
import { TestSetSlotFenceConflict, captureEvolvingForPromotion, getTestSetSlotState, getTestSetWriterSummary, getTestSetWriterByRequest, listTestSetPromotionJobs, promoteCapturedEvolvingFromQuality, transitionJudgeMode } from './problem.testset-slot.service'
import { getLocalJudgeReadiness } from './problem.judge-readiness.service'
import { getProblemDataStatus } from './problem-data-readiness.service'
import { ProblemDataContextError } from './problem-data-context.service'
import { findManageableProblem } from './application/problem-route.service'

export const problemTestSetSlotRouter = Router()

problemTestSetSlotRouter.get('/:id/data-status', authenticate, asyncHandler(async (req, res) => {
  const problemId = Number(req.params.id)
  if (!Number.isSafeInteger(problemId)) return res.status(404).json({ success: false, message: '题目不存在' })
  let requestedUsage: 'practice' | 'assignment' | 'training' | 'contest' = 'practice'
  let requestedActivityId: number | undefined
  try {
    const query = parseContractQuery(ProblemContracts.getDataStatus, req.query)
    requestedUsage = query.usage
    requestedActivityId = query.activityId
    const status = await getProblemDataStatus(req.user!, problemId, { usage: query.usage, activityId: query.activityId, ...(query.includeLanguages === '1' ? { includeLanguages: true } : {}) })
    if (!status) return res.status(404).json({ success: false, message: '题目不存在' })
    sendContractData(res, ProblemContracts.getDataStatus, status)
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof ProblemDataContextError) {
      return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    }
    // A transient database/Judge-readiness failure must not be presented as
    // “no data” or as a false-ready result.  Keep the problem identity and
    // return the explicit user-facing confirmation state so the caller can
    // retry without changing any active dataset.
    logger.warn('problem_data_status_unknown', { action: 'problem_data_status', metadata: { problemId, error: String(error) } })
    sendContractData(res, ProblemContracts.getDataStatus, {
      problemId,
      usage: requestedUsage,
      activityId: requestedUsage === 'practice' ? null : (Number.isSafeInteger(requestedActivityId) ? requestedActivityId! : null),
      local: {
        state: 'unknown',
        canSubmit: false,
        reasonCodes: ['STATUS_CHECK_FAILED'],
        message: '评测状态暂时无法确认，请稍后重试',
        // The fallback is intentionally safe for every caller.  The status
        // service adds maintenance actions only after it has confirmed the
        // caller can manage the problem; an exception path must not leak one
        // to a participant.
        primaryAction: null,
        checkedAt: new Date().toISOString(),
        verifiedAt: null,
        statusRevision: 'unknown',
      },
      update: null,
    })
  }
}))

problemTestSetSlotRouter.get('/:id/local-judge-readiness', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  sendContractData(res, ProblemContracts.localJudgeReadiness, await getLocalJudgeReadiness(problem.id))
}))

problemTestSetSlotRouter.get('/:id/test-set-slots', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  sendContractData(res, ProblemContracts.listTestSetSlots, {
    slots: await getTestSetSlotState(problem.id),
  })
}))

problemTestSetSlotRouter.get('/:id/test-set-writers', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  try {
    const query = parseContractQuery(ProblemContracts.getTestSetWriterByRequest, req.query)
    sendContractData(res, ProblemContracts.getTestSetWriterByRequest, await getTestSetWriterByRequest(problem.id, query.requestId, String(req.user!.userId)))
  } catch (error) { if (sendContractError(error, res)) return; throw error }
}))

problemTestSetSlotRouter.get('/:id/test-set-writers/:writerId', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  const writer = await getTestSetWriterSummary(problem.id, req.params.writerId)
  if (!writer) return res.status(404).json({ success: false, message: '数据更新任务不存在' })
  sendContractData(res, ProblemContracts.getTestSetWriter, writer)
}))

problemTestSetSlotRouter.get('/:id/test-set-promotion-jobs', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  sendContractData(res, ProblemContracts.listTestSetPromotionJobs, { jobs: await listTestSetPromotionJobs(problem.id) })
}))

problemTestSetSlotRouter.get('/:id/test-set-promotion-jobs/:jobId', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  const [job] = await listTestSetPromotionJobs(problem.id, req.params.jobId)
  if (!job) return res.status(404).json({ success: false, message: '数据更新任务不存在' })
  sendContractData(res, ProblemContracts.getTestSetPromotionJob, job)
}))

problemTestSetSlotRouter.post('/:id/test-set-promotion-jobs', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  const { requestId } = parseContractBody(ProblemContracts.captureTestSetPromotion, req.body)
  const captured = await captureEvolvingForPromotion({ problemId: problem.id, requestedBy: String(req.user!.userId), requestId })
  sendContractData(res, ProblemContracts.captureTestSetPromotion, { jobId: captured.jobId, graphHash: captured.graphHash, fencingToken: captured.fencingToken }, 201)
}))

problemTestSetSlotRouter.post('/:id/test-set-promotion-jobs/:jobId/complete', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  try {
    const { qualitySnapshotId } = parseContractBody(ProblemContracts.completeTestSetPromotion, req.body)
    const writer = await promoteCapturedEvolvingFromQuality({ problemId: problem.id, jobId: req.params.jobId, qualitySnapshotId, requestedBy: String(req.user!.userId) })
    sendContractData(res, ProblemContracts.completeTestSetPromotion, writer)
  } catch (error: any) {
    if (sendContractError(error, res)) return
    if (error?.code === 'PROMOTION_NOT_FOUND') return res.status(404).json({ success: false, code: error.code, message: '正式更新任务不存在' })
    return res.status(422).json({ success: false, code: 'TEST_SET_PROMOTION_REJECTED', message: '当前验证不能用于本次正式更新，请核对数据并重新检查' })
  }
}))

problemTestSetSlotRouter.post('/:id/judge-mode-transition', authenticate, asyncHandler(async (req, res) => {
  const problem = await findManageableProblem(req.user!, Number(req.params.id))
  if (!problem) return res.status(404).json({ success: false, message: '题目不存在' })
  try {
    const { targetMode, slot, expectedFencingToken, requestId } = parseContractBody(ProblemContracts.transitionJudgeMode, req.body)
    const writer = await transitionJudgeMode({
      problemId: problem.id, targetMode, slot, expectedFencingToken, requestId, updatedBy: String(req.user!.userId),
    })
    sendContractData(res, ProblemContracts.transitionJudgeMode, writer)
  } catch (error: any) {
    if (sendContractError(error, res)) return
    if (error instanceof TestSetSlotFenceConflict || error?.code === 'TEST_SET_SLOT_FENCE_CONFLICT') {
      return res.status(409).json({ success: false, code: 'TEST_SET_SLOT_FENCE_CONFLICT', message: error.message })
    }
    if (error?.code === 'JUDGE_MODE_ALREADY_APPLIED') return res.status(409).json({ success: false, code: error.code, message: '当前数据已是目标赛制，请重新读取后核对' })
    return res.status(422).json({ success: false, code: 'JUDGE_MODE_TRANSITION_FAILED', message: '赛制更新未生效，请检查当前测试点与评分安排' })
  }
}))
