import { Router, type NextFunction, type Response } from 'express'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { ProblemContracts } from '@oi-manager/contracts'
import type { Problem } from '@prisma/client'
import { authenticate, type AuthRequest as MiddlewareAuthRequest } from '../middleware/auth'
import { logger } from '../lib/logger'
import { judgeLocalDataMode } from '../modules/judge/application/judge-data-replica.service'
import { deleteJudgeLocalTestdataAfterCommit, streamJudgeLocalTestdataDownload } from '../modules/judge/application/judge-local-data-relay.service'
import { markTestdataDeleteReconcile } from '../modules/testdata/application/testdata-inventory.service'
import { parseContractBody, sendContractData, sendContractError } from '../lib/api-contract'
import {
  cleanupTestdataStaging,
  createTestdataReadStream,
  MAX_FILE_COUNT,
  normalizeTestdataName,
  prepareTestdataUpload,
  testdataContentDisposition,
  testdataDownloadName,
  testdataUpload,
  type TestdataUploadRequest,
} from '../modules/testdata/testdata-storage'
import {
  authorizeTestdata,
  applyTestdataSelection,
  deleteTestdata,
  detectTestdataPairs,
  listTestdata,
  resolveTestdataDownload,
  TestdataApplicationError,
} from '../modules/testdata/application/testdata.service'
import { commitTestdataImport, getTestdataOperation, retryTestdataImport } from '../modules/testdata/application/testdata-import.service'
import { beginTestdataImport, receiveTestdataBatch, receiveTestdataStream, TestdataStreamUploadError } from '../modules/testdata/application/testdata-upload.service'
import { createTestdataExport, streamBatchTestdataDownload, streamTestdataExport } from '../modules/testdata/application/testdata-export.service'

export const testdataRouter = Router()

type AuthRequest = MiddlewareAuthRequest & TestdataUploadRequest & {
  problem?: Problem
}

async function loadAuthorizedProblem(req: AuthRequest, res: Response, next: NextFunction, prepareUpload: boolean) {
  try {
    if (!req.user) return res.status(401).json({ success: false, message: 'Testdata operation failed' })
    const problem = await authorizeTestdata(req.user, req.params.id, req.method === 'GET' || req.method === 'HEAD' ? 'read' : 'manage')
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
    if (error instanceof Error && ['TESTDATA_DELETE_READER_ACTIVE', 'TESTDATA_DELETE_FINALIZE_BLOCKED'].includes(error.message)) {
      return res.status(409).json({
        success: false,
        code: error.message,
        message: '测试数据仍被正在运行的评测或导出使用，请等待相关任务完成后重试',
      })
    }
    next(error)
  }
}

const requireManage = (req: AuthRequest, res: Response, next: NextFunction) =>
  loadAuthorizedProblem(req, res, next, req.method === 'DELETE' && !judgeLocalDataMode())
const requireView = (req: AuthRequest, res: Response, next: NextFunction) =>
  loadAuthorizedProblem(req, res, next, false)

testdataRouter.post('/problems/:id/data-imports', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const body = parseContractBody(ProblemContracts.createDataImport, req.body)
    const operation = await beginTestdataImport(req.user!, req.params.id, body)
    sendContractData(res, ProblemContracts.createDataImport, operation, 201)
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof TestdataApplicationError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    if (error instanceof Error && /^JUDGE_[A-Z0-9_]+$/.test(error.message)) return res.status(409).json({ success: false, code: error.message, message: '固定评测机当前不能接收数据，请先处理节点状态' })
    next(error)
  }
})

testdataRouter.post('/problems/:id/data-exports', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const body = parseContractBody(ProblemContracts.createDataExport, req.body || {})
    const operation = await createTestdataExport(req.user!, req.params.id, body)
    sendContractData(res, ProblemContracts.createDataExport, operation, 201)
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof TestdataApplicationError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message, ...(error.data !== undefined ? { data: error.data } : {}) })
    next(error)
  }
})

testdataRouter.get('/problems/:id/data-exports/:operationId/download', authenticate, async (req: AuthRequest, res, next) => {
  try {
    await streamTestdataExport(req.user!, req.params.id, req.params.operationId, res)
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof TestdataApplicationError && !res.headersSent) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message, ...(error.data !== undefined ? { data: error.data } : {}) })
    next(error)
  }
})

function multipartReceiver(req: AuthRequest, res: Response) {
  return (uploadPath: string) => new Promise<{ files: Express.Multer.File[]; source: 'sample' | 'official' }>((resolve, reject) => {
    req.testdataUploadPath = uploadPath
    testdataUpload.array('files', MAX_FILE_COUNT)(req, res, error => {
      if (error) return reject(error)
      resolve({ files: req.files as Express.Multer.File[], source: req.body?.kind === 'sample' ? 'sample' : 'official' })
    })
  })
}

testdataRouter.put('/problems/:id/data-imports/:operationId/files/:fileKey', authenticate, async (req: AuthRequest, res, next) => {
  try {
    if (req.params.fileKey !== 'batch') throw new TestdataApplicationError(400, '上传批次标识无效，请重新开始导入', 'DATA_OPERATION_FILE_KEY_INVALID')
    const operation = await receiveTestdataBatch(req.user!, req.params.id, multipartReceiver(req, res), req.params.operationId)
    sendContractData(res, ProblemContracts.getDataOperation, operation)
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof TestdataApplicationError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    if (error instanceof Error && /^JUDGE_[A-Z0-9_]+$/.test(error.message)) return res.status(409).json({ success: false, code: error.message, message: '固定评测机当前不能接收数据，请先处理节点状态' })
    next(error)
  }
})

testdataRouter.post('/problems/:id/data-imports/:operationId/commit', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const body = parseContractBody(ProblemContracts.commitDataImport, req.body)
    const operation = await commitTestdataImport(req.user!, req.params.id, req.params.operationId, body.expectedRevision, body.confirmReplace === true)
    sendContractData(res, ProblemContracts.commitDataImport, operation)
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof TestdataApplicationError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    next(error)
  }
})

testdataRouter.get('/problems/:id/data-operations/:operationId', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const operation = await getTestdataOperation(req.user!, req.params.id, req.params.operationId)
    sendContractData(res, ProblemContracts.getDataOperation, operation)
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof TestdataApplicationError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
    next(error)
  }
})

testdataRouter.post('/problems/:id/data-operations/:operationId/retry', authenticate, async (req: AuthRequest, res, next) => {
  try {
    parseContractBody(ProblemContracts.retryDataOperation, req.body || {})
    const operation = await retryTestdataImport(req.user!, req.params.id, req.params.operationId)
    sendContractData(res, ProblemContracts.retryDataOperation, operation)
  } catch (error) {
    if (sendContractError(error, res)) return
    if (error instanceof TestdataApplicationError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message, ...(error.data !== undefined ? { data: error.data } : {}) })
    next(error)
  }
})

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

testdataRouter.post('/problems/:id/testdata', authenticate, requireManage, async (req: AuthRequest, res, next) => {
  try {
    const operation = await receiveTestdataBatch(req.user!, req.params.id, multipartReceiver(req, res))
    res.json({ success: true, data: { operation, message: '文件已进入统一导入流程，请读取操作状态' } })
  } catch (error) {
    if (error instanceof TestdataApplicationError) {
      return res.status(error.statusCode).json({
        success: false, ...(error.code ? { code: error.code } : {}), message: error.message,
        ...(error.data !== undefined ? { data: error.data } : {}),
      })
    }
    if (error instanceof Error && error.name === 'MulterError') return next(error)
    logger.error('upload_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
    res.status(400).json({ success: false, message: error instanceof Error ? error.message : 'Testdata operation failed' })
  }
})

testdataRouter.post('/problems/:id/testdata/stream', authenticate, requireManage,
  async (req: AuthRequest, res) => {
    try {
      if (!judgeLocalDataMode()) return res.status(409).json({ success: false, code: 'JUDGE_LOCAL_STREAM_DISABLED', message: '当前未启用固定评测机流式数据模式' })
      const filename = String(req.query.filename || req.headers['x-testdata-filename'] || '')
      if (!filename || filename.includes('/') || filename.includes('\\\\') || filename.includes('..')) {
        return res.status(400).json({ success: false, code: 'TESTDATA_FILENAME_INVALID', message: '测试数据文件名无效' })
      }
      const source = String(req.query.kind || '') === 'sample' ? 'sample' : 'official'
      const requestKeyHeader = req.headers['x-request-key']
      const requestKey = typeof requestKeyHeader === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestKeyHeader)
        ? requestKeyHeader
        : undefined
      const data = await receiveTestdataStream(req.user!, req.params.id, filename, req, source, requestKey)
      res.json({ success: true, data })
    } catch (error) {
      if (error instanceof TestdataApplicationError) {
        return res.status(error.statusCode).json({
          success: false, code: error.code, message: error.message,
          ...(error instanceof TestdataStreamUploadError && error.operationId ? { operationId: error.operationId } : {}),
        })
      }
      res.status(409).json({ success: false, code: 'JUDGE_DATA_UPLOAD_FAILED', message: '固定评测机数据上传失败' })
    }
  },
)

testdataRouter.delete('/problems/:id/testdata/:fileId', authenticate, requireManage, async (req: AuthRequest, res) => {
  try {
    const deleted = await deleteTestdata(req.params.id, req.params.fileId, req.testdataUploadPath!, { deferPhysicalCommit: judgeLocalDataMode() })
    // The database transaction has already checked protection and all slot /
    // graph references, and has persisted a delete intent.  Only now may a
    // fixed Judge remove the physical file.  If the remote call fails the
    // intent remains RECONCILE_REQUIRED and the file is not silently lost.
    if (judgeLocalDataMode()) await deleteJudgeLocalTestdataAfterCommit(req.params.id, req.params.fileId, deleted.filename)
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

export async function getTestdataExport(req: AuthRequest, res: Response) {
  try {
    const operation = await createTestdataExport(req.user!, req.params.id, {})
    await streamTestdataExport(req.user!, req.params.id, operation.operationId, res)
  } catch (error) {
    logger.error('export_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
    if (error instanceof TestdataApplicationError && !res.headersSent) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message, ...(error.data !== undefined ? { data: error.data } : {}) })
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Testdata operation failed' })
  }
}

testdataRouter.get('/problems/:id/testdata/export', authenticate, requireView, getTestdataExport)

async function downloadTestdata(req: AuthRequest, res: Response) {
  try {
    const problemId = req.params.id
    const remoteMode = judgeLocalDataMode()
    const selector = req.params.fileId
      ? { fileId: req.params.fileId }
      : { filename: normalizeTestdataName(req.params.filename) }
    const { filename } = await resolveTestdataDownload(problemId, selector, { allowRemotePhysicalFile: remoteMode })
    const remote = remoteMode ? await streamJudgeLocalTestdataDownload(problemId, filename) : null
    const stream = remote?.stream ?? createTestdataReadStream(problemId, filename)
    // 等本地文件打开后再设置下载响应头，以便权限错误能正常返回。
    if (!remote) await once(stream, 'open')
    res.setHeader('Content-Type', 'application/octet-stream')
    res.setHeader('Content-Disposition', testdataContentDisposition(testdataDownloadName(filename)))
    if (remote) {
      if (remote.size !== null) res.setHeader('Content-Length', String(remote.size))
      if (remote.sha256) res.setHeader('X-Content-Sha256', remote.sha256)
    }
    await pipeline(stream, res)
  } catch (error) {
    if (error instanceof TestdataApplicationError && !res.headersSent && !res.destroyed) {
      return res.status(error.statusCode).json({ success: false, message: error.message })
    }
    logger.error('download_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
    if (!res.headersSent && !res.destroyed) res.status(500).json({ success: false, message: 'Testdata operation failed' })
  }
}

async function batchDownloadTestdata(req: AuthRequest, res: Response) {
  try {
    const rawIds = typeof req.query.fileIds === 'string'
      ? req.query.fileIds.split(',')
      : Array.isArray(req.query.fileIds)
        ? req.query.fileIds.flatMap(value => String(value).split(','))
        : []
    const archiveSuffix = typeof req.query.name === 'string' ? req.query.name : undefined
    await streamBatchTestdataDownload(req.params.id, rawIds, archiveSuffix, res)
  } catch (error) {
    if (error instanceof TestdataApplicationError && !res.headersSent && !res.destroyed) {
      return res.status(error.statusCode).json({ success: false, ...(error.code ? { code: error.code } : {}), message: error.message })
    }
    logger.error('batch_download_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
    if (!res.headersSent && !res.destroyed) res.status(500).json({ success: false, message: '批量下载失败' })
  }
}

testdataRouter.get('/problems/:id/testdata/batch-download', authenticate, requireView, batchDownloadTestdata)
testdataRouter.get('/problems/:id/testdata/files/:fileId/download', authenticate, requireView, downloadTestdata)
testdataRouter.get('/problems/:id/testdata/download/:filename', authenticate, requireView, downloadTestdata)
