import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { JwtPayload } from '@oi-manager/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { receiveTestdataBatch, receiveTestdataStream } from '../src/modules/testdata/application/testdata-upload.service'
import { cleanupTestdataStaging, prepareTestdataOperationUpload } from '../src/modules/testdata/testdata-storage'
import { JudgeLocalRelayUncertainError } from '../src/modules/judge/application/judge-local-data-relay.service'

const db = vi.hoisted(() => ({
  $transaction: vi.fn(), $queryRaw: vi.fn(),
  problemTestSetSlot: { findUnique: vi.fn() },
  testdataOperation: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
}))
const actions = vi.hoisted(() => ({
  authorize: vi.fn(), remote: vi.fn(), reserve: vi.fn(), discard: vi.fn(),
  stream: vi.fn(), home: vi.fn(), create: vi.fn(), commit: vi.fn(),
}))
vi.mock('../src/prisma', () => ({ prisma: db }))
vi.mock('../src/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn() } }))
vi.mock('../src/modules/problem/problem.testset-slot.service', () => ({}))
vi.mock('../src/modules/testdata/application/testdata.service', () => ({
  authorizeTestdata: actions.authorize,
  reserveNumericTestdataBatch: actions.reserve,
  discardReservedNumericTestdataBatch: actions.discard,
  TestdataApplicationError: class extends Error {
    constructor(public statusCode: number, message: string, public code: string) { super(message) }
  },
}))
vi.mock('../src/modules/testdata/application/testdata-import.service', async original => ({
  ...await original<object>(), createTestdataImport: actions.create, commitTestdataImport: actions.commit,
}))
vi.mock('../src/modules/judge/application/judge-data-replica.service', () => ({ judgeLocalDataMode: actions.remote }))
vi.mock('../src/modules/judge/application/judge-local-data-relay.service', async original => ({
  ...await original<object>(), ensureJudgeLocalUploadHome: actions.home, streamJudgeLocalTestdata: actions.stream,
}))

const user = { userId: 9 } as JwtPayload
const problemId = '7'
const operationId = randomUUID()
const operationDir = prepareTestdataOperationUpload(problemId, operationId)
const originalInput = path.join(operationDir, 'extracted', 'sample.in')
let receivedAt = ''
function multipart(content = 'a') {
  return async (directory: string) => {
    receivedAt = directory
    const files = ['sample.in', 'sample.out'].map(originalname => {
      const target = path.join(directory, randomUUID())
      writeFileSync(target, content)
      return { path: target, size: content.length, originalname } as Express.Multer.File
    })
    return { files, source: 'official' as const }
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  actions.remote.mockReturnValue(false)
  actions.create.mockResolvedValue({ operationId, state: 'REQUESTED', uploadedFiles: 0 })
  actions.discard.mockResolvedValue({})
  const operation = {
    id: operationId, problemId: 7, state: 'REQUESTED', kind: 'IMPORT', actorUserId: '9', updatedAt: new Date(),
    metadata: { requestKey: randomUUID(), mode: 'append', source: 'official', files: [] },
  }
  db.$transaction.mockImplementation(fn => fn(db))
  db.testdataOperation.findFirst.mockResolvedValue(operation)
  db.testdataOperation.update.mockImplementation(({ data }) => Object.assign(operation, data))
  db.testdataOperation.updateMany.mockImplementation(({ data }) => { Object.assign(operation, data); return { count: 1 } })
  actions.reserve.mockResolvedValue([
    { requestedFilename: 'sample.in', filename: '8.in', id: 11 },
    { requestedFilename: 'sample.out', filename: '8.out', id: 12 },
  ])
})
afterEach(() => cleanupTestdataStaging(operationDir))

describe('测试数据接收与重传', () => {
  it('在接收文件前核对本人操作', async () => {
    db.testdataOperation.findFirst.mockResolvedValueOnce(null)
    const receive = vi.fn()
    await expect(receiveTestdataBatch(user, problemId, receive, operationId)).rejects.toMatchObject({ statusCode: 404 })
    expect(receive).not.toHaveBeenCalled()
    expect(db.testdataOperation.updateMany).not.toHaveBeenCalled()
  })

  it('同一批重传、冲突和中断不影响原目录或已接收的清单', async () => {
    await expect(receiveTestdataBatch(user, problemId, multipart(), operationId)).resolves.toMatchObject({ uploadedFiles: 2 })
    expect(existsSync(receivedAt)).toBe(false)
    await expect(receiveTestdataBatch(user, problemId, multipart(), operationId)).resolves.toMatchObject({ uploadedFiles: 2 })
    await expect(receiveTestdataBatch(user, problemId, multipart('b'), operationId)).rejects.toMatchObject({ code: 'DATA_OPERATION_REQUEST_CONFLICT' })
    await expect(receiveTestdataBatch(user, problemId, async () => { throw new Error('中断') }, operationId)).rejects.toThrow('中断')
    expect(readFileSync(originalInput, 'utf8')).toBe('a')
    expect(db.testdataOperation.updateMany).not.toHaveBeenCalled()
    expect(actions.commit).not.toHaveBeenCalled()
  })

  it('首次上传被中断时清理本次临时目录并记录失败', async () => {
    await expect(receiveTestdataBatch(user, problemId, async directory => {
      await multipart()(directory)
      throw new Error('中断')
    }, operationId)).rejects.toThrow('中断')
    expect(existsSync(receivedAt)).toBe(false)
    expect(db.testdataOperation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ state: 'FAILED' }) }))
  })

  it('历史表单从本次操作目录提交，校验失败仍保留可重试批次', async () => {
    actions.commit.mockImplementation(async () => {
      expect(readFileSync(originalInput, 'utf8')).toBe('a')
      throw new Error('校验失败')
    })
    await expect(receiveTestdataBatch(user, problemId, multipart())).rejects.toThrow('校验失败')
    expect(actions.commit).toHaveBeenCalledWith(user, problemId, operationId)
    expect(readFileSync(originalInput, 'utf8')).toBe('a')
    expect(existsSync(receivedAt)).toBe(false)
  })

  it('评测机重新编号后原始清单仍可重传，重复内容不记为新回执', async () => {
    actions.remote.mockReturnValue(true)
    const sha256 = createHash('sha256').update('a').digest('hex')
    actions.stream.mockResolvedValueOnce({ files: [{ filename: '1.in', size: 1, sha256, status: 'duplicate' }] })
      .mockResolvedValueOnce({ files: [{ filename: '8.out', size: 1, sha256, status: 'created' }] })
    await receiveTestdataBatch(user, problemId, multipart(), operationId)
    await receiveTestdataBatch(user, problemId, multipart(), operationId)
    expect(actions.stream).toHaveBeenCalledTimes(2)
    expect(actions.home).toHaveBeenCalledBefore(actions.reserve)
    const files = db.testdataOperation.update.mock.lastCall?.[0].data.metadata.files
    expect(files[0]).not.toHaveProperty('fileId')
    expect(files[1]).toMatchObject({ filename: '8.out', fileId: 12 })
  })

  it('评测机写入结果不明时保留回执，只释放尚未上传的编号', async () => {
    actions.remote.mockReturnValue(true)
    const receipt = { fileId: 11, filename: '8.in', sha256: 'a'.repeat(64), size: 1 }
    actions.stream.mockRejectedValueOnce(new JudgeLocalRelayUncertainError('JUDGE_DATA_UPLOAD_UNCERTAIN', [receipt]))
    await expect(receiveTestdataBatch(user, problemId, multipart(), operationId)).rejects.toThrow('JUDGE_DATA_UPLOAD_UNCERTAIN')
    expect(actions.discard).toHaveBeenCalledWith(problemId, [12])
    expect(db.testdataOperation.updateMany.mock.lastCall?.[0].data).toMatchObject({ state: 'UNCERTAIN', metadata: { remoteFiles: [receipt] } })
    expect(existsSync(receivedAt)).toBe(false)
  })

  it('评测机回执摘要不符时不提交并保留回执待核查', async () => {
    actions.remote.mockReturnValue(true)
    actions.stream.mockResolvedValueOnce({ files: [{ filename: '8.in', size: 1, sha256: 'b'.repeat(64), status: 'created' }] })
      .mockResolvedValueOnce({ files: [{ filename: '8.out', size: 1, sha256: 'c'.repeat(64), status: 'created' }] })
    await expect(receiveTestdataBatch(user, problemId, multipart(), operationId)).rejects.toMatchObject({ code: 'DATA_OPERATION_REQUEST_CONFLICT' })
    expect(db.testdataOperation.updateMany.mock.lastCall?.[0].data).toMatchObject({ state: 'UNCERTAIN', metadata: { remoteFiles: [{ fileId: 11 }, { fileId: 12 }] } })
    expect(actions.commit).not.toHaveBeenCalled()
    expect(actions.discard).not.toHaveBeenCalled()
  })

  it('历史流式入口沿用同一请求键时不重复写入', async () => {
    actions.remote.mockReturnValue(true)
    actions.stream.mockResolvedValue({ files: [{ filename: '8.in', size: 1, sha256: 'a'.repeat(64), status: 'created' }] })
    const key = randomUUID()
    const upload = () => receiveTestdataStream(user, problemId, 'sample.in', Object.assign(Readable.from(['a']), { headers: {} }), 'official', key)
    await expect(upload()).resolves.toMatchObject({ operationId, operation: { uploadedFiles: 1 } })
    await expect(upload()).resolves.toMatchObject({ operationId, uploadedFiles: 1 })
    expect(actions.stream).toHaveBeenCalledTimes(1)
  })
})
