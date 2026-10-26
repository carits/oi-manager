import { Router, type Response } from 'express'
import { ActivityMaterialContracts } from '@oi-manager/contracts'
import { authenticate } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, sendContractData, sendContractError } from '../../lib/api-contract'
import { materialUpload, cleanupMaterialUpload } from '../storage/material-upload'
import { ContestMaterialError } from './application/contest-material-access'
import { listContestMaterials, uploadContestMaterial, updateContestMaterial, withdrawContestMaterial, downloadContestMaterial } from './application/contest-material.service'

export const contestMaterialRouter = Router()
function id(value: string) {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 2147483647) throw new ContestMaterialError(400, '资料编号无效')
  return Number(value)
}
function sendError(error: unknown, res: Response) {
  if (sendContractError(error, res)) return
  if (!(error instanceof ContestMaterialError)) throw error
  return res.status(error.statusCode).json({ success: false, message: error.message })
}

contestMaterialRouter.get('/contests/:id/materials', authenticate, asyncHandler(async (req, res) => {
  try { return sendContractData(res, ActivityMaterialContracts.list, await listContestMaterials(req.user!, id(req.params.id))) }
  catch (error) { return sendError(error, res) }
}))
contestMaterialRouter.post('/contests/:id/materials', authenticate, materialUpload, asyncHandler(async (req, res) => {
  try {
    const input = parseContractBody(ActivityMaterialContracts.upload, req.body)
    return sendContractData(res, ActivityMaterialContracts.upload, await uploadContestMaterial(req.user!, id(req.params.id), req.file, input), 201)
  } catch (error) { return sendError(error, res) }
  finally { cleanupMaterialUpload(req.file) }
}))
contestMaterialRouter.patch('/contests/:id/materials/:materialId', authenticate, asyncHandler(async (req, res) => {
  try {
    const input = parseContractBody(ActivityMaterialContracts.update, req.body)
    return sendContractData(res, ActivityMaterialContracts.update, await updateContestMaterial(req.user!, id(req.params.id), id(req.params.materialId), input.description))
  } catch (error) { return sendError(error, res) }
}))
contestMaterialRouter.delete('/contests/:id/materials/:materialId', authenticate, asyncHandler(async (req, res) => {
  try { return sendContractData(res, ActivityMaterialContracts.withdraw, await withdrawContestMaterial(req.user!, id(req.params.id), id(req.params.materialId))) }
  catch (error) { return sendError(error, res) }
}))
contestMaterialRouter.get('/contests/:id/materials/:materialId/download', authenticate, asyncHandler(async (req, res) => {
  try {
    const file = await downloadContestMaterial(req.user!, id(req.params.id), id(req.params.materialId))
    res.setHeader('Content-Type', file.mimeType)
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`)
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Content-Length', file.buffer.length)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    return res.send(file.buffer)
  } catch (error) { return sendError(error, res) }
}))
