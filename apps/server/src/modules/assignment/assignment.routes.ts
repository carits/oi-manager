import { Router, type Response } from 'express'
import { ActivityMaterialContracts, AssignmentContracts } from '@oi-manager/contracts'
import type { AuthRequest } from '../../middleware/auth'
import { authenticate } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'
import {
  AssignmentError,
  adjustAssignmentScore,
  assertAssignmentOrganizationContext,
  createAssignmentCorrection,
  createAssignmentBatchCorrection,
  createAssignmentConsolidation,
  createAssignmentFeedback,
  createAssignment,
  getAssignment,
  getAssignmentProgress,
  getAssignmentSolutions,
  exportAssignmentProgressCsv,
  getAssignmentWorkspace,
  listAssignments,
  publishAssignment,
  replaceAssignmentProblems,
  replaceAssignmentRoster,
  reverseAssignmentScoreAdjustment,
  submitAssignmentSolution,
  setManualAssignmentProblemCompletion,
  transitionAssignment,
  updateAssignment,
  updateAssignmentEditor,
  validateAssignmentStructure,
} from './assignment.service'

import { getAssignmentProblemLanguages } from './assignment-language.service'
import { getAssignmentSubmissionActivity } from './assignment-activity.service'
import { listAssignmentSubmissions } from './assignment-submission-query.service'
import { cleanupMaterialUpload, materialUpload } from '../storage/material-upload'
import {
  downloadAssignmentMaterial,
  listAssignmentMaterials,
  uploadAssignmentMaterial,
  updateAssignmentMaterial,
  withdrawAssignmentMaterial,
} from './assignment-material.service'

export const assignmentRouter = Router()

function numericParam(value: string | undefined, name: string) {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new AssignmentError(400, 'INVALID_ID', name + '无效')
  return parsed
}

function sendError(error: unknown, res: Response) {
  if (sendContractError(error, res)) return res
  if (error instanceof AssignmentError) {
    return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message, ...(error.details === undefined ? {} : { data: error.details }) })
  }
  throw error
}

assignmentRouter.use('/assignments', authenticate)

assignmentRouter.get('/assignments', asyncHandler(async (req: AuthRequest, res) => {
  try {
    const organizationId = req.user!.organizationId
    if (organizationId && req.query.organizationId && Number(req.query.organizationId) !== organizationId) {
      return res.status(403).json({ success: false, code: 'ORGANIZATION_CONTEXT_REQUIRED', message: '不能在当前学校上下文查看其他学校的作业' })
    }
    const query = organizationId ? { ...req.query, organizationId } : req.query
    return res.json({ success: true, data: await listAssignments(req.user!.userId, query) })
  }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments', asyncHandler(async (req: AuthRequest, res) => {
  try {
    const parsed = parseContractBody(AssignmentContracts.create, req.body)
    const organizationId = req.user!.organizationId
    if (organizationId && parsed.organizationId && Number(parsed.organizationId) !== organizationId) {
      return res.status(403).json({ success: false, code: 'ORGANIZATION_CONTEXT_REQUIRED', message: '不能在当前学校上下文为其他学校创建作业' })
    }
    const body = organizationId ? { ...parsed, organizationId } : parsed
    return sendContractData(res, AssignmentContracts.create, await createAssignment(req.user!.userId, body), 201)
  }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.use('/assignments/:id', asyncHandler(async (req: AuthRequest, res, next) => {
  const organizationId = req.user!.organizationId
  if (!organizationId) return next()
  await assertAssignmentOrganizationContext(numericParam(req.params.id, '作业 ID'), organizationId)
  next()
}, '校验作业组织上下文失败'))

assignmentRouter.get('/assignments/:id', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.json({ success: true, data: await getAssignment(req.user!.userId, numericParam(req.params.id, '作业 ID')) }) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.get('/assignments/:id/problems/:assignmentProblemId/languages', asyncHandler(async (req: AuthRequest, res) => {
  try {
    res.setHeader('Cache-Control', 'private, no-store')
    return sendContractData(res, AssignmentContracts.languages, await getAssignmentProblemLanguages(
      req.user!.userId, numericParam(req.params.id, '作业编号'), numericParam(req.params.assignmentProblemId, '题目编号')))
  } catch (error) { return sendError(error, res) }
}))

assignmentRouter.get('/assignments/:id/submission-activity', asyncHandler(async (req: AuthRequest, res) => {
  try {
    res.setHeader('Cache-Control', 'private, no-store')
    return sendContractData(res, AssignmentContracts.submissionActivity,
      await getAssignmentSubmissionActivity(req.user!.userId, numericParam(req.params.id, '作业编号')))
  } catch (error) { return sendError(error, res) }
}))

assignmentRouter.get('/assignments/:id/submissions', asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(AssignmentContracts.submissions, req.query)
    return sendContractData(res, AssignmentContracts.submissions,
      await listAssignmentSubmissions(
        req.user!.userId,
        numericParam(req.params.id, '作业编号'),
        query as unknown as Record<string, string | undefined>,
      ))
  } catch (error) { return sendError(error, res) }
}))

assignmentRouter.get('/assignments/:id/workspace', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.json({ success: true, data: await getAssignmentWorkspace(req.user!.userId, numericParam(req.params.id, '作业 ID')) }) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.get('/assignments/:id/solutions', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.json({ success: true, data: await getAssignmentSolutions(req.user!.userId, numericParam(req.params.id, '作业 ID')) }) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.get('/assignments/:id/materials', asyncHandler(async (req: AuthRequest, res) => {
  try { return sendContractData(res, ActivityMaterialContracts.list, await listAssignmentMaterials(req.user!, numericParam(req.params.id, '作业编号'))) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments/:id/materials', materialUpload, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const input = parseContractBody(ActivityMaterialContracts.upload, req.body)
    return sendContractData(res, ActivityMaterialContracts.upload, await uploadAssignmentMaterial(req.user!, numericParam(req.params.id, '作业编号'), req.file, input), 201)
  } catch (error) { return sendError(error, res) }
  finally { cleanupMaterialUpload(req.file) }
}))

assignmentRouter.patch('/assignments/:id/materials/:materialId', asyncHandler(async (req: AuthRequest, res) => {
  try {
    const input = parseContractBody(ActivityMaterialContracts.update, req.body)
    return sendContractData(res, ActivityMaterialContracts.update, await updateAssignmentMaterial(req.user!, numericParam(req.params.id, '作业编号'), numericParam(req.params.materialId, '资料编号'), input.description))
  } catch (error) { return sendError(error, res) }
}))

assignmentRouter.delete('/assignments/:id/materials/:materialId', asyncHandler(async (req: AuthRequest, res) => {
  try { return sendContractData(res, ActivityMaterialContracts.withdraw, await withdrawAssignmentMaterial(req.user!, numericParam(req.params.id, '作业编号'), numericParam(req.params.materialId, '资料编号'))) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.get('/assignments/:id/materials/:materialId/download', asyncHandler(async (req: AuthRequest, res) => {
  try {
    const file = await downloadAssignmentMaterial(req.user!, numericParam(req.params.id, '作业编号'), numericParam(req.params.materialId, '资料编号'))
    res.setHeader('Content-Type', file.mimeType)
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`)
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Content-Length', file.buffer.length)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    return res.send(file.buffer)
  } catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments/:id/corrections/batch', asyncHandler(async (req: AuthRequest, res) => {
  try {
    const body = parseContractBody(AssignmentContracts.batchCorrection, req.body)
    return sendContractData(res, AssignmentContracts.batchCorrection, await createAssignmentBatchCorrection(req.user!.userId, numericParam(req.params.id, '作业编号'), body))
  } catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments/:id/consolidation-draft', asyncHandler(async (req: AuthRequest, res) => {
  try {
    const body = parseContractBody(AssignmentContracts.consolidation, req.body)
    return sendContractData(res, AssignmentContracts.consolidation, await createAssignmentConsolidation(req.user!.userId, numericParam(req.params.id, '作业编号'), body))
  } catch (error) { return sendError(error, res) }
}))

assignmentRouter.patch('/assignments/:id', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.json({ success: true, data: await updateAssignment(req.user!.userId, numericParam(req.params.id, '作业 ID'), req.body) }) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.patch('/assignments/:id/editor', asyncHandler(async (req: AuthRequest, res) => {
  try {
    const body = parseContractBody(AssignmentContracts.editor, req.body)
    return sendContractData(res, AssignmentContracts.editor, await updateAssignmentEditor(req.user!.userId, numericParam(req.params.id, '作业 ID'), body))
  }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.put('/assignments/:id/problems', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.json({ success: true, data: await replaceAssignmentProblems(req.user!.userId, numericParam(req.params.id, '作业 ID'), req.body) }) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.put('/assignments/:id/roster', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.json({ success: true, data: await replaceAssignmentRoster(req.user!.userId, numericParam(req.params.id, '作业 ID'), req.body) }) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments/:id/validate', asyncHandler(async (req: AuthRequest, res) => {
  try { return sendContractData(res, AssignmentContracts.validate, await validateAssignmentStructure(req.user!.userId, numericParam(req.params.id, '作业 ID'))) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments/:id/publish', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.json({ success: true, data: await publishAssignment(req.user!.userId, numericParam(req.params.id, '作业 ID'), Number(req.body?.expectedRevision)) }) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments/:id/submit', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.status(201).json({ success: true, data: await submitAssignmentSolution(req.user!.userId, numericParam(req.params.id, '作业 ID'), req.body) }) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.get('/assignments/:id/progress/export', asyncHandler(async (req: AuthRequest, res) => {
  try {
    if (req.query.format !== 'csv') return res.status(400).json({ success: false, code: 'EXPORT_FORMAT_INVALID', message: '仅支持 CSV 导出' })
    const csv = await exportAssignmentProgressCsv(req.user!.userId, numericParam(req.params.id, '作业 ID'))
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="assignment-${req.params.id}-progress.csv"`)
    return res.send(csv)
  }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.get('/assignments/:id/progress', asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(AssignmentContracts.progress, req.query)
    return sendContractData(res, AssignmentContracts.progress, await getAssignmentProgress(req.user!.userId, numericParam(req.params.id, '作业 ID'), query))
  }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments/:id/progress/:progressId/manual-completion', asyncHandler(async (req: AuthRequest, res) => {
  try {
    const body = parseContractBody(AssignmentContracts.manualCompletion, req.body)
    return sendContractData(res, AssignmentContracts.manualCompletion, await setManualAssignmentProblemCompletion(req.user!.userId, numericParam(req.params.id, '作业 ID'), req.params.progressId, body))
  }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments/:id/corrections', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.status(201).json({ success: true, data: await createAssignmentCorrection(req.user!.userId, numericParam(req.params.id, '作业 ID'), req.body) }) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments/:id/feedback', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.status(201).json({ success: true, data: await createAssignmentFeedback(req.user!.userId, numericParam(req.params.id, '作业 ID'), req.body) }) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments/:id/score-adjustments', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.status(201).json({ success: true, data: await adjustAssignmentScore(req.user!.userId, numericParam(req.params.id, '作业 ID'), req.body) }) }
  catch (error) { return sendError(error, res) }
}))

assignmentRouter.post('/assignments/:id/score-adjustments/:adjustmentId/reverse', asyncHandler(async (req: AuthRequest, res) => {
  try { return res.status(201).json({ success: true, data: await reverseAssignmentScoreAdjustment(req.user!.userId, numericParam(req.params.id, '作业 ID'), numericParam(req.params.adjustmentId, '调分记录 ID'), req.body) }) }
  catch (error) { return sendError(error, res) }
}))

function lifecycle(action: 'close' | 'review' | 'release' | 'cancel') {
  return asyncHandler(async (req: AuthRequest, res) => {
    try { return res.json({ success: true, data: await transitionAssignment(req.user!.userId, numericParam(req.params.id, '作业 ID'), action, Number(req.body?.expectedRevision)) }) }
    catch (error) { return sendError(error, res) }
  })
}

assignmentRouter.post('/assignments/:id/close', lifecycle('close'))
assignmentRouter.post('/assignments/:id/review', lifecycle('review'))
assignmentRouter.post('/assignments/:id/release', lifecycle('release'))
assignmentRouter.post('/assignments/:id/cancel', lifecycle('cancel'))
