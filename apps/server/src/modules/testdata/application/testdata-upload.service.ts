import { testdataFileRole } from '@oi-manager/contracts'
import { once } from 'node:events'
import { ReadStream } from 'node:fs'
import type { JwtPayload } from '@oi-manager/shared'
import { logger } from '../../../lib/logger'
import { judgeLocalDataMode } from '../../judge/application/judge-data-replica.service'
import {
  ensureJudgeLocalUploadHome,
  JudgeLocalRelayUncertainError,
  streamJudgeLocalTestdata,
} from '../../judge/application/judge-local-data-relay.service'
import {
  cleanupTestdataStaging,
  collectUploadedTestdata,
  createStagedTestdataReadStream,
  prepareTestdataUpload,
  stageTestdataOperationFiles,
  type TestdataPackageManifest,
} from '../testdata-storage'
import {
  admitTestdataImportBatch,
  appendRemoteTestdataImportFiles,
  appendTestdataImportFiles,
  closeFailedTestdataImportUpload,
  commitTestdataImport,
  createTestdataImport,
  getTestdataImport,
  getTestdataImportSource,
} from './testdata-import.service'
import {
  authorizeTestdata,
  discardReservedNumericTestdataBatch,
  reserveNumericTestdataBatch,
  TestdataApplicationError,
} from './testdata.service'

type Source = 'sample' | 'official'
type UploadStream = Parameters<typeof streamJudgeLocalTestdata>[2]
type Reservation = Awaited<ReturnType<typeof reserveNumericTestdataBatch>>[number]
type RemoteFile = JudgeLocalRelayUncertainError['remoteFiles'][number]

export async function beginTestdataImport(user: JwtPayload, problemId: string, input: Parameters<typeof createTestdataImport>[2]) {
  if (judgeLocalDataMode()) {
    await authorizeTestdata(user, problemId)
    await ensureJudgeLocalUploadHome(Number(problemId), String(user.userId))
  }
  return createTestdataImport(user, problemId, input)
}

async function closeFailedUpload(
  user: JwtPayload, problemId: string, operationId: string, error: unknown,
  options: { onlyIfUnclaimed?: boolean; reservations?: Reservation[]; accepted?: RemoteFile[] } = {},
) {
  const uncertain = error instanceof JudgeLocalRelayUncertainError
  const remoteFiles = [...(options.accepted || []), ...(uncertain ? error.remoteFiles : [])]
  const errorCode = error instanceof TestdataApplicationError ? error.code
    : error instanceof Error && /^JUDGE_[A-Z0-9_]+$/.test(error.message) ? error.message : 'DATA_OPERATION_UPLOAD_FAILED'
  await closeFailedTestdataImportUpload(user, problemId, operationId, {
    remoteWriteAttempted: uncertain || remoteFiles.length > 0,
    remoteFiles, errorCode, onlyIfUnclaimed: options.onlyIfUnclaimed,
  }).catch(() => undefined)

  // 只回收未写入的预留编号。节点已接收或写入结果不明的文件必须留待库存核对。
  const retained = new Set(remoteFiles.map(file => file.fileId))
  const unused = (options.reservations || []).map(item => item.id).filter(id => !retained.has(id))
  if (unused.length) await discardReservedNumericTestdataBatch(problemId, unused).catch(() => undefined)
}

async function uploadRemoteBatch(
  user: JwtPayload, problemId: string, operationId: string,
  files: Array<{ filename: string; sha256?: string; open: () => UploadStream }>,
  packageManifest?: TestdataPackageManifest,
) {
  let reservations: Reservation[] = []
  const manifest: RemoteFile[] = []
  const uploaded: Awaited<ReturnType<typeof streamJudgeLocalTestdata>>['files'] = []
  let inFlight: Reservation | undefined
  try {
    // 首次建立固定评测机归属时必须尚未写入编号占位记录。
    await ensureJudgeLocalUploadHome(Number(problemId), String(user.userId))
    const source = await getTestdataImportSource(user, problemId, operationId)
    // 同一导出包里共享的答案只传一次，仍按原始顺序为每个逻辑文件保留回执。
    const receipts = new Map<string, RemoteFile>()
    const contentKey = (file: typeof files[number]) => {
      const role = testdataFileRole(file.filename)
      return packageManifest && role && file.sha256 ? role + ':' + file.sha256 : file.filename
    }
    const unique = new Map<string, string>()
    for (const file of files) {
      const key = contentKey(file)
      if (!unique.has(key)) unique.set(key, file.filename)
    }
    reservations = await reserveNumericTestdataBatch(problemId, [...unique.values()], undefined, user.userId)
    const byName = new Map(reservations.map(item => [item.requestedFilename, item]))
    for (const file of files) {
      const key = contentKey(file)
      const receipt = receipts.get(key)
      if (receipt) {
        manifest.push({ filename: receipt.filename, size: receipt.size, sha256: receipt.sha256 })
        continue
      }
      const reservation = byName.get(file.filename)
      if (!reservation) throw new TestdataApplicationError(409, '上传批次内部编号分配失败，请重新上传', 'DATA_OPERATION_BATCH_RESERVATION_FAILED')
      inFlight = reservation
      const stream = file.open()
      try {
        if (stream instanceof ReadStream) await once(stream, 'open')
        const result = await streamJudgeLocalTestdata(problemId, file.filename, stream, false, String(user.userId), source, reservation)
        inFlight = undefined
        for (const item of result.files) {
          uploaded.push(item)
          if (packageManifest && file.sha256 && item.sha256 !== file.sha256) {
            throw new TestdataApplicationError(409, '远端文件与上传摘要不符', 'DATA_OPERATION_RECEIPT_MISMATCH')
          }
          // 重复内容复用已有逻辑文件，不产生本批次的新写入回执。
          manifest.push({ filename: item.filename, size: item.size, sha256: item.sha256, ...(item.status !== 'duplicate' ? { fileId: reservation.id } : {}) })
        }
        if (result.files.length === 1) receipts.set(key, manifest[manifest.length - 1])
      } finally {
        if (stream instanceof ReadStream) stream.destroy()
      }
    }
    const operation = await appendRemoteTestdataImportFiles(user, problemId, operationId, manifest, packageManifest, files.map(file => file.filename))
    return { operation, files: uploaded }
  } catch (error) {
    if (error instanceof JudgeLocalRelayUncertainError && inFlight) reservations = reservations.filter(item => item !== inFlight)
    await closeFailedUpload(user, problemId, operationId, error, { reservations, accepted: manifest.filter(file => file.fileId !== undefined) })
    throw error
  }
}

type ReceiveMultipart = (uploadPath: string) => Promise<{ files: Express.Multer.File[]; source: Source }>

/** 当前入口上传后等待确认。兼容入口在同一流程中创建操作并自动提交。 */
export async function receiveTestdataBatch(
  user: JwtPayload, problemId: string, receive: ReceiveMultipart, requestedOperationId?: string,
) {
  const remote = judgeLocalDataMode()
  if (requestedOperationId) {
    // 在解析请求体、写入临时文件之前校验操作归属。
    await getTestdataImport(user, problemId, requestedOperationId)
  } else if (remote) {
    throw new TestdataApplicationError(409, '测试数据必须直接上传到固定评测机，请使用流式接口', 'JUDGE_LOCAL_STREAM_REQUIRED')
  }
  let operationId = requestedOperationId
  let uploadPath: string | undefined
  let claimed = false
  try {
    // 每次请求独立暂存，重传、冲突或中断都不能清理首次上传留下的待提交文件。
    uploadPath = prepareTestdataUpload(problemId).uploadPath
    const { files, source } = await receive(uploadPath)
    const staged = files?.length ? await collectUploadedTestdata(files, uploadPath) : null
    if (!staged?.length) {
      if (!requestedOperationId) throw new TestdataApplicationError(400)
      throw new TestdataApplicationError(400, '请至少选择一个文件', 'DATA_OPERATION_EMPTY')
    }
    if (!operationId) operationId = (await createTestdataImport(user, problemId, { mode: 'append', source })).operationId
    const admission = await admitTestdataImportBatch(user, problemId, operationId, staged)
    if (admission.state !== 'REQUESTED' || admission.identicalManifest) return admission.view
    claimed = true
    if (remote) {
      const batch = staged.map(file => ({
        filename: file.filename, sha256: file.sha256,
        open: () => Object.assign(createStagedTestdataReadStream(uploadPath!, file.path), { headers: { 'content-length': String(file.size) } }),
      }))
      return (await uploadRemoteBatch(user, problemId, operationId, batch, staged.packageManifest)).operation
    }
    stageTestdataOperationFiles(problemId, operationId, uploadPath)
    const operation = await appendTestdataImportFiles(user, problemId, operationId, staged, staged.packageManifest)
    if (requestedOperationId) return operation
    const committed = await commitTestdataImport(user, problemId, operationId)
    logger.info('testdata_uploaded', { action: 'testdata', metadata: { problemId, operationId, fileCount: staged.length, replace: false, source } })
    return committed
  } catch (error) {
    if (operationId && !(claimed && remote)) await closeFailedUpload(user, problemId, operationId, error, { onlyIfUnclaimed: !claimed })
    throw error
  } finally {
    cleanupTestdataStaging(uploadPath)
  }
}

export class TestdataStreamUploadError extends TestdataApplicationError {
  constructor(code: string, public readonly operationId?: string) {
    super(409, operationId ? '固定评测机数据上传结果待确认，请读取导入操作' : '固定评测机数据上传失败', code)
  }
}

export async function receiveTestdataStream(
  user: JwtPayload, problemId: string, filename: string, stream: UploadStream, source: Source, requestKey?: string,
) {
  let operationId: string | undefined
  try {
    const initial = await beginTestdataImport(user, problemId, { requestKey, mode: 'append', source })
    const operation = requestKey ? await getTestdataImport(user, problemId, initial.operationId) : initial
    operationId = operation.operationId
    if (operation.state !== 'REQUESTED' || operation.uploadedFiles > 0) return operation
    const uploaded = await uploadRemoteBatch(user, problemId, operationId, [{ filename, open: () => stream }])
    return { ...uploaded, operationId, message: '文件已接收，请确认导入并启用' }
  } catch (error) {
    logger.error('stream_testdata_error', { action: 'testdata', metadata: { error: String(error) } })
    if (error instanceof TestdataApplicationError) throw error
    throw new TestdataStreamUploadError(error instanceof Error && /^JUDGE_[A-Z0-9_]+$/.test(error.message) ? error.message : 'JUDGE_DATA_UPLOAD_FAILED', operationId)
  }
}
