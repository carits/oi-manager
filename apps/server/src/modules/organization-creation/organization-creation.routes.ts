import { Router, type Response } from 'express'
import { OrganizationContracts } from '@oi-manager/contracts'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'
import { IdempotencyConflictError, readIdempotencyKey, requestFingerprint, runIdempotent } from '../../lib/idempotency'
import { authenticate, type AuthRequest } from '../../middleware/auth'
import { genericFileUpload, cleanupGenericTemporaryFile } from '../file/infrastructure/file-upload'
import { resolveOrganizationAuthorization } from '../authorization/capabilities'
import {
  getOrganizationBranding, getOrganizationBrandingByOrganizationId, getOrganizationBrandingBySlug, OrganizationBrandingError,
  readBrandingDraft, updateOrganizationBranding, uploadBrandingDraft,
} from '../organization/application/organization-branding.service'
import {
  cancelOrganizationApplication,
  createOrganizationApplication,
  decideOrganizationApplication,
  getMyOrganizationApplication,
  getOrganizationApplication,
  listMyOrganizationApplications,
  listOrganizationApplications,
  OrganizationCreationError,
} from './organization-creation.service'

export const organizationCreationRouter = Router()

const actor = (req: AuthRequest) => ({ userId: req.user!.userId, accountRole: req.user!.accountRole })

function endpoint(handler: (req: AuthRequest, res: Response) => Promise<unknown>) {
  return asyncHandler(async (req: AuthRequest, res: Response) => {
    try {
      await handler(req, res)
    } catch (error) {
      if (sendContractError(error, res)) return
      if (error instanceof OrganizationBrandingError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
      if (error instanceof OrganizationCreationError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
      if (error instanceof IdempotencyConflictError) return res.status(409).json({ success: false, code: 'IDEMPOTENCY_KEY_REUSED', message: error.message })
      throw error
    }
  }, '组织创建申请操作失败')
}

async function mutation<T>(req: AuthRequest, scope: string, operation: () => Promise<T>) {
  return runIdempotent(`${scope}:${req.user!.userId}`, readIdempotencyKey(req), requestFingerprint({ params: req.params, body: req.body || {} }), operation)
}

organizationCreationRouter.post('/organization-creation-applications', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(OrganizationContracts.createOrganizationApplication, req.body)
  const result = await mutation(req, 'organization-creation:submit', () => createOrganizationApplication(actor(req), body))
  if (result.replayed) res.setHeader('X-Idempotent-Replay', 'true')
  sendContractData(res, OrganizationContracts.createOrganizationApplication, result.value, 201)
}))
organizationCreationRouter.get('/me/organization-creation-applications', authenticate, endpoint(async (req, res) => {
  const query = parseContractQuery(OrganizationContracts.listMyCreationApplications, req.query)
  sendContractData(res, OrganizationContracts.listMyCreationApplications, await listMyOrganizationApplications(actor(req), query))
}))
organizationCreationRouter.get('/me/organization-creation-applications/:id', authenticate, endpoint(async (req, res) => {
  res.json({ success: true, data: await getMyOrganizationApplication(actor(req), Number(req.params.id)) })
}))
organizationCreationRouter.post('/organization-creation-applications/:id/cancel', authenticate, endpoint(async (req, res) => {
  parseContractBody(OrganizationContracts.cancelOrganizationApplication, req.body || {})
  const result = await mutation(req, 'organization-creation:cancel', () => cancelOrganizationApplication(actor(req), Number(req.params.id)))
  if (result.replayed) res.setHeader('X-Idempotent-Replay', 'true')
  sendContractData(res, OrganizationContracts.cancelOrganizationApplication, result.value)
}))

organizationCreationRouter.get('/platform/organization-creation-applications', authenticate, endpoint(async (req, res) => {
  const query = parseContractQuery(OrganizationContracts.platformCreationApplications, req.query)
  sendContractData(res, OrganizationContracts.platformCreationApplications, await listOrganizationApplications(actor(req), query))
}))
organizationCreationRouter.get('/platform/organization-creation-applications/:id', authenticate, endpoint(async (req, res) => {
  sendContractData(res, OrganizationContracts.platformCreationApplication, await getOrganizationApplication(actor(req), Number(req.params.id)))
}))
organizationCreationRouter.post('/platform/organization-creation-applications/:id/approve', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(OrganizationContracts.decidePlatformCreationApplication, req.body || {})
  const result = await mutation(req, 'organization-creation:approve', () => decideOrganizationApplication(actor(req), Number(req.params.id), 'approve', body))
  if (result.replayed) res.setHeader('X-Idempotent-Replay', 'true')
  sendContractData(res, OrganizationContracts.decidePlatformCreationApplication, result.value)
}))
organizationCreationRouter.post('/platform/organization-creation-applications/:id/reject', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(OrganizationContracts.decidePlatformCreationApplication, req.body || {})
  const result = await mutation(req, 'organization-creation:reject', () => decideOrganizationApplication(actor(req), Number(req.params.id), 'reject', body))
  if (result.replayed) res.setHeader('X-Idempotent-Replay', 'true')
  sendContractData(res, OrganizationContracts.decidePlatformCreationApplication, result.value)
}))


organizationCreationRouter.get('/public/organization-entries/:slug', endpoint(async (req, res) => {
  sendContractData(res, OrganizationContracts.publicEntry, await getOrganizationBrandingBySlug(req.params.slug))
}))

organizationCreationRouter.get('/public/organization-entries/by-organization/:organizationId', endpoint(async (req, res) => {
  const organizationId = Number(req.params.organizationId)
  if (!Number.isSafeInteger(organizationId) || organizationId <= 0) {
    throw new OrganizationBrandingError(404, 'ORGANIZATION_ENTRY_NOT_FOUND', '学校入口不存在')
  }
  sendContractData(res, OrganizationContracts.publicEntry, await getOrganizationBrandingByOrganizationId(organizationId))
}))

organizationCreationRouter.post('/organization-branding/drafts/:kind', authenticate, genericFileUpload.single('file'), endpoint(async (req, res) => {
  if (req.params.kind !== 'avatar' && req.params.kind !== 'logo' && req.params.kind !== 'banner') {
    cleanupGenericTemporaryFile(req.file)
    throw new OrganizationBrandingError(422, 'ORGANIZATION_BRANDING_INVALID', '图片类型无效')
  }
  if (!req.file) throw new OrganizationBrandingError(422, 'ORGANIZATION_BRANDING_INVALID', '请选择图片')
  sendContractData(res, OrganizationContracts.brandingUpload, await uploadBrandingDraft(req.user!.userId, req.params.kind, req.file), 201)
}))

organizationCreationRouter.get('/organization-branding/drafts/:fileId', authenticate, endpoint(async (req, res) => {
  const fileId = Number(req.params.fileId)
  if (!Number.isSafeInteger(fileId) || fileId <= 0) throw new OrganizationBrandingError(404, 'ORGANIZATION_BRANDING_DRAFT_NOT_FOUND', '图片草稿不存在')
  const file = await readBrandingDraft(req.user!.userId, fileId)
  res.setHeader('Content-Type', file.mimeType)
  res.setHeader('Cache-Control', 'private, no-store')
  res.send(file.buffer)
}))

async function requireBrandingManager(req: AuthRequest) {
  const organizationId = Number(req.params.organizationId)
  if (!Number.isSafeInteger(organizationId) || organizationId <= 0) throw new OrganizationBrandingError(404, 'ORGANIZATION_BRANDING_NOT_FOUND', '组织不存在')
  if (req.user!.accountRole !== 'super_admin' && req.user!.accountRole !== 'platform_admin') {
    const authorization = await resolveOrganizationAuthorization(req.user!.userId, organizationId)
    if (!authorization?.capabilities.has('organization.settings')) {
      throw new OrganizationBrandingError(403, 'ORGANIZATION_BRANDING_FORBIDDEN', '无权管理组织品牌')
    }
  }
  return organizationId
}

organizationCreationRouter.get('/organizations/:organizationId/branding', authenticate, endpoint(async (req, res) => {
  sendContractData(res, OrganizationContracts.brandingGet, await getOrganizationBranding(await requireBrandingManager(req)))
}))

organizationCreationRouter.patch('/organizations/:organizationId/branding', authenticate, endpoint(async (req, res) => {
  const organizationId = await requireBrandingManager(req)
  const body = parseContractBody(OrganizationContracts.brandingUpdate, req.body)
  sendContractData(res, OrganizationContracts.brandingUpdate, await updateOrganizationBranding({
    organizationId, actorUserId: req.user!.userId, ...body,
  }))
}))
