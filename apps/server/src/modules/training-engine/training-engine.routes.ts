import { Router, type Response } from 'express'
import type { AuthRequest } from '../../middleware/auth'
import {
  authenticate,
  getAccountRole,
  getResourceScope,
  isAdmin,
  isPersonalContext,
} from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { SubmissionContracts, TrainingContracts } from '@oi-manager/contracts'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'
import { resolveTrainingEventStreamOrganizationId } from './training-engine.event-stream'
import { trainingMetrics } from './training-metrics'
import {
  getSubmissionDetail,
  SubmissionQueryError,
  type SubmissionQueryContext,
} from '../submission/application/submission-query.service'
import {
  TrainingEngineError,
  actOnTrainingInvitation,
  assertTrainingScopeContextForUser,
  assertTrainingSessionContextForUser,
  createTrainingSession,
  createTrainingStage,
  deleteTrainingStage,
  downloadTrainingProblemFile,
  executeTrainingFocusCommand,
  executeTrainingStageCommand,
  getCoachDashboard,
  getTrainingDraft,
  getTrainingGroupContent,
  getTrainingPeerProgress,
  getTrainingProblemContent,
  getTrainingProblemNonSubmitters,
  getTrainingProblemSubmissions,
  getTrainingReport,
  getTrainingSubmissions,
  getTrainingWorkspace,
  listTrainingEvents,
  listTrainingParticipantCandidates,
  listTrainingSessions,
  recordHeartbeat,
  saveTrainingDraft,
  submitTrainingSolution,
  updateTrainingStage,
} from './training-engine.service'

export const trainingEngineRouter = Router()

function sendError(error: unknown, res: Response) {
  if (sendContractError(error, res)) return
  if (error instanceof TrainingEngineError || error instanceof SubmissionQueryError) {
    return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message, ...('details' in error && error.details !== undefined ? { data: error.details } : {}) })
  }
  throw error
}
function isGlobalTrainingAdmin(user: NonNullable<AuthRequest['user']>) {
  return user.accountRole === 'platform_admin' || user.accountRole === 'super_admin'
}

trainingEngineRouter.get('/training-sessions', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.listSessions, req.query)
    await assertTrainingScopeContextForUser(req.user!, query)
    const activeOrganizationId = isGlobalTrainingAdmin(req.user!) ? undefined : req.user!.organizationId || null
    sendContractData(res, TrainingContracts.listSessions, await listTrainingSessions(req.user!.userId, query, activeOrganizationId))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-sessions', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const body = parseContractBody(TrainingContracts.createSession, req.body)
    await assertTrainingScopeContextForUser(req.user!, body)
    sendContractData(res, TrainingContracts.createSession, await createTrainingSession(req.user!.userId, body), 201)
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-sessions/participant-candidates', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const body = parseContractBody(TrainingContracts.listParticipantCandidates, req.body)
    await assertTrainingScopeContextForUser(req.user!, body)
    sendContractData(res, TrainingContracts.listParticipantCandidates, await listTrainingParticipantCandidates(req.user!.userId, body))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-invitations/:id/actions', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendContractData(res, TrainingContracts.actOnInvitation, await actOnTrainingInvitation(req.user!.userId, req.params.id, parseContractBody(TrainingContracts.actOnInvitation, req.body)))
  } catch (error) { return sendError(error, res) }
}))

trainingEngineRouter.use('/training-sessions/:id/events', (req, _res, next) => {
  const organizationId = resolveTrainingEventStreamOrganizationId(req.query.organizationId)
  if (!req.get('x-oi-organization-id') && organizationId) req.headers['x-oi-organization-id'] = organizationId
  next()
})
trainingEngineRouter.use('/training-sessions/:id', authenticate, asyncHandler(async (request, _res, next) => {
  const req = request as AuthRequest
  await assertTrainingSessionContextForUser({ ...req.user!, userId: req.user!.userId }, req.params.id)
  next()
}, '校验训练组织上下文失败'))

trainingEngineRouter.get('/training-sessions/:id', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const workspace = await getTrainingWorkspace(req.user!.userId, req.params.id)
    trainingMetrics.observeSession(req.params.id, workspace.session.state)
    sendContractData(res, TrainingContracts.getWorkspace, workspace)
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/group-content', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getGroupContent, req.query)
    sendContractData(res, TrainingContracts.getGroupContent, await getTrainingGroupContent(req.user!.userId, req.params.id, query))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/problem-content', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getProblemContent, req.query)
    sendContractData(res, TrainingContracts.getProblemContent, await getTrainingProblemContent(req.user!.userId, req.params.id, query))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/problem-files/:fileId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getProblemContent, req.query)
    const file = await downloadTrainingProblemFile(req.user!.userId, req.params.id, req.params.fileId, query)
    res.setHeader('Content-Type', file.mimeType)
    res.setHeader('Content-Disposition', `${file.disposition}; filename*=UTF-8''${encodeURIComponent(file.originalName)}`)
    res.setHeader('Content-Length', file.buffer.length)
    return res.send(file.buffer)
  } catch (error) { return sendError(error, res) }
}))

trainingEngineRouter.post('/training-sessions/:id/stages', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendContractData(res, TrainingContracts.createStage, await createTrainingStage(req.user!.userId, req.params.id, parseContractBody(TrainingContracts.createStage, req.body)), 201)
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.put('/training-sessions/:id/stages/:stageId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendContractData(res, TrainingContracts.updateStage, await updateTrainingStage(req.user!.userId, req.params.id, req.params.stageId, parseContractBody(TrainingContracts.updateStage, req.body)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.delete('/training-sessions/:id/stages/:stageId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendContractData(res, TrainingContracts.deleteStage, await deleteTrainingStage(req.user!.userId, req.params.id, req.params.stageId, parseContractBody(TrainingContracts.deleteStage, req.body)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-sessions/:id/stages/:stageId/commands', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const result = await executeTrainingStageCommand(req.user!.userId, req.params.id, req.params.stageId, parseContractBody(TrainingContracts.stageCommand, req.body))
    trainingMetrics.recordCommand(true)
    sendContractData(res, TrainingContracts.stageCommand, result)
  } catch (error) {
    trainingMetrics.recordCommand(false)
    return sendError(error, res)
  }
}))
trainingEngineRouter.post('/training-sessions/:id/focus-commands', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendContractData(res, TrainingContracts.focusCommand, await executeTrainingFocusCommand(req.user!.userId, req.params.id, parseContractBody(TrainingContracts.focusCommand, req.body)))
  } catch (error) { return sendError(error, res) }
}))

trainingEngineRouter.put('/training-sessions/:id/drafts/:sessionProblemId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendContractData(res, TrainingContracts.saveDraft, await saveTrainingDraft(req.user!.userId, req.params.id, req.params.sessionProblemId, parseContractBody(TrainingContracts.saveDraft, req.body)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/drafts/:sessionProblemId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendContractData(res, TrainingContracts.getDraft, await getTrainingDraft(req.user!.userId, req.params.id, req.params.sessionProblemId))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-sessions/:id/heartbeat', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendContractData(res, TrainingContracts.heartbeat, await recordHeartbeat(req.user!.userId, req.params.id, parseContractBody(TrainingContracts.heartbeat, req.body)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-sessions/:id/submit', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendContractData(res, TrainingContracts.submit, await submitTrainingSolution(req.user!.userId, req.params.id, parseContractBody(TrainingContracts.submit, req.body)), 201)
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/submissions', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getSubmissions, req.query)
    sendContractData(res, TrainingContracts.getSubmissions, await getTrainingSubmissions(req.user!.userId, req.params.id, query))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/submissions/:submissionId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const user = req.user!
    const context: SubmissionQueryContext = {
      userId: user.userId,
      organizationRole: user.organizationRole || null,
      workspaceScope: getResourceScope(user),
      organizationId: user.organizationId || null,
      isGlobalAdmin: isAdmin(getAccountRole(user)!),
      isPersonal: isPersonalContext(user),
    }
    const detail = await getSubmissionDetail(
      context,
      Number(req.params.submissionId),
      { kind: 'training', id: req.params.id },
    )
    sendContractData(res, SubmissionContracts.detail, detail)
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/problem-submissions', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getProblemSubmissions, req.query)
    sendContractData(res, TrainingContracts.getProblemSubmissions, await getTrainingProblemSubmissions(req.user!.userId, req.params.id, query))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/problem-non-submitters', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getProblemNonSubmitters, req.query)
    sendContractData(res, TrainingContracts.getProblemNonSubmitters, await getTrainingProblemNonSubmitters(req.user!.userId, req.params.id, query))
  } catch (error) { return sendError(error, res) }
}))

trainingEngineRouter.get('/training-sessions/:id/coach-dashboard', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try { sendContractData(res, TrainingContracts.getCoachDashboard, await getCoachDashboard(req.user!.userId, req.params.id)) } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/report', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try { sendContractData(res, TrainingContracts.getReport, await getTrainingReport(req.user!.userId, req.params.id)) } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/peer-progress', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getPeerProgress, req.query)
    sendContractData(res, TrainingContracts.getPeerProgress, await getTrainingPeerProgress(req.user!.userId, req.params.id, query))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/events', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  const userId = req.user!.userId
  const sessionId = req.params.id
  let cursor = Math.max(0, Number(req.headers['last-event-id'] || req.query.afterSeq || 0) || 0)
  try { await listTrainingEvents(userId, sessionId, cursor) } catch (error) { return sendError(error, res) }
  res.status(200)
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()
  trainingMetrics.openSseConnection()
  res.write(`event: ready\ndata: ${JSON.stringify({ cursor })}\n\n`)
  let closed = false
  let busy = false
  const poll = async () => {
    if (closed || busy) return
    busy = true
    try {
      const events = await listTrainingEvents(userId, sessionId, cursor)
      for (const event of events) {
        cursor = event.seq
        res.write(`id: ${event.seq}\nevent: training\ndata: ${JSON.stringify({ type: event.type, targetType: event.targetType, targetId: event.targetId, payload: event.payload, createdAt: event.createdAt })}\n\n`)
      }
    } catch {
      res.write(`event: resync_required\ndata: ${JSON.stringify({ cursor })}\n\n`)
    } finally { busy = false }
  }
  const pollTimer = setInterval(() => void poll(), 1000)
  const heartbeatTimer = setInterval(() => res.write(': heartbeat\n\n'), 20_000)
  req.once('close', () => {
    if (closed) return
    closed = true
    trainingMetrics.closeSseConnection()
    clearInterval(pollTimer)
    clearInterval(heartbeatTimer)
  })
}))
