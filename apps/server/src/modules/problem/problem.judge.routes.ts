import { Router } from 'express'
import { ProblemContracts } from '@oi-manager/contracts'
import { authenticate } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, sendContractData, sendContractError } from '../../lib/api-contract'
import {
  deleteProblemChecker,
  getProblemCheckerDownload,
  getProblemJudgeConfig,
  listProblemCheckers,
  ProblemJudgeRouteError,
  saveProblemJudgeConfig,
  uploadProblemChecker,
} from './application/problem-judge-route.service'
import { getPlatformProblemQualification, PlatformQualificationError, verifyPlatformProblemQualification } from './problem-platform-qualification.service'
import { ReleaseQualityError, triggerProblemReleaseQualityCheck } from './problem-release-quality.service'
import { getProblemReleaseWorkbench } from './problem-release-workbench.service'
import {
  cleanupProblemCheckerTemporaryFile,
  problemCheckerUpload,
} from './infrastructure/problem-checker-storage'

export const problemJudgeRouter = Router()

function sendJudgeError(error: unknown, res: any) {
  if (sendContractError(error, res)) return res
  if (!(error instanceof ProblemJudgeRouteError)) throw error
  return res.status(error.statusCode).json({
    success: false,
    code: error.code,
    message: error.message,
    ...(error.data !== undefined ? { data: error.data } : {}),
  })
}

function sendQualificationError(error: unknown, res: any) {
  if (sendContractError(error, res)) return res
  if (!(error instanceof PlatformQualificationError)) throw error
  return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message, ...(error.data !== undefined ? { data: error.data } : {}) })
}

problemJudgeRouter.get('/:id/platform-qualification', authenticate, asyncHandler(async (req, res) => {
  try { return sendContractData(res, ProblemContracts.getPlatformQualification, await getPlatformProblemQualification(req.user!, Number(req.params.id))) }
  catch (error) { return sendQualificationError(error, res) }
}))

problemJudgeRouter.get('/:id/release-workbench', authenticate, asyncHandler(async (req, res) => {
  const result = await getProblemReleaseWorkbench(req.user!, Number(req.params.id))
  if (!result) return res.status(404).json({ success: false, message: '题目不存在' })
  return sendContractData(res, ProblemContracts.getReleaseWorkbench, result)
}))

problemJudgeRouter.post('/:id/release-quality-check', authenticate, asyncHandler(async (req, res) => {
  try {
    const body = parseContractBody(ProblemContracts.runReleaseQualityCheck, req.body || {})
    const result = await triggerProblemReleaseQualityCheck(req.user!, Number(req.params.id), body.mode ?? 'auto')
    return sendContractData(res, ProblemContracts.runReleaseQualityCheck, result, 202)
  } catch (error) {
    if (sendContractError(error, res)) return res
    if (error instanceof ReleaseQualityError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.data !== undefined ? { data: error.data } : {}),
      })
    }
    throw error
  }
}))

problemJudgeRouter.post('/:id/platform-qualification/verify', authenticate, asyncHandler(async (req, res) => {
  try {
    const body = parseContractBody(ProblemContracts.verifyPlatformQualification, req.body || {})
    return sendContractData(res, ProblemContracts.verifyPlatformQualification, await verifyPlatformProblemQualification(req.user!, Number(req.params.id), body.expectedRevision, body.hackProbe))
  } catch (error) { return sendQualificationError(error, res) }
}))

problemJudgeRouter.get('/:id/checker', authenticate, asyncHandler(async (req, res) => {
  try {
    const data = await listProblemCheckers(req.user!, Number(req.params.id))
    return sendContractData(res, ProblemContracts.listCheckers, data)
  } catch (error) {
    return sendJudgeError(error, res)
  }
}))

problemJudgeRouter.get('/:id/checker/:fileName/download', authenticate, asyncHandler(async (req, res) => {
  try {
    const file = await getProblemCheckerDownload(req.user!, Number(req.params.id), req.params.fileName)
    return res.download(file.path, file.fileName)
  } catch (error) {
    return sendJudgeError(error, res)
  }
}))

problemJudgeRouter.post('/:id/checker', authenticate, problemCheckerUpload.single('file'), asyncHandler(async (req, res) => {
  try {
    const data = await uploadProblemChecker({
      user: req.user!,
      problemId: Number(req.params.id),
      file: req.file,
    })
    return res.json({ success: true, data })
  } catch (error) {
    return sendJudgeError(error, res)
  } finally {
    cleanupProblemCheckerTemporaryFile(req.file)
  }
}))

problemJudgeRouter.delete('/:id/checker/:checkerId', authenticate, asyncHandler(async (req, res) => {
  try {
    await deleteProblemChecker(req.user!, Number(req.params.id), req.params.checkerId)
    return sendContractData(res, ProblemContracts.deleteChecker, {})
  } catch (error) {
    return sendJudgeError(error, res)
  }
}))

problemJudgeRouter.get('/:id/judge-config', authenticate, asyncHandler(async (req, res) => {
  try {
    const data = await getProblemJudgeConfig(req.user!, Number(req.params.id))
    return sendContractData(res, ProblemContracts.getJudgeSettings, data)
  } catch (error) {
    return sendJudgeError(error, res)
  }
}))

problemJudgeRouter.put('/:id/judge-config', authenticate, asyncHandler(async (req, res) => {
  try {
    const data = await saveProblemJudgeConfig({
      user: req.user!,
      problemId: Number(req.params.id),
      body: parseContractBody(ProblemContracts.saveJudgeSettings, req.body),
    })
    return sendContractData(res, ProblemContracts.saveJudgeSettings, data)
  } catch (error) {
    return sendJudgeError(error, res)
  }
}))
