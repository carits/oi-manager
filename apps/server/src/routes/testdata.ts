import { Router, type NextFunction, type Response } from 'express'
import { ProblemContracts } from '@oi-manager/contracts'
import type { Problem } from '@prisma/client'
import yazl from 'yazl'
import { authenticate, type AuthRequest as MiddlewareAuthRequest } from '../middleware/auth'
import { logger } from '../lib/logger'
import { judgeLocalDataMode } from '../modules/judge/application/judge-data-replica.service'
import { deleteJudgeLocalTestdata, streamJudgeLocalTestdata } from '../modules/judge/application/judge-local-data-relay.service'
import { markTestdataDeleteReconcile } from '../modules/testdata/application/testdata-inventory.service'
import { parseContractBody, sendContractData, sendContractError } from '../lib/api-contract'
import {
  cleanupTestdataStaging,
  collectUploadedTestdata,
  createTestdataReadStream,
  MAX_FILE_COUNT,
  normalizeTestdataName,
  prepareTestdataUpload,
  testdataContentDisposition,
  testdataDownloadName,
  testdataFileExists,
  testdataUpload,
  type TestdataUploadRequest,
} from '../modules/testdata/testdata-storage'
import {
  authorizeTestdata,
  applyTestdataSelection,
  deleteTestdata,
  detectTestdataPairs,
  getTestdataExport,
  listTestdata,
  resolveTestdataDownload,
  TestdataApplicationError,
  uploadTestdata,
} from '../modules/testdata/application/testdata.service'

export const testdataRouter = Router()

type AuthRequest = MiddlewareAuthRequest & TestdataUploadRequest & {
  problem?: Problem
}

async function loadAuthorizedProblem(req: AuthRequest, res: Response, next: NextFunction, prepareUpload: boolean) {
  try {
    if (!req.user) return res.status(401).json({ success: false, message: 'Testdata operation failed' })
    const problem = await authorizeTestdata(req.user, req.params.id)
    req.problem = problem
    if (prepareUpload) {
      const staging = prepareTestdataUpload(req.params.id)
      req.testdataUploadId = staging.uploadId
      req.testdataUploadPath = staging.uploadPath
    }
    next()
  } catch (error) {
    if (error instanceof TestdataApplicationError) {
      return res.status(error.statusCode).json({
        success: false, ...(error.code ? { code: error.code } : {}), message: error.message,
        ...(error.data !== undefined ? { data: error.data } : {}),
      })
    }
    next(error)
  }
}

const requireManage = (req: AuthRequest, res: Response, next: NextFunction) =>
  loadAuthorizedProblem(req, res, next, !judgeLocalDataMode())
const requireView = (req: AuthRequest, res: Response, next: NextFunction) =>
  loadAuthorizedProblem(req, res, next, false)

testdataRouter.get('/problems/:id/testdata', authenticate, requireView, async (req: AuthRequest, res) => {
  try {
    sendContractData(res, ProblemContracts.listTestdata, await listTestdata(req.params.id))
  } catch (error) {
    logger.error('get_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
    res.status(500).json({ success: false, message: 'Testdata operation failed' })
  }
})

testdataRouter.put('/problems/:id/testdata/selection', authenticate, requireView, async (req: AuthRequest, res, next) => {
  try {
    const body = parseContractBody(ProblemContracts.applyTestdataSelection, req.body)
    sendContractData(res, ProblemContracts.applyTestdataSelection, await applyTestdataSelection(req.user!, req.params.id, body))
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof TestdataApplicationError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    next(error)
  }
})

testdataRouter.post(
  '/problems/:id/testdata', authenticate, requireManage, (req: AuthRequest, res: Response, next: NextFunction) => {
    if (judgeLocalDataMode()) return res.status(409).json({ success: false, code: 'JUDGE_LOCAL_STREAM_REQUIRED', message: '测试数据必须直接上传到固定评测机，请使用流式接口' })
    next()
  }, testdataUpload.array('files', MAX_FILE_COUNT),
  async (req: AuthRequest, res) => {
    try {
      const files = req.files as Express.Multer.File[]
      const source = req.body?.kind === 'sample' ? 'sample' as const : 'official' as const
      if (!files?.length) {
        cleanupTestdataStaging(req.testdataUploadPath)
        return res.status(400).json({ success: false, message: 'Testdata operation failed' })
      }
      const staged = await collectUploadedTestdata(files, req.testdataUploadPath!)
      if (!staged.length) {
        cleanupTestdataStaging(req.testdataUploadPath)
        return res.status(400).json({ success: false, message: 'Testdata operation failed' })
      }
      const uploaded = await uploadTestdata(req.params.id, staged, false, req.testdataUploadPath!, source)
      cleanupTestdataStaging(req.testdataUploadPath)
      logger.info('testdata_uploaded', {
        action: 'testdata',
        metadata: {
          problemId: req.params.id, fileCount: uploaded.length, replace: false, source,
          files: uploaded.map(file => file.filename),
        },
      })
      res.json({ success: true, data: { files: uploaded, message: `Uploaded ${uploaded.length} testdata files` } })
    } catch (error) {
      cleanupTestdataStaging(req.testdataUploadPath)
      if (error instanceof TestdataApplicationError) {
        return res.status(error.statusCode).json({
          success: false, ...(error.code ? { code: error.code } : {}), message: error.message,
          ...(error.data !== undefined ? { data: error.data } : {}),
        })
      }
      logger.error('upload_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
      res.status(400).json({ success: false, message: error instanceof Error ? error.message : 'Testdata operation failed' })
    }
  },
)


testdataRouter.post('/problems/:id/testdata/stream', authenticate,
  (req: AuthRequest, res: Response, next: NextFunction) => loadAuthorizedProblem(req, res, next, false),
  async (req: AuthRequest, res) => {
    try {
      if (!judgeLocalDataMode()) return res.status(409).json({ success: false, code: 'JUDGE_LOCAL_STREAM_DISABLED', message: '当前未启用固定评测机流式数据模式' })
      const filename = String(req.query.filename || req.headers['x-testdata-filename'] || '')
      if (!filename || filename.includes('/') || filename.includes('\\\\') || filename.includes('..')) {
        return res.status(400).json({ success: false, code: 'TESTDATA_FILENAME_INVALID', message: '测试数据文件名无效' })
      }
      const source = String(req.query.kind || '') === 'sample' ? 'sample' : 'official'
      const result = await streamJudgeLocalTestdata(req.params.id, filename, req, false, String(req.user!.userId), source)
      res.json({ success: true, data: result })
    } catch (error) {
      logger.error('stream_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
      res.status(409).json({ success: false, code: error instanceof Error && /^JUDGE_[A-Z0-9_]+$/.test(error.message) ? error.message : 'JUDGE_DATA_UPLOAD_FAILED', message: '固定评测机数据上传失败' })
    }
  },
)

testdataRouter.delete('/problems/:id/testdata/:fileId', authenticate, requireManage, async (req: AuthRequest, res) => {
  try {
    if (judgeLocalDataMode()) await deleteJudgeLocalTestdata(req.params.id, req.params.fileId)
    const deleted = await deleteTestdata(req.params.id, req.params.fileId, req.testdataUploadPath!)
    logger.info('testdata_deleted', {
      action: 'testdata', metadata: { problemId: req.params.id, filename: deleted.filename },
    })
    cleanupTestdataStaging(req.testdataUploadPath)
    sendContractData(res, ProblemContracts.deleteTestdata, {})
  } catch (error) {
    if (judgeLocalDataMode()) await markTestdataDeleteReconcile(req.params.id, req.params.fileId).catch(() => undefined)
    cleanupTestdataStaging(req.testdataUploadPath)
    if (error instanceof TestdataApplicationError) {
      return res.status(error.statusCode).json({
        success: false, ...(error.code ? { code: error.code } : {}), message: error.message,
        ...(error.data !== undefined ? { data: error.data } : {}),
      })
    }
    logger.error('delete_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
    res.status(500).json({ success: false, message: 'Testdata operation failed' })
  }
})

testdataRouter.post('/problems/:id/testdata/auto', authenticate, requireView, async (req: AuthRequest, res) => {
  try {
    res.json({ success: true, data: await detectTestdataPairs(req.params.id) })
  } catch (error) {
    logger.error('auto_detect_pairs_error', { action: 'testdata', metadata: { error: String(error) } })
    res.status(500).json({ success: false, message: 'Testdata operation failed' })
  }
})

testdataRouter.get('/problems/:id/testdata/export', authenticate, requireView, async (req: AuthRequest, res) => {
  try {
    const { files, pairs } = await getTestdataExport(req.params.id)
    const zip = new yazl.ZipFile()
    zip.addBuffer(Buffer.from(JSON.stringify({
      format: 'carits-testdata', version: 1, problemId: req.problem?.problemId || req.params.id,
      internalProblemId: req.params.id, exportedAt: new Date().toISOString(),
      files: files.map(file => ({ filename: `data/${file.filename}`, size: file.size, sha256: file.sha256 || file.md5 })),
      cases: pairs.map((pair, index) => ({
        id: `case-${index + 1}`, order: index + 1,
        input: `data/${pair.input}`, output: `data/${pair.output}`,
      })),
    }, null, 2)), 'manifest.json')
    for (const file of files) {
      if (testdataFileExists(req.params.id, file.filename)) {
        zip.addReadStream(createTestdataReadStream(req.params.id, file.filename), `data/${file.filename}`)
      }
    }
    const filename = `${req.problem?.problemId || req.params.id}-testdata.zip`
    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', testdataContentDisposition(filename))
    zip.outputStream.pipe(res)
    zip.end()
  } catch (error) {
    logger.error('export_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Testdata operation failed' })
  }
})

testdataRouter.get('/problems/:id/testdata/files/:fileId/download', authenticate, requireView, async (req: AuthRequest, res) => {
  try {
    const file = await resolveTestdataDownload(req.params.id, { fileId: req.params.fileId })
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Disposition', testdataContentDisposition(testdataDownloadName(file.filename)))
    createTestdataReadStream(req.params.id, file.filename).pipe(res)
  } catch (error) {
    if (error instanceof TestdataApplicationError && !res.headersSent) {
      return res.status(error.statusCode).json({ success: false, message: error.message })
    }
    logger.error('download_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Testdata operation failed' })
  }
})

testdataRouter.get('/problems/:id/testdata/download/:filename', authenticate, requireView, async (req: AuthRequest, res) => {
  try {
    const filename = normalizeTestdataName(req.params.filename)
    await resolveTestdataDownload(req.params.id, { filename })
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Disposition', testdataContentDisposition(testdataDownloadName(filename)))
    createTestdataReadStream(req.params.id, filename).pipe(res)
  } catch (error) {
    if (error instanceof TestdataApplicationError && !res.headersSent) {
      return res.status(error.statusCode).json({ success: false, message: error.message })
    }
    logger.error('download_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Testdata operation failed' })
  }
})
