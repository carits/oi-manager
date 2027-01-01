import { Router } from 'express'
import { bootstrapCurrentProblemHome } from '../modules/judge/application/judge-data-replica.service'
import { ContestInfrastructureError } from '../modules/judge/application/contest-home-readiness.service'
import { manageJudgeNode, type JudgeNodeManagementCommand } from '../modules/judge/application/judge-node-management.service'
import { authenticate } from '../middleware/auth'
import { liveJudges, judgeDetails, submissionHistory, verificationBacklog } from '../modules/judge/application/judge-trace.service'
import { judgeClusterSnapshot, contestReplicaReadiness, currentDatasetManifests } from '../modules/judge/application/judge-cluster.service'
import {
  AdminDataError,
  fixCaritsRemoteIds,
  fixHduMemory,
  fixSubmissionVisibility,
  getSubmissionMaintenanceStats,
  rejudgeAllLocalSubmissions,
  resetUserPassword,
} from '../modules/admin-data/application/admin-data.service'

export const adminDataRouter = Router()

adminDataRouter.use(authenticate)
adminDataRouter.use((req: any, res, next) => {
  if (!['super_admin', 'platform_admin'].includes(req.user?.accountRole)) {
    return res.status(403).json({ success: false, message: '需要管理员权限' })
  }
  next()
})

function endpoint(handler: (req: any) => Promise<unknown>, safeError = false) {
  return async (req: any, res: any) => {
    try {
      return res.json({ success: true, data: await handler(req) })
    } catch (error: any) {
      if (safeError && typeof error?.message === 'string' && Object.prototype.hasOwnProperty.call(NODE_ACTION_ERRORS, error.message)) {
        const [status, message] = NODE_ACTION_ERRORS[error.message]
        return res.status(status).json({ success: false, message })
      }
      if (error instanceof ContestInfrastructureError) return res.status(error.statusCode).json({ success: false, message: error.message })
      if (error instanceof AdminDataError) return res.status(error.statusCode).json({ success: false, message: error.message })
      return res.status(500).json({ success: false, message: safeError ? '评测基础设施状态暂不可用' : error?.message || '操作失败' })
    }
  }
}

const NODE_ACTION_ERRORS: Record<string, [number, string]> = {
  HOME_IMPORT_INVENTORY_REQUIRED: [409, '请先核验当前节点完整库存、会话和数据卷'],
  HOME_IMPORT_SOURCE_CHANGED: [409, '当前题目数据已变化，请重新核验'],
  HOME_IMPORT_WRITER_ACTIVE: [409, '题目正在更新，请等待更新完成'],
  HOME_IMPORT_PREVIOUS_SYNC_PENDING: [409, '请等待上一题同步及容量结算完成'],
  HOME_IMPORT_WRONG_HOME: [409, '题目已有其他节点归属，禁止重新认领'],
  JUDGE_NODE_MANAGEMENT_FORBIDDEN: [403, '需要有效平台管理员身份'],
  JUDGE_NODE_NOT_FOUND: [404, '评测节点不存在'],
  JUDGE_NODE_MANAGEMENT_INVALID: [400, '节点管理参数不正确'],
  JUDGE_NODE_CONFIRMATION_REQUIRED: [400, '请确认本次节点操作'],
  CAPACITY_POLICY_INVALID: [400, '容量配置不正确'],
  CAPACITY_INTEGER_INVALID: [400, '容量数值不正确'],
  JUDGE_NODE_EXECUTION_NOT_APPROVED_OR_AVAILABLE: [409, '节点尚未满足恢复执行条件'],
  JUDGE_HOME_RETRY_INVALID: [400, '同步重试参数不正确'],
  JUDGE_HOME_RETRY_STALE: [409, '题目归属已变化，请刷新后重试'],
  JUDGE_HOME_SYNC_REPLAN_REQUIRED: [409, '该同步需要重新核验授权'],
  CAPACITY_RESERVATION_SESSION_STALE: [409, '节点会话已变化，请先完成库存核验'],
  JUDGE_HOME_SYNC_UNAVAILABLE: [409, '当前评测节点无法同步'],
  JUDGE_HOME_SYNC_TARGET_NOT_ACTIVE: [409, '该测试数据已不属于当前同步目标'],
  HOME_VOLUME_CHANGE_REQUIRES_MAINTENANCE: [409, '已有题目的节点不能直接更换数据卷'],
  VOLUME_MISMATCH: [409, '配置的数据卷与节点报告不一致'],
  JUDGE_NODE_CAPACITY_NOT_APPROVED_OR_AVAILABLE: [409, '节点容量尚未核定或当前不可用'],
  JUDGE_NODE_FIXED_LOCAL_NOT_AVAILABLE: [409, '固定本地评测机未通过在线与任务进度核验'],
  JUDGE_NODE_CONTEST_NOT_AVAILABLE: [409, '节点尚未通过容量与身份核验，不能用于比赛'],
}

const rejudgeAll = endpoint(req => rejudgeAllLocalSubmissions(req.user.userId))
adminDataRouter.post('/rejudge-all-local', rejudgeAll)
adminDataRouter.post('/rejudge-all-carits', rejudgeAll)
adminDataRouter.get('/submission-stats', endpoint(() => getSubmissionMaintenanceStats()))
adminDataRouter.post('/fix-carits-remote-id', endpoint(() => fixCaritsRemoteIds()))
adminDataRouter.post('/fix-hdu-memory', endpoint(req => fixHduMemory(req.body?.defaultKB)))
adminDataRouter.post('/reset-user-password', endpoint(req => resetUserPassword(req.body?.userId, req.body?.newPassword)))
adminDataRouter.post('/fix-submission-visibility', endpoint(() => fixSubmissionVisibility()))

adminDataRouter.get('/judge-cluster/verification', endpoint(() => verificationBacklog(), true))
adminDataRouter.get('/judge-cluster/live', endpoint(() => liveJudges(), true))
adminDataRouter.get('/judge-cluster/node/:judgeId', endpoint(req => {
  const tab = String(req.query.tab ?? 'attempts')
  const page = Number(req.query.page ?? 1)
  const id = req.query.submissionId === undefined ? undefined : Number(req.query.submissionId)
  if (!['attempts', 'events', 'data'].includes(tab) || !Number.isInteger(page) || page < 1 || page > 1000000
    || (id !== undefined && (!Number.isInteger(id) || id < 1 || id > 2147483647)))
    throw new AdminDataError(400, '查询条件不正确')
  return judgeDetails(req.params.judgeId, tab, page, id)
}, true))
adminDataRouter.get('/judge-cluster/submission/:id', endpoint(req => submissionHistory(Number(req.params.id)), true))
adminDataRouter.get('/judge-cluster', endpoint(() => judgeClusterSnapshot(), true))
adminDataRouter.get('/judge-datasets/current', endpoint(() => currentDatasetManifests(), true))
function contestIdFromRoute(raw: string): number {
  const id = Number(raw)
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(id)) {
    throw new ContestInfrastructureError(400, '比赛 ID 必须为正整数')
  }
  return id
}

adminDataRouter.get('/contests/:contestId/infrastructure-readiness', endpoint(req => contestReplicaReadiness(contestIdFromRoute(req.params.contestId)), true))
adminDataRouter.post('/contests/:contestId/infrastructure-readiness', endpoint(req => contestReplicaReadiness(contestIdFromRoute(req.params.contestId), req.body), true))

function nodeAction(action: JudgeNodeManagementCommand['action']) {
  return endpoint(req => manageJudgeNode({
    ...req.body, action, judgeId: String(req.params.judgeId), actorUserId: String(req.user.userId),
  }), true)
}
adminDataRouter.post('/judge-nodes/:judgeId/enable-new-homes', nodeAction('ENABLE_NEW_HOMES'))
adminDataRouter.post('/judge-nodes/:judgeId/pause-new-homes', nodeAction('PAUSE_NEW_HOMES'))
adminDataRouter.post('/judge-nodes/:judgeId/capacity', nodeAction('CONFIGURE_CAPACITY'))
adminDataRouter.post('/judge-nodes/:judgeId/contest-eligibility', nodeAction('SET_CONTEST_ELIGIBILITY'))
adminDataRouter.post('/judge-nodes/:judgeId/drain', nodeAction('DRAIN'))
adminDataRouter.post('/judge-nodes/:judgeId/resume-execution', nodeAction('RESUME_EXECUTION'))
adminDataRouter.post('/judge-nodes/:judgeId/retry-home-sync', nodeAction('RETRY_HOME_SYNC'))
adminDataRouter.post('/judge-nodes/:judgeId/bootstrap-current-home', endpoint(req => bootstrapCurrentProblemHome({
  judgeId: String(req.params.judgeId), actorUserId: req.user.userId,
  problemId: req.body?.problemId, reason: req.body?.reason,
  manifestHashes: req.body?.manifestHashes, confirmation: req.body?.confirmation,
}), true))
