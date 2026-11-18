import { problemDifficultyRouter } from './modules/problem/problem-difficulty.routes'
import compression from 'compression'
import cors from 'cors'
import express from 'express'
import { sendContractError } from './lib/api-contract'
import helmet from 'helmet'
import { MulterError } from 'multer'
import path from 'path'
import { adminDataRouter } from './routes/admin-data'
import { authRouter } from './routes/auth'
import { demoScenarioRouter } from './routes/demo-scenario'
import { filesRouter } from './routes/files'
import { meRouter } from './routes/me'
import { ojAccountsRouter } from './routes/oj-accounts'
import { ojFetcherRouter } from './routes/oj-fetcher'
import { organizationMemberRouter } from './routes/organization-members'
import { platformOrganizationRouter } from './routes/platform-organizations'
import { problemListsRouter } from './routes/problem-lists'
import { statsRouter } from './routes/stats'
import { submitRouter } from './routes/submit'
import { submissionsRouter } from './routes/submissions'
import { teamProblemListsRouter } from './routes/team-problem-lists'
import { teamRouter } from './routes/teams'
import { telemetryRouter } from './modules/telemetry/telemetry.routes'
import { opsReportingRouter } from './modules/telemetry/ops-reporting.routes'
import { testdataRouter } from './routes/testdata'
import { userRouter } from './routes/users'
import { userProfileOverviewRouter } from './routes/user-profile-overview'
import { workspaceRouter } from './routes/workspaces'
import { aiTokenAdminRouter } from './modules/ai/ai-token.routes'
import { assignmentRouter } from './modules/assignment/assignment.routes'
import { blogRouter } from './modules/blog/blog.routes'
import { caritsRouter } from './modules/carits/carits.routes'
import { resourceRouter } from './modules/carits/resource.routes'
import { chatReportAdminRouter, chatRouter, chatStickerAdminRouter, chatStorageAdminRouter } from './modules/chat/chat.routes'
import { contributionRouter, platformContributionRouter } from './modules/contribution/contribution.routes'
import { dataMarketRouter } from './modules/data-market/data-market.routes'
import { notificationRouter } from './modules/notification/notification.routes'
import { organizationCreationRouter } from './modules/organization-creation/organization-creation.routes'
import { organizationJoinRouter } from './modules/organization-join/organization-join.routes'
import { problemTransferBatchRouter } from './modules/problem/problem-transfer-batch.routes'
import { problemLibraryRouter } from './modules/problem/problem-library.routes'
import { problemsRouter } from './modules/problem/problem.routes'
import { platformProblemAdmissionRouter } from './modules/problem/platform-problem-admission.routes'
import { problemTransferRouter } from './modules/problem/problem-transfer.routes'
import { problemTagRouter } from './modules/problem/problem-tags.routes'
import { problemTagAdminRouter } from './modules/problem/problem-tags-admin.routes'
import { contextualLearningTagRouter } from './modules/problem/contextual-learning-tags.routes'
import { problemSelectionRouter } from './modules/problem-selection/problem-selection.routes'
import { platformBindingRouter } from './modules/platform-binding/platform-binding.routes'
import { judgeProgramTemplateRouter } from './modules/problem/problem.judge-program.routes'
import { rankingRouter } from './modules/ranking/ranking.routes'
import { ratingDomainRouter } from './modules/rating/rating-domain.routes'
import { solutionContributionRouter, solutionReviewRouter, solutionRouter } from './modules/solution/solution.routes'
import { healthRouter } from './modules/system/health.routes'
import { judgeDatasetRouter } from './modules/judge/transport/judge-dataset.routes'
import { trainingEngineRouter } from './modules/training-engine/training-engine.routes'
import { contestRouter } from './modules/contest/contest.routes'
import { guardianRouter } from './modules/guardian/guardian.routes'
import { teamImportRouter } from './modules/team-import/team-import.routes'
import { getCorsOptions } from './config/cors'
import { isProduction } from './config/env'
import { STORAGE_ROOT } from './config/storage'
import { authenticate } from './middleware/auth'
import { verifyCookieOrigin } from './middleware/csrf'
import { globalLimiter } from './middleware/rateLimiter'
import { requestLogger } from './middleware/requestLogger'
import { createOpsApiRouteRegistry } from './modules/telemetry/ops-api-routes'
import { isInvalidJsonBodyError } from './lib/httpErrors'
import logger from './lib/logger'

export interface ApplicationOptions {
  disableRateLimit?: boolean
  allowAnyCorsOrigin?: boolean
}

/**
 * Build the complete HTTP application without opening sockets or registering
 * process handlers. Production and integration tests must both use this
 * composition root so their middleware and route ordering cannot drift.
 */
export function createApplication(options: ApplicationOptions = {}) {
  const app = express()
  const routeRegistry = createOpsApiRouteRegistry()

  app.set('trust proxy', 'loopback')
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }))
  app.use(cors(options.allowAnyCorsOrigin
    ? { origin: true, credentials: true }
    : getCorsOptions()))
  app.use(compression())
  app.use(express.json({ limit: '1mb' }))
  app.use(express.urlencoded({ extended: true, limit: '1mb' }))
  app.use(requestLogger)
  app.use(routeRegistry.middleware)
  app.use(verifyCookieOrigin)
  if (!options.disableRateLimit) app.use('/api', globalLimiter)

  app.use('/uploads/public', express.static(path.join(STORAGE_ROOT, 'public')))
  app.use('/public', express.static(path.join(STORAGE_ROOT, 'public')))

  // Public probes must remain ahead of feature routers mounted at /api.
  routeRegistry.mount(app, '/api', healthRouter)
  routeRegistry.mount(app, '/api/judge', judgeDatasetRouter)
  routeRegistry.mount(app, '/api/auth', authRouter)
  routeRegistry.mount(app, '/api/organizations/:organizationId/members', authenticate, organizationMemberRouter)
  routeRegistry.mount(app, '/api/platform/organizations', platformOrganizationRouter)
  routeRegistry.mount(app, '/api/teams', teamRouter)
  routeRegistry.mount(app, '/api/users', userProfileOverviewRouter)
  routeRegistry.mount(app, '/api/users', authenticate, userRouter)
  routeRegistry.mount(app, '/api/stats', authenticate, statsRouter)
  routeRegistry.mount(app, '/api/problem-transfer-batches', problemTransferBatchRouter)
  routeRegistry.mount(app, '/api/problem-libraries', problemLibraryRouter)
  routeRegistry.mount(app, '/api/problems', problemsRouter)
  routeRegistry.mount(app, '/api', platformProblemAdmissionRouter)
  routeRegistry.mount(app, '/api', problemTransferRouter)
  routeRegistry.mount(app, '/api/problem-tags', problemTagRouter)
  routeRegistry.mount(app, '/api/problem-difficulty', problemDifficultyRouter)
  routeRegistry.mount(app, '/api/problem-tags-admin', problemTagAdminRouter)
  routeRegistry.mount(app, '/api/contextual-learning-tags', contextualLearningTagRouter)
  routeRegistry.mount(app, '/api', problemSelectionRouter)
  routeRegistry.mount(app, '/api', judgeProgramTemplateRouter)
  routeRegistry.mount(app, '/api/oj-fetcher', authenticate, ojFetcherRouter)
  routeRegistry.mount(app, '/api/files', filesRouter)
  routeRegistry.mount(app, '/api/platform-bindings', platformBindingRouter)
  routeRegistry.mount(app, '/api/team-import', authenticate, teamImportRouter)
  routeRegistry.mount(app, '/api/submissions', submissionsRouter)
  routeRegistry.mount(app, '/api/problem-lists', problemListsRouter)
  routeRegistry.mount(app, '/api/teams', teamProblemListsRouter)
  routeRegistry.mount(app, '/api/oj-accounts', authenticate, ojAccountsRouter)
  routeRegistry.mount(app, '/api/submit', submitRouter)
  routeRegistry.mount(app, '/api', testdataRouter)
  routeRegistry.mount(app, '/api', contestRouter)
  routeRegistry.mount(app, '/api', trainingEngineRouter)
  routeRegistry.mount(app, '/api', assignmentRouter)
  routeRegistry.mount(app, '/api/admin/data', authenticate, adminDataRouter)
  routeRegistry.mount(app, '/api/rankings', rankingRouter)
  routeRegistry.mount(app, '/api', ratingDomainRouter)
  routeRegistry.mount(app, '/api/me', meRouter)
  routeRegistry.mount(app, '/api/notifications', authenticate, notificationRouter)
  routeRegistry.mount(app, '/api/guardian', authenticate, guardianRouter)
  routeRegistry.mount(app, '/api', organizationJoinRouter)
  routeRegistry.mount(app, '/api', organizationCreationRouter)
  routeRegistry.mount(app, '/api/carits', authenticate, caritsRouter)
  routeRegistry.mount(app, '/api/platform-admin/ai', authenticate, aiTokenAdminRouter)
  routeRegistry.mount(app, '/api/contributions', authenticate, contributionRouter)
  routeRegistry.mount(app, '/api/platform/contributions', authenticate, platformContributionRouter)
  routeRegistry.mount(app, '/api/solution-contributions', solutionContributionRouter)
  routeRegistry.mount(app, '/api/solutions', solutionRouter)
  routeRegistry.mount(app, '/api/review/solution-contributions', solutionReviewRouter)
  routeRegistry.mount(app, '/api', dataMarketRouter)
  routeRegistry.mount(app, '/api', blogRouter)
  routeRegistry.mount(app, '/api/resources', authenticate, resourceRouter)
  routeRegistry.mount(app, '/api/telemetry', telemetryRouter)
  routeRegistry.mount(app, '/api', opsReportingRouter)
  routeRegistry.mount(app, '/api/workspaces', workspaceRouter)
  routeRegistry.mount(app, '/api/chat', chatRouter)
  routeRegistry.mount(app, '/api/platform/chat-reports', chatReportAdminRouter)
  routeRegistry.mount(app, '/api/platform/chat-storage', chatStorageAdminRouter)
  routeRegistry.mount(app, '/api/platform', chatStickerAdminRouter)
  routeRegistry.mount(app, '/api/admin/demo-scenario', demoScenarioRouter)

  app.use((req, res) => {
    res.status(404).json({ success: false, message: '接口不存在' })
  })

  app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (sendContractError(err, res)) return
    if (isInvalidJsonBodyError(err)) {
      logger.warn('invalid_json_body', {
        requestId: req.requestId,
        action: 'request_rejected',
        metadata: { path: req.path, method: req.method },
      })
      return res.status(400).json({ success: false, message: '请求 JSON 格式无效' })
    }

    if (err instanceof MulterError) {
      let message = '文件上传失败'
      if (err.code === 'LIMIT_FILE_SIZE') message = '文件大小超出限制'
      else if (err.code === 'LIMIT_FILE_COUNT') message = '文件数量超出限制'
      else if (err.code === 'LIMIT_UNEXPECTED_FILE') message = '意外的文件字段'
      logger.warn('upload_error', {
        requestId: req.requestId,
        action: 'upload_error',
        metadata: { code: err.code, message: err.message },
      })
      return res.status(400).json({ success: false, message })
    }

    if (err.message === '只支持图片文件' || err.message === '不支持的文件类型') {
      logger.warn('upload_type_error', {
        requestId: req.requestId,
        action: 'upload_type_error',
        metadata: { message: err.message },
      })
      return res.status(400).json({ success: false, message: err.message })
    }

    if (err.message === 'Not allowed by CORS') {
      logger.security('cors_blocked', {
        requestId: req.requestId,
        action: 'cors_blocked',
        metadata: { origin: req.headers.origin },
      })
      return res.status(403).json({ success: false, message: '不允许的跨域请求' })
    }

    logger.error('unhandled_error', err, {
      requestId: req.requestId,
      userId: req.user?.userId == null ? undefined : String(req.user.userId),
      accountRole: req.user?.accountRole,
      organizationRole: req.user?.organizationRole,
      organizationId: req.user?.organizationId,
      action: 'unhandled_error',
      metadata: { path: req.path, method: req.method },
    })
    res.status(500).json({
      success: false,
      message: isProduction() ? '服务器错误' : err.message || '服务器错误',
    })
  })

  routeRegistry.finalize()
  routeRegistry.start()
  return app
}
