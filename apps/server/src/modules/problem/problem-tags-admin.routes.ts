import { Router, type Response } from 'express'
import { ProblemTagAdminContracts as C } from '@oi-manager/contracts'
import { authenticate, authorize } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData } from '../../lib/api-contract'
import { ProblemTagAdminError } from './problem-tags-admin.policy'
import { auditLegacyTags, importLegacyTag, getAdminPrerequisites, getAdminTag, listAdminHistory, listAdminTags, listAdminTaxonomies, mutateAdminTag, mutateAdminTaxonomy } from './problem-tags-admin.service'

export const problemTagAdminRouter = Router()
problemTagAdminRouter.use(authenticate, authorize('platform_admin', 'super_admin'))
function id(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > 2147483647) throw new ProblemTagAdminError(422, 'TAG_ADMIN_INVALID_ID', '请选择有效的标签或体系')
  return Number(value)
}
async function respond(res: Response, work: () => Promise<unknown>) {
  try { return await work() }
  catch (error) {
    if (error instanceof ProblemTagAdminError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    throw error
  }
}
problemTagAdminRouter.get('/legacy-audit', asyncHandler(async (req, res) => respond(res, async () => { sendContractData(res, C.legacyAudit, await auditLegacyTags(req.user!, parseContractQuery(C.legacyAudit, req.query))) })))
problemTagAdminRouter.post('/legacy-import', asyncHandler(async (req, res) => respond(res, async () => { sendContractData(res, C.legacyImport, await importLegacyTag(req.user!, parseContractBody(C.legacyImport, req.body))) })))
problemTagAdminRouter.get('/taxonomies', asyncHandler(async (req, res) => respond(res, async () => {
  sendContractData(res, C.listTaxonomies, await listAdminTaxonomies(req.user!))
})))
problemTagAdminRouter.post('/taxonomies', asyncHandler(async (req, res) => respond(res, async () => {
  sendContractData(res, C.createTaxonomy, await mutateAdminTaxonomy(req.user!, null, { action: 'create', input: parseContractBody(C.createTaxonomy, req.body) }), 201)
})))
problemTagAdminRouter.patch('/taxonomies/:id', asyncHandler(async (req, res) => respond(res, async () => {
  sendContractData(res, C.updateTaxonomy, await mutateAdminTaxonomy(req.user!, id(req.params.id), { action: 'update', input: parseContractBody(C.updateTaxonomy, req.body) }))
})))
function taxonomyLifecycle(action: 'publish' | 'archive') {
  return asyncHandler(async (req, res) => respond(res, async () => {
    const contract = action === 'publish' ? C.publishTaxonomy : C.archiveTaxonomy
    sendContractData(res, contract, await mutateAdminTaxonomy(req.user!, id(req.params.id), { action, input: parseContractBody(contract, req.body) }))
  }))
}
problemTagAdminRouter.post('/taxonomies/:id/publish', taxonomyLifecycle('publish'))
problemTagAdminRouter.post('/taxonomies/:id/archive', taxonomyLifecycle('archive'))
problemTagAdminRouter.get('/tags', asyncHandler(async (req, res) => respond(res, async () => { sendContractData(res, C.listTags, await listAdminTags(req.user!, parseContractQuery(C.listTags, req.query))) })))
problemTagAdminRouter.get('/tags/:id', asyncHandler(async (req, res) => respond(res, async () => { sendContractData(res, C.getTag, await getAdminTag(req.user!, id(req.params.id))) })))
problemTagAdminRouter.post('/tags', asyncHandler(async (req, res) => respond(res, async () => {
  sendContractData(res, C.createTag, await mutateAdminTag(req.user!, null, { action: 'create', input: parseContractBody(C.createTag, req.body) }), 201)
})))
problemTagAdminRouter.patch('/tags/:id', asyncHandler(async (req, res) => respond(res, async () => {
  sendContractData(res, C.updateTag, await mutateAdminTag(req.user!, id(req.params.id), { action: 'update', input: parseContractBody(C.updateTag, req.body) }))
})))
function tagLifecycle(action: 'activate' | 'deprecate') {
  return asyncHandler(async (req, res) => respond(res, async () => {
    const contract = action === 'activate' ? C.activateTag : C.deprecateTag
    sendContractData(res, contract, await mutateAdminTag(req.user!, id(req.params.id), { action, input: parseContractBody(contract, req.body) }))
  }))
}
problemTagAdminRouter.post('/tags/:id/activate', tagLifecycle('activate'))
problemTagAdminRouter.post('/tags/:id/deprecate', tagLifecycle('deprecate'))
problemTagAdminRouter.post('/tags/:id/merge', asyncHandler(async (req, res) => respond(res, async () => { sendContractData(res, C.mergeTag, await mutateAdminTag(req.user!, id(req.params.id), { action: 'merge', input: parseContractBody(C.mergeTag, req.body) })) })))
problemTagAdminRouter.get('/tags/:id/prerequisites', asyncHandler(async (req, res) => respond(res, async () => { sendContractData(res, C.getPrerequisites, await getAdminPrerequisites(req.user!, id(req.params.id))) })))
problemTagAdminRouter.put('/tags/:id/prerequisites', asyncHandler(async (req, res) => respond(res, async () => { sendContractData(res, C.setPrerequisites, await mutateAdminTag(req.user!, id(req.params.id), { action: 'prerequisites', input: parseContractBody(C.setPrerequisites, req.body) })) })))
problemTagAdminRouter.get('/history', asyncHandler(async (req, res) => respond(res, async () => { sendContractData(res, C.history, await listAdminHistory(req.user!, parseContractQuery(C.history, req.query))) })))
