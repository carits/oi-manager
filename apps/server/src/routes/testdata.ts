import { Router, type NextFunction, type Response } from 'express'
import crypto from 'node:crypto'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { ProblemContracts } from '@oi-manager/contracts'
import type { Problem } from '@prisma/client'
import { authenticate, type AuthRequest as MiddlewareAuthRequest } from '../middleware/auth'
import { logger } from '../lib/logger'
import { judgeLocalDataMode } from '../modules/judge/application/judge-data-replica.service'
import { deleteJudgeLocalTestdataAfterCommit, ensureJudgeLocalUploadHome, JudgeLocalRelayUncertainError, streamJudgeLocalTestdata, streamJudgeLocalTestdataDownload } from '../modules/judge/application/judge-local-data-relay.service'
import { markTestdataDeleteReconcile } from '../modules/testdata/application/testdata-inventory.service'
import { parseContractBody, sendContractData, sendContractError } from '../lib/api-contract'
import {
  cleanupTestdataStaging,
  collectUploadedTestdata,
  createStagedTestdataReadStream,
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
  applyTestdataPackageSources,
  deleteTestdata,
  detectTestdataPairs,
  listTestdata,
  resolveTestdataDownload,
  TestdataApplicationError,
} from '../modules/testdata/application/testdata.service'
import { admitTestdataImportBatch, appendRemoteTestdataImportFiles, appendTestdataImportFiles, closeFailedTestdataImportUpload, commitTestdataImport, createTestdataImport, getTestdataOperation, getTestdataImport, getTestdataImportSource, retryTestdataImport } from '../modules/testdata/application/testdata-import.service'
import { discardReservedNumericTestdataBatch, reserveNumericTestdataBatch } from '../modules/testdata/application/testdata.service'
import { createTestdataExport, streamBatchTestdataDownload, streamTestdataExport } from '../modules/testdata/application/testdata-export.service'
import { prepareTestdataOperationUpload } from '../modules/testdata/testdata-storage'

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
  loadAuthorizedProblem(req, res, next, !judgeLocalDataMode())
const requireView = (req: AuthRequest, res: Response, next: NextFunction) =>
  loadAuthorizedProblem(req, res, next, false)

testdataRouter.post('/problems/:id/data-imports', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const body = parseContractBody(ProblemContracts.createDataImport, req.body)
    if (judgeLocalDataMode()) {
      await authorizeTestdata(req.user!, req.params.id)
      await ensureJudgeLocalUploadHome(Number(req.params.id), String(req.user!.userId))
    }
    const operation = await createTestdataImport(req.user!, req.params.id, body)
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

testdataRouter.put('/problems/:id/data-imports/:operationId/files/:fileKey', authenticate, async (req: AuthRequest, res, next) => {
  let uploadPath: string | undefined
  try {
    // The current durable upload is one immutable multipart batch.  Keep the
    // path parameter as an explicit batch identity instead of silently
    // accepting arbitrary values that could later be mistaken for a file key.
    // If per-file uploads are added, they need a separate contract and
    // operation-scoped identity; they must not reuse this endpoint.
    if (req.params.fileKey !== 'batch') {
      throw new TestdataApplicationError(400, '上传批次标识无效，请重新开始导入', 'DATA_OPERATION_FILE_KEY_INVALID')
    }
    // Re-check the operation owner before multer starts writing bytes.  The
    // problem-level permission check alone would allow a revoked user (or a
    // different maintainer) to create staging files for someone else's
    // durable operation before the later admission step rejects it.
    await getTestdataImport(req.user!, req.params.id, req.params.operationId)
    uploadPath = prepareTestdataOperationUpload(req.params.id, req.params.operationId)
    req.testdataUploadPath = uploadPath
    testdataUpload.array('files', MAX_FILE_COUNT)(req, res, async error => {
      if (error) {
        // Multer can reject the multipart stream before the business callback
        // sees any files. The durable operation was already created by the
        // client, so close it instead of leaving a forever-pending REQUESTED
        // row that can neither be resumed nor diagnosed.
        await closeFailedTestdataImportUpload(req.user!, req.params.id, req.params.operationId, {
          remoteWriteAttempted: false,
          errorCode: 'DATA_OPERATION_UPLOAD_FAILED',
        }).catch(() => undefined)
        cleanupTestdataStaging(uploadPath)
        return next(error)
      }
      let batchReservations: Array<{ requestedFilename: string; id: number; filename: string }> = []
      const acceptedRemoteFiles: Array<{ filename: string; size: number; sha256: string; fileId?: number }> = []
      try {
        const files = req.files as Express.Multer.File[]
        if (!files?.length) throw new TestdataApplicationError(400, '请至少选择一个文件', 'DATA_OPERATION_EMPTY')
        const staged = await collectUploadedTestdata(files, uploadPath!)
        const admission = await admitTestdataImportBatch(req.user!, req.params.id, req.params.operationId, staged.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256 })))
        // A durable operation is the source of truth after its first batch is
        // recorded. Do not stream an identical retry again, and do not let a
        // terminal operation receive a new physical batch. The caller can
        // query the operation or use the explicit retry command instead.
        if (admission.state !== 'REQUESTED' || admission.identicalManifest) {
          cleanupTestdataStaging(uploadPath)
          sendContractData(res, ProblemContracts.getDataOperation, admission.view)
          return
        }
        let operation
        if (judgeLocalDataMode()) {
          // Assign the problem to its fixed Judge before creating database
          // reservations.  The home bootstrap deliberately refuses to infer
          // physical ownership once any testdata rows exist, so reserving
          // first would make the very first batch look like an unsafe legacy
          // migration and fail with JUDGE_HOME_INVENTORY_IMPORT_REQUIRED.
          await ensureJudgeLocalUploadHome(Number(req.params.id), String(req.user!.userId))
          const source = await getTestdataImportSource(req.user!, req.params.id, req.params.operationId)
          batchReservations = await reserveNumericTestdataBatch(req.params.id, staged.map(file => file.filename), undefined, req.user!.userId)
          const reservationByRequestedName = new Map(batchReservations.map(item => [item.requestedFilename, item]))
          const remoteFiles: Array<{ filename: string; size: number; sha256: string; fileId?: number }> = []
          for (const file of staged) {
            const reservation = reservationByRequestedName.get(file.filename)
            if (!reservation) throw new TestdataApplicationError(409, '上传批次内部编号分配失败，请重新上传', 'DATA_OPERATION_BATCH_RESERVATION_FAILED')
            const stream = createStagedTestdataReadStream(uploadPath!, file.path) as NodeJS.ReadableStream & { headers?: Record<string, string> }
            stream.headers = { 'content-length': String(file.size) }
            const result = await streamJudgeLocalTestdata(req.params.id, file.filename, stream as any, false, String(req.user!.userId), source, { id: reservation.id, filename: reservation.filename })
            // A content duplicate is returned as the already-registered
            // logical file after the relay removes the newly sent bytes.
            // Keep it in the immutable import manifest so commit can reuse
            // the existing pair, but do not treat it as a remote receipt or
            // as a live reservation that needs reconciliation.
            for (const uploaded of result.files || []) {
              remoteFiles.push({
                filename: uploaded.filename,
                size: uploaded.size,
                sha256: uploaded.sha256,
                ...(uploaded.status !== 'duplicate' ? { fileId: reservation.id } : {}),
              })
            }
            acceptedRemoteFiles.push(...(result.files || [])
              .filter(uploaded => uploaded.status !== 'duplicate')
              .map(uploaded => ({ filename: uploaded.filename, size: uploaded.size, sha256: uploaded.sha256, fileId: reservation.id })))
          }
          operation = await appendRemoteTestdataImportFiles(req.user!, req.params.id, req.params.operationId, remoteFiles, staged.packageManifest)
        } else {
          operation = await appendTestdataImportFiles(req.user!, req.params.id, req.params.operationId, staged, staged.packageManifest)
        }
        // The normal server path keeps the extracted bytes until the durable
        // commit step verifies their hashes and promotes them.  Fixed Judge
        // mode has already streamed each byte to the node, so its temporary
        // copy can be removed immediately.
        if (judgeLocalDataMode()) cleanupTestdataStaging(uploadPath)
        sendContractData(res, ProblemContracts.getDataOperation, operation)
      } catch (inner) {
        // The operation is created before the multipart stream starts. Close
        // it even when the stream fails before metadata can be appended; a
        // fixed Judge write is ambiguous until inventory reconciliation.
        await closeFailedTestdataImportUpload(req.user!, req.params.id, req.params.operationId, {
          // A numeric reservation is only a database intent. It becomes an
          // ambiguous physical write only after the relay reports a created
          // file; reservations alone can be safely marked FAILED.
          remoteWriteAttempted: acceptedRemoteFiles.length > 0 || inner instanceof JudgeLocalRelayUncertainError,
          errorCode: inner instanceof TestdataApplicationError
            ? inner.code || undefined
            : inner instanceof Error && /^JUDGE_[A-Z0-9_]+$/.test(inner.message) ? inner.message : 'DATA_OPERATION_UPLOAD_FAILED',
          remoteFiles: [
            ...acceptedRemoteFiles,
            ...(inner instanceof JudgeLocalRelayUncertainError ? inner.remoteFiles : []),
          ],
        }).catch(() => undefined)
        if (judgeLocalDataMode()) {
          // Reservations and remote bytes are evidence for reconciliation once
          // the Judge accepted any file. Only a failure before any remote
          // write may safely release the numeric reservations here.
          const uncertainFiles = inner instanceof JudgeLocalRelayUncertainError ? inner.remoteFiles : []
          const acknowledgedReservationIds = new Set([
            ...acceptedRemoteFiles.map(file => file.fileId),
            ...uncertainFiles.map(file => file.fileId),
          ].filter((id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0))
          // Keep only reservations for which the Judge accepted bytes. Any
          // later reservation in a failed batch is a database-only placeholder
          // and must be released, otherwise it permanently consumes a numeric
          // name and appears as an untracked testdata file.
          const unacknowledged = batchReservations
            .map(item => item.id)
            .filter(id => !acknowledgedReservationIds.has(id))
          if (unacknowledged.length) {
            await discardReservedNumericTestdataBatch(req.params.id, unacknowledged).catch(() => undefined)
          }
        }
        cleanupTestdataStaging(uploadPath)
        if (sendContractError(inner, res)) return
        if (inner instanceof TestdataApplicationError) return res.status(inner.statusCode).json({ success: false, code: inner.code, message: inner.message })
        if (inner instanceof Error && /^JUDGE_[A-Z0-9_]+$/.test(inner.message)) return res.status(409).json({ success: false, code: inner.message, message: '固定评测机当前不能接收数据，请先处理节点状态' })
        next(inner)
      }
    })
  } catch (error) {
    cleanupTestdataStaging(uploadPath)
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

testdataRouter.post(
  '/problems/:id/testdata', authenticate, requireManage, (req: AuthRequest, res: Response, next: NextFunction) => {
    if (judgeLocalDataMode()) return res.status(409).json({ success: false, code: 'JUDGE_LOCAL_STREAM_REQUIRED', message: '测试数据必须直接上传到固定评测机，请使用流式接口' })
    next()
  }, testdataUpload.array('files', MAX_FILE_COUNT),
  async (req: AuthRequest, res) => {
    let operationId: string | undefined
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
      // Keep this historical endpoint as a compatibility adapter only.  It
      // must enter the same durable import state machine as the current UI;
      // otherwise a multipart request can create TestdataFile rows without a
      // request/manifest/Writer record and cannot be reconciled after a crash.
      const operation = await createTestdataImport(req.user!, req.params.id, {
        requestKey: crypto.randomUUID(), mode: 'append', source,
      })
      operationId = operation.operationId
      await appendTestdataImportFiles(req.user!, req.params.id, operationId, staged, staged.packageManifest)
      const committed = await commitTestdataImport(req.user!, req.params.id, operationId)
      cleanupTestdataStaging(req.testdataUploadPath)
      logger.info('testdata_uploaded', {
        action: 'testdata',
        metadata: {
          problemId: req.params.id, operationId: operation.operationId, fileCount: staged.length, replace: false, source,
        },
      })
      res.json({ success: true, data: { operation: committed, message: '文件已进入统一导入流程，请读取操作状态' } })
    } catch (error) {
      if (operationId) {
        await closeFailedTestdataImportUpload(req.user!, req.params.id, operationId, {
          remoteWriteAttempted: false,
          errorCode: error instanceof TestdataApplicationError ? error.code || undefined : 'DATA_OPERATION_UPLOAD_FAILED',
        }).catch(() => undefined)
      }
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
    let operationId: string | undefined
    let reservation: { id: number; filename: string } | undefined
    let acceptedRemoteFiles: Array<{ filename: string; size: number; sha256: string; fileId?: number }> = []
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
      // Keep the legacy one-file transport as a compatibility adapter, but
      // bind it to the same durable import operation as the normal UI. It no
      // longer writes an untracked file whose outcome cannot be reconciled.
      await ensureJudgeLocalUploadHome(Number(req.params.id), String(req.user!.userId))
      const operation = await createTestdataImport(req.user!, req.params.id, { requestKey, mode: 'append', source })
      operationId = operation.operationId
      if (operation.state !== 'REQUESTED' || operation.uploadedFiles > 0) return res.json({ success: true, data: operation })
      const reservations = await reserveNumericTestdataBatch(req.params.id, [filename], undefined, req.user!.userId)
      reservation = reservations[0]
      if (!reservation) throw new TestdataApplicationError(409, '上传批次内部编号分配失败，请重新上传', 'DATA_OPERATION_BATCH_RESERVATION_FAILED')
      const result = await streamJudgeLocalTestdata(req.params.id, filename, req, false, String(req.user!.userId), source, reservation)
      // Duplicate content is represented by the existing logical file after
      // the relay removes the just-uploaded bytes. It belongs in the import
      // manifest but is not a remote receipt for this reservation.
      const remoteFiles = (result.files || []).map(file => ({
        filename: file.filename,
        size: file.size,
        sha256: file.sha256,
        ...(file.status !== 'duplicate' ? { fileId: reservation!.id } : {}),
      }))
      acceptedRemoteFiles = remoteFiles.filter(file => file.fileId !== undefined)
      const updated = await appendRemoteTestdataImportFiles(req.user!, req.params.id, operation.operationId, remoteFiles)
      res.json({ success: true, data: { ...result, operationId: updated.operationId, operation: updated, message: '文件已接收，请确认导入并启用' } })
    } catch (error) {
      if (operationId) {
        await closeFailedTestdataImportUpload(req.user!, req.params.id, operationId, {
          remoteWriteAttempted: acceptedRemoteFiles.length > 0 || error instanceof JudgeLocalRelayUncertainError,
          errorCode: error instanceof TestdataApplicationError ? error.code || undefined : 'JUDGE_DATA_UPLOAD_FAILED',
          remoteFiles: [...acceptedRemoteFiles, ...(error instanceof JudgeLocalRelayUncertainError ? error.remoteFiles : [])],
        }).catch(() => undefined)
      }
      if (reservation && !acceptedRemoteFiles.length && !(error instanceof JudgeLocalRelayUncertainError)) {
        await discardReservedNumericTestdataBatch(req.params.id, [reservation.id]).catch(() => undefined)
      }
      logger.error('stream_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
      if (error instanceof TestdataApplicationError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
      res.status(409).json({ success: false, code: error instanceof Error && /^JUDGE_[A-Z0-9_]+$/.test(error.message) ? error.message : 'JUDGE_DATA_UPLOAD_FAILED', message: operationId ? '固定评测机数据上传结果待确认，请读取导入操作' : '固定评测机数据上传失败', ...(operationId ? { operationId } : {}) })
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
