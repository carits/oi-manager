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
import { trainingMaterialRouter } from './training-material.routes'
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
  updateTrainingVisibility,
  updateTrainingStage,
} from './training-engine.service'

export const trainingEngineRouter = Router()
trainingEngineRouter.use(trainingMaterialRouter)

function sendError(error: unknown, res: Response) {
  if (sendContractError(error, res)) return
  if (error instanceof TrainingEngineError || error instanceof SubmissionQueryError) {
    return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message, ...('details' in error && error.details !== undefined ? { data: error.details } : {}) })
  }
  throw error
}

// Prisma 数字化迁移后，训练服务的领域对象使用数字主键，而历史契约仍
// 对外约定字符串 ID。统一在响应边界转换，避免把数据库类型泄露到 Web。
export function normalizeTrainingResponse(value: unknown, parentKey = '', contractKey = ''): unknown {
  if (Array.isArray(value)) return value.map(item => normalizeTrainingResponse(item, parentKey, contractKey))
  if (value instanceof Date) return value
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    const submissionId = key === 'id' && (
      parentKey === 'recentSubmissions' || parentKey === 'submissions' ||
      parentKey === 'latestSubmission' || (parentKey === '' && contractKey === 'training.submit')
    )
    const numericId = submissionId || key === 'countedSubmissionId' || key === 'latestSubmissionId'
    if (!numericId && (key === 'id' || key.endsWith('Id')) && typeof item === 'number') return [key, String(item)]
    if (key.endsWith('Ids') && Array.isArray(item)) return [key, item.map(entry => typeof entry === 'number' ? String(entry) : entry)]
    return [key, normalizeTrainingResponse(item, key, contractKey)]
  }))
}

function sendTrainingData(res: Response, contract: Parameters<typeof sendContractData>[1], value: unknown, status = 200) {
  return sendContractData(res, contract, normalizeTrainingResponse(value, '', contract.key), status)
}
function isGlobalTrainingAdmin(user: NonNullable<AuthRequest['user']>) {
  return user.accountRole === 'platform_admin' || user.accountRole === 'super_admin'
}

function numericParam(value: string | undefined, name: string) {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new TrainingEngineError(400, 'INVALID_TRAINING_ID', name + '必须是正整数')
  return parsed
}
function sessionParam(req: AuthRequest) { return numericParam(req.params.id, '训练 ID') }
function stageParam(req: AuthRequest) { return numericParam(req.params.stageId, '阶段 ID') }
function sessionProblemParam(req: AuthRequest) { return numericParam(req.params.sessionProblemId, 'training problem id') }
function optionalNumeric(value: unknown) {
  if (value === undefined || value === null || value === '') return undefined
  return numericParam(String(value), 'training scope id')
}
function normalizeScope(value: any) {
  return {
    ...value,
    sessionId: optionalNumeric(value.sessionId),
    organizationId: optionalNumeric(value.organizationId),
    teamId: optionalNumeric(value.teamId),
    filterTeamId: optionalNumeric(value.filterTeamId),
    teamIds: Array.isArray(value.teamIds) ? value.teamIds.map((item: unknown) => numericParam(String(item), 'team id')) : value.teamIds,
    selectedUserIds: Array.isArray(value.selectedUserIds) ? value.selectedUserIds.map((item: unknown) => numericParam(String(item), 'user id')) : value.selectedUserIds,
  }
}
function normalizeStageQuery(value: any) {
  return {
    ...value,
    stageId: numericParam(String(value.stageId), 'stage id'),
    groupId: numericParam(String(value.groupId), 'group id'),
    sessionProblemId: value.sessionProblemId === undefined ? undefined : numericParam(String(value.sessionProblemId), 'training problem id'),
    userId: value.userId === undefined ? undefined : numericParam(String(value.userId), 'user id'),
  }
}
function normalizeCreateBody(value: any) {
  const scope = normalizeScope(value)
  return {
    ...scope,
    stage: {
      ...value.stage,
      groups: value.stage.groups.map((group: any) => ({
        ...group,
        id: group.id === undefined ? undefined : numericParam(String(group.id), 'group id'),
        members: group.members.map((member: any) => ({ ...member, userId: numericParam(String(member.userId), 'user id') })),
        problems: group.problems.map((problem: any) => ({ ...problem, problemId: numericParam(String(problem.problemId), 'problem id') })),
      })),
    },
  }
}

trainingEngineRouter.get('/training-sessions', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = normalizeScope(parseContractQuery(TrainingContracts.listSessions, req.query))
    await assertTrainingScopeContextForUser(req.user!, query)
    const activeOrganizationId = isGlobalTrainingAdmin(req.user!) ? undefined : req.user!.organizationId || null
    sendTrainingData(res, TrainingContracts.listSessions, await listTrainingSessions(req.user!.userId, query, activeOrganizationId))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-sessions', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const body = normalizeCreateBody(parseContractBody(TrainingContracts.createSession, req.body))
    await assertTrainingScopeContextForUser(req.user!, body)
    sendTrainingData(res, TrainingContracts.createSession, await createTrainingSession(req.user!.userId, body), 201)
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-sessions/participant-candidates', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const body = normalizeScope(parseContractBody(TrainingContracts.listParticipantCandidates, req.body))
    await assertTrainingScopeContextForUser(req.user!, body)
    sendTrainingData(res, TrainingContracts.listParticipantCandidates, await listTrainingParticipantCandidates(req.user!.userId, body))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-invitations/:id/actions', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendTrainingData(res, TrainingContracts.actOnInvitation, await actOnTrainingInvitation(req.user!.userId, req.params.id, parseContractBody(TrainingContracts.actOnInvitation, req.body)))
  } catch (error) { return sendError(error, res) }
}))

trainingEngineRouter.use('/training-sessions/:id/events', (req, _res, next) => {
  const organizationId = resolveTrainingEventStreamOrganizationId(req.query.organizationId)
  if (!req.get('x-oi-organization-id') && organizationId) req.headers['x-oi-organization-id'] = organizationId
  next()
})
trainingEngineRouter.use('/training-sessions/:id', authenticate, asyncHandler(async (request, _res, next) => {
  const req = request as AuthRequest
  await assertTrainingSessionContextForUser({ ...req.user!, userId: req.user!.userId }, sessionParam(req))
  next()
}, '校验训练组织上下文失败'))

trainingEngineRouter.get('/training-sessions/:id', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const workspace = await getTrainingWorkspace(req.user!.userId, sessionParam(req))
    trainingMetrics.observeSession(sessionParam(req), workspace.session.state)
    sendTrainingData(res, TrainingContracts.getWorkspace, workspace)
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/group-content', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getGroupContent, req.query)
    sendTrainingData(res, TrainingContracts.getGroupContent, await getTrainingGroupContent(req.user!.userId, sessionParam(req), normalizeStageQuery(query)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/problem-content', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getProblemContent, req.query)
    sendTrainingData(res, TrainingContracts.getProblemContent, await getTrainingProblemContent(req.user!.userId, sessionParam(req), normalizeStageQuery(query)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/problem-files/:fileId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getProblemContent, req.query)
    const file = await downloadTrainingProblemFile(req.user!.userId, sessionParam(req), req.params.fileId, normalizeStageQuery(query))
    res.setHeader('Content-Type', file.mimeType)
    res.setHeader('Content-Disposition', `${file.disposition}; filename*=UTF-8''${encodeURIComponent(file.originalName)}`)
    res.setHeader('Content-Length', file.buffer.length)
    return res.send(file.buffer)
  } catch (error) { return sendError(error, res) }
}))

trainingEngineRouter.post('/training-sessions/:id/stages', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendTrainingData(res, TrainingContracts.createStage, await createTrainingStage(req.user!.userId, sessionParam(req), normalizeCreateBody(parseContractBody(TrainingContracts.createStage, req.body))), 201)
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.put('/training-sessions/:id/stages/:stageId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendTrainingData(res, TrainingContracts.updateStage, await updateTrainingStage(req.user!.userId, sessionParam(req), stageParam(req), normalizeCreateBody(parseContractBody(TrainingContracts.updateStage, req.body))))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.patch('/training-sessions/:id/visibility', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendTrainingData(res, TrainingContracts.updateVisibility, await updateTrainingVisibility(req.user!.userId, sessionParam(req), parseContractBody(TrainingContracts.updateVisibility, req.body)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.delete('/training-sessions/:id/stages/:stageId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendTrainingData(res, TrainingContracts.deleteStage, await deleteTrainingStage(req.user!.userId, sessionParam(req), stageParam(req), parseContractBody(TrainingContracts.deleteStage, req.body)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-sessions/:id/stages/:stageId/commands', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const result = await executeTrainingStageCommand(req.user!.userId, sessionParam(req), stageParam(req), parseContractBody(TrainingContracts.stageCommand, req.body))
    trainingMetrics.recordCommand(true)
    sendTrainingData(res, TrainingContracts.stageCommand, result)
  } catch (error) {
    trainingMetrics.recordCommand(false)
    return sendError(error, res)
  }
}))
trainingEngineRouter.post('/training-sessions/:id/focus-commands', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendTrainingData(res, TrainingContracts.focusCommand, await executeTrainingFocusCommand(req.user!.userId, sessionParam(req), parseContractBody(TrainingContracts.focusCommand, req.body)))
  } catch (error) { return sendError(error, res) }
}))

trainingEngineRouter.put('/training-sessions/:id/drafts/:sessionProblemId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendTrainingData(res, TrainingContracts.saveDraft, await saveTrainingDraft(req.user!.userId, sessionParam(req), sessionProblemParam(req), parseContractBody(TrainingContracts.saveDraft, req.body)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/drafts/:sessionProblemId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendTrainingData(res, TrainingContracts.getDraft, await getTrainingDraft(req.user!.userId, sessionParam(req), sessionProblemParam(req)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-sessions/:id/heartbeat', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendTrainingData(res, TrainingContracts.heartbeat, await recordHeartbeat(req.user!.userId, sessionParam(req), parseContractBody(TrainingContracts.heartbeat, req.body)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.post('/training-sessions/:id/submit', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    sendTrainingData(res, TrainingContracts.submit, await submitTrainingSolution(req.user!.userId, sessionParam(req), parseContractBody(TrainingContracts.submit, req.body)), 201)
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/submissions', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getSubmissions, req.query)
    sendTrainingData(res, TrainingContracts.getSubmissions, await getTrainingSubmissions(req.user!.userId, sessionParam(req), normalizeStageQuery(query)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/submissions/:submissionId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const user = req.user!
    const context: SubmissionQueryContext = {
      userId: user.userId,
      organizationRole: user.organizationRole || null,
      workspaceScope: getResourceScope(user),
      organizationId: user.organizationId == null ? null : user.organizationId,
      isGlobalAdmin: isAdmin(getAccountRole(user)!),
      isPersonal: isPersonalContext(user),
    }
    const detail = await getSubmissionDetail(
      context,
      Number(req.params.submissionId),
      { kind: 'training', id: sessionParam(req) },
    )
    sendContractData(res, SubmissionContracts.detail, detail)
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/problem-submissions', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getProblemSubmissions, req.query)
    sendTrainingData(res, TrainingContracts.getProblemSubmissions, await getTrainingProblemSubmissions(req.user!.userId, sessionParam(req), normalizeStageQuery(query)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/problem-non-submitters', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getProblemNonSubmitters, req.query)
    sendTrainingData(res, TrainingContracts.getProblemNonSubmitters, await getTrainingProblemNonSubmitters(req.user!.userId, sessionParam(req), normalizeStageQuery(query)))
  } catch (error) { return sendError(error, res) }
}))

trainingEngineRouter.get('/training-sessions/:id/coach-dashboard', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try { sendTrainingData(res, TrainingContracts.getCoachDashboard, await getCoachDashboard(req.user!.userId, sessionParam(req))) } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/report', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getReport, req.query)
    sendTrainingData(res, TrainingContracts.getReport, await getTrainingReport(req.user!.userId, sessionParam(req), {
      ...query,
      stageId: optionalNumeric(query.stageId),
      groupId: optionalNumeric(query.groupId),
    }))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/peer-progress', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  try {
    const query = parseContractQuery(TrainingContracts.getPeerProgress, req.query)
    sendTrainingData(res, TrainingContracts.getPeerProgress, await getTrainingPeerProgress(req.user!.userId, sessionParam(req), normalizeStageQuery(query)))
  } catch (error) { return sendError(error, res) }
}))
trainingEngineRouter.get('/training-sessions/:id/events', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  const userId = req.user!.userId
  const sessionId = sessionParam(req)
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
