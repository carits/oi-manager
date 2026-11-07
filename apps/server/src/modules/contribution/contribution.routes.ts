import { Router } from 'express'
import { getMyContributionTask, listMyContributionTasks } from './application/contribution-task.service'
import { ContributionContracts } from '@oi-manager/contracts'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData } from '../../lib/api-contract'
import { authenticate, getAccountRole } from '../../middleware/auth'
import { hasOrganizationContext, isPlatformAdministrator } from '../featureAvailability'
import {
  getContributionSummary,
  listContributionRanking,
  listMyContributionEvents,
  listOrganizationContributionEvents,
  listPlatformContributionEvents,
} from './application/contribution.service'
import { acceptContribution, ContributionRewardError, getContributionEvidence, listContributionAudit, rejectContribution, retryContributionReward, revokeContribution } from './application/contribution-reward.service'
import { acceptDataContributionWorkByManager, recordDataContributionEvaluationByManager, submitDataContributionWork, getDataContributionSummaryForUser, submitDataUploadBatch, DataContributionV2Error } from './application/data-contribution-v2.service'
import { ProblemContributorAccessError } from '../problem/problem-contributor-access'

export const contributionRouter = Router()
export const platformContributionRouter = Router()

function requireOrganization(req: any, res: any) {
  const organizationId = Number(req.params.organizationId || 0)
  if (!hasOrganizationContext(req.user, organizationId)) {
    res.status(403).json({ success: false, message: '无权访问该校园的贡献排名' })
    return false
  }
  return true
}

contributionRouter.get('/me/summary', asyncHandler(async (req, res) => {
  sendContractData(res, ContributionContracts.summary, await getContributionSummary(req.user!.userId))
}))

contributionRouter.post('/data-upload-batches', authenticate, asyncHandler(async (req, res) => {
  const body = parseContractBody(ContributionContracts.dataUploadBatchCreate, req.body ?? {})
  const created = await submitDataUploadBatch(req.user!, body)
  sendContractData(res, ContributionContracts.dataUploadBatchCreate, created, 201)
}))

contributionRouter.post('/data-works', authenticate, asyncHandler(async (req, res) => {
  const body = parseContractBody(ContributionContracts.dataWorkCreate, req.body ?? {})
  const created = await submitDataContributionWork(req.user!, body)
  sendContractData(res, ContributionContracts.dataWorkCreate, created.work)
}))

contributionRouter.post('/data-works/:id/accept', authenticate, asyncHandler(async (req, res) => {
  const body = parseContractBody(ContributionContracts.dataWorkAccept, req.body ?? {})
  try {
    const accepted = await acceptDataContributionWorkByManager(req.user!, req.params.id, body)
    sendContractData(res, ContributionContracts.dataWorkAccept, accepted)
  } catch (error) {
    if (error instanceof DataContributionV2Error || error instanceof ProblemContributorAccessError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    throw error
  }
}))

contributionRouter.post('/data-works/:id/evaluations', authenticate, asyncHandler(async (req, res) => {
  const body = parseContractBody(ContributionContracts.dataWorkEvaluation, req.body ?? {})
  try {
    const evaluation = await recordDataContributionEvaluationByManager(req.user!, req.params.id, body)
    sendContractData(res, ContributionContracts.dataWorkEvaluation, evaluation, 201)
  } catch (error) {
    if (error instanceof DataContributionV2Error || error instanceof ProblemContributorAccessError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    throw error
  }
}))

contributionRouter.get('/data-works/problems/:problemId/summary', authenticate, asyncHandler(async (req, res) => {
  const summary = await getDataContributionSummaryForUser(req.user!, Number(req.params.problemId))
  sendContractData(res, ContributionContracts.dataWorkSummary, summary)
}))

contributionRouter.get('/me/tasks', authenticate, asyncHandler(async (req, res) => {
  const query = parseContractQuery(ContributionContracts.tasks, req.query)
  sendContractData(res, ContributionContracts.tasks, await listMyContributionTasks(String(req.user!.userId), query))
}))

contributionRouter.get('/me/tasks/:kind/:id', authenticate, asyncHandler(async (req, res) => {
  const kind = req.params.kind
  if (kind !== 'generation' && kind !== 'hack' && kind !== 'program') return res.status(404).json({ success: false, message: '贡献任务不存在' })
  const task = await getMyContributionTask(String(req.user!.userId), kind, req.params.id)
  if (!task) return res.status(404).json({ success: false, message: '贡献任务不存在' })
  sendContractData(res, ContributionContracts.taskDetail, task)
}))

contributionRouter.get('/me/events', asyncHandler(async (req, res) => {
  const query = parseContractQuery(ContributionContracts.mine, req.query)
  sendContractData(res, ContributionContracts.mine, await listMyContributionEvents(req.user!.userId, {
    ...query, skip: (query.page - 1) * query.pageSize,
  }))
}))

contributionRouter.get('/rankings/users', asyncHandler(async (req, res) => {
  const query = parseContractQuery(ContributionContracts.userRanking, req.query)
  sendContractData(res, ContributionContracts.userRanking, await listContributionRanking(undefined, query))
}))

contributionRouter.get('/organizations/:organizationId/rankings', asyncHandler(async (req, res) => {
  if (!requireOrganization(req, res)) return
  const query = parseContractQuery(ContributionContracts.organizationRanking, req.query)
  sendContractData(res, ContributionContracts.organizationRanking, await listContributionRanking(Number(req.params.organizationId), query))
}))

contributionRouter.get('/organizations/:organizationId/events', asyncHandler(async (req, res) => {
  if (!requireOrganization(req, res)) return
  sendContractData(res, ContributionContracts.organizationEvents, await listOrganizationContributionEvents(Number(req.params.organizationId)))
}))

contributionRouter.get('/platform', asyncHandler(async (req, res) => {
  if (!isPlatformAdministrator(req.user)) {
    return res.status(403).json({ success: false, message: '仅平台管理员可查看贡献审计入口' })
  }
  const query = parseContractQuery(ContributionContracts.audit, req.query)
  sendContractData(res, ContributionContracts.audit, await listContributionAudit(query.status, { ...query, skip: (query.page - 1) * query.pageSize }))
}))

function requireSuperAdmin(req: any, res: any) {
  if (getAccountRole(req.user) !== 'super_admin') { res.status(403).json({ success: false, code: 'SUPER_ADMIN_REQUIRED', message: '只有超级管理员可以处理经济贡献事件' }); return false }
  return true
}
function decision(contract: typeof ContributionContracts.accept | typeof ContributionContracts.reject | typeof ContributionContracts.revoke | typeof ContributionContracts.retryReward, handler: (req: any, body: { reason?: string }) => Promise<unknown>) {
  return asyncHandler(async (req: any, res: any) => {
    if (!requireSuperAdmin(req, res)) return
    try {
      const body = parseContractBody(contract, req.body ?? {}) as { reason?: string }
      sendContractData(res, contract, await handler(req, body))
    }
    catch (error) {
      if (error instanceof ContributionRewardError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
      throw error
    }
  })
}
platformContributionRouter.get('/', asyncHandler(async (req, res) => {
  if (!isPlatformAdministrator(req.user)) return res.status(403).json({ success: false, message: '仅平台管理员可查看贡献审计入口' })
  const query = parseContractQuery(ContributionContracts.audit, req.query)
  sendContractData(res, ContributionContracts.audit, await listContributionAudit(query.status, { ...query, skip: (query.page - 1) * query.pageSize }))
}))
platformContributionRouter.get('/:id', authenticate, asyncHandler(async (req, res) => {
  if (!isPlatformAdministrator(req.user)) return res.status(403).json({ success: false, message: '仅平台管理员可查看贡献审计入口' })
  const page = await listContributionAudit(undefined, { page: 1, pageSize: 1, skip: 0 }, Number(req.params.id))
  const item = page.items[0]
  if (!item) return res.status(404).json({ success: false, message: '贡献记录不存在' })
  sendContractData(res, ContributionContracts.auditDetail, item)
}))
platformContributionRouter.get('/:id/evidence', asyncHandler(async (req, res) => {
  if (!isPlatformAdministrator(req.user)) return res.status(403).json({ success: false, message: '仅平台管理员可查看贡献审计证据' })
  try {
    const query = parseContractQuery(ContributionContracts.evidence, req.query)
    sendContractData(res, ContributionContracts.evidence, await getContributionEvidence(Number(req.params.id), query.kind))
  }
  catch (error) {
    if (error instanceof ContributionRewardError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    throw error
  }
}))
platformContributionRouter.post('/:id/accept', decision(ContributionContracts.accept, req => acceptContribution(req.user.userId, Number(req.params.id))))
platformContributionRouter.post('/:id/reject', decision(ContributionContracts.reject, (req, body) => rejectContribution(req.user.userId, Number(req.params.id), body.reason || '')))
platformContributionRouter.post('/:id/revoke', decision(ContributionContracts.revoke, (req, body) => revokeContribution(req.user.userId, Number(req.params.id), body.reason || '')))
platformContributionRouter.post('/:id/retry-reward', decision(ContributionContracts.retryReward, req => retryContributionReward(req.user.userId, Number(req.params.id))))
